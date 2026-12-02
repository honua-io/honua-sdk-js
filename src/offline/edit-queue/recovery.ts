import { screenPersistedString } from "../credential-screen.js";
import { isOfflineEditConflictClass, isStoredOfflineEditPins, isStoredResolutionProvenance } from "../replay-pins.js";
import {
  DEFAULT_OFFLINE_EDIT_QUEUE_MAX_AUDIT_EVENTS,
  DEFAULT_OFFLINE_EDIT_QUEUE_MAX_DEPENDENCIES,
  DEFAULT_OFFLINE_EDIT_QUEUE_MAX_RECOVERY_BYTES,
  DEFAULT_OFFLINE_EDIT_QUEUE_MAX_RECOVERY_RECORDS,
  EDIT_ID_PATTERN,
  HONUA_OFFLINE_EDIT_QUEUE_RECOVERY_KIND,
  HONUA_OFFLINE_EDIT_QUEUE_RECOVERY_VERSION,
  HONUA_OFFLINE_EDIT_QUEUE_VERSION,
  HonuaOfflineEditQueueError,
  type OfflineEditQueueDiscardReason,
  type OfflineEditQueueInspection,
  type OfflineEditQueueMetadata,
  type OfflineEditQueueRecoveryLimits,
  type OfflineEditQueueRecoveryPlanV1,
  type OfflineEditQueueRecoveryRowsV1,
  type OfflineEditQueueRecoveryV1,
  type OfflineEditQueueRepairReason,
  type OfflineEditQueueStoredRecord,
  type OfflineEditQueueTombstone,
  type OfflineQueuedEdit,
  QUEUE_STATES,
  encoder,
} from "./types.js";
import { deepFreeze, fail, metadataFor, tightenedPositive } from "./validation.js";

// --- Persisted-record validation and recovery (issue #1045) ------------------
//
// The queue is the durable source of retry, lease, dependency, conflict, and
// audit state for the whole local-first write path. It is therefore the one
// store where a silently accepted malformed record becomes a *wrong write*
// rather than a lost read, so nothing persisted is trusted on the way back in:
// every read path validates the record's version, identity, state, and timing
// fields before the record can be leased, transitioned, or replayed.
//
// Two rules bound what validation may look at. It never reads an
// `edit.attributes` or `edit.geometry` *value* — only whether the key is
// present, which is what the delete-shape rule needs — and no message, count, or
// report ever echoes a payload. That is the same secret-safe projection the
// local-first status contract already relies on.

export interface RecoveryBudget {
  records: number;
  bytes: number;
  readonly maxRecords: number;
  readonly maxBytes: number;
}

export interface RecoveryTally {
  inspected: number;
  discarded: number;
  repaired: number;
  readonly discardedByReason: Record<OfflineEditQueueDiscardReason, number>;
  readonly repairedByReason: Record<OfflineEditQueueRepairReason, number>;
}

const AUDIT_KINDS = new Set<string>([
  "enqueued",
  "claimed",
  "lease-reclaimed",
  "retry-scheduled",
  "applied",
  "conflicted",
  "conflict-resolved",
  "cancelled",
]);
const RESOLUTION_CHOICES = new Set<string>(["accept-client", "accept-server", "discard"]);
const RESOLUTION_DISPOSITIONS = new Set<string>(["requeued", "discarded"]);
const STORED_STATES = new Set<string>(QUEUE_STATES);
const TERMINAL_STATES = new Set<string>(["applied", "conflicted", "cancelled"]);
/** Depth ceiling for byte accounting only; validation never descends a payload. */
const RECOVERY_MEASURE_DEPTH = 64;

/**
 * Validate one persisted edit record before anything may act on it.
 *
 * The version gate runs first: a record written by another SDK build is
 * `foreign-version` and is never returned as though it were current, because a
 * field this build reads may mean something else in the layout that wrote it.
 */
export function inspectStoredOfflineEdit(value: unknown): OfflineEditQueueInspection<OfflineQueuedEdit> {
  if (!isStoredRecord(value)) return invalidRecord("corrupt-record");
  if (value.version !== HONUA_OFFLINE_EDIT_QUEUE_VERSION) return invalidRecord("foreign-version");
  if (!isDigest(value.id) || !isDigest(value.requestFingerprint) || !isDigest(value.authorizationScopeDigest)) {
    return invalidRecord("corrupt-record");
  }
  if (!isPersistedText(value.sourceId) || !isPersistedText(value.idempotencyKey))
    return invalidRecord("corrupt-record");
  if (screenPersistedString(value.sourceId, "identity") || screenPersistedString(value.idempotencyKey, "identity")) {
    return invalidRecord("credential-screened");
  }
  if (typeof value.state !== "string" || !STORED_STATES.has(value.state)) return invalidRecord("corrupt-record");
  if (!isNormalizedTimestamp(value.createdAt) || !isNormalizedTimestamp(value.updatedAt)) {
    return invalidRecord("corrupt-record");
  }
  if (!Number.isSafeInteger(value.attemptCount) || (value.attemptCount as number) < 0) {
    return invalidRecord("corrupt-record");
  }
  if (!isStoredDependencyIds(value.dependencyIds, value.id)) return invalidRecord("corrupt-record");
  if (!isStoredFeatureEdit(value.edit)) return invalidRecord("corrupt-record");
  if (value.pins !== undefined && !isStoredOfflineEditPins(value.pins)) return invalidRecord("corrupt-record");
  if (!isStoredOutcome(value)) return invalidRecord("corrupt-record");
  // The reviewer-authored members of a resolution are the only free text the
  // queue persists, so they are screened on the way back in as well as on the
  // way out: a database another tab or build wrote is not trusted here either.
  if (isCredentialShapedResolution(value.conflictResolution)) return invalidRecord("credential-screened");
  if (!isStoredAudit(value.audit)) return invalidRecord("corrupt-record");
  return { status: "valid", record: value as unknown as OfflineQueuedEdit };
}

/** Validate one persisted metadata index row. */
export function inspectStoredOfflineEditMetadata(value: unknown): OfflineEditQueueInspection<OfflineEditQueueMetadata> {
  if (!isStoredRecord(value)) return invalidRecord("corrupt-record");
  if (!isDigest(value.id) || !isDigest(value.authorizationScopeDigest)) return invalidRecord("corrupt-record");
  if (!isPersistedText(value.sourceId)) return invalidRecord("corrupt-record");
  if (screenPersistedString(value.sourceId, "identity")) return invalidRecord("credential-screened");
  if (typeof value.state !== "string" || !STORED_STATES.has(value.state)) return invalidRecord("corrupt-record");
  if (!isNormalizedTimestamp(value.createdAt) || !isNormalizedTimestamp(value.updatedAt)) {
    return invalidRecord("corrupt-record");
  }
  if (!isStoredDependencyIds(value.dependencyIds, value.id)) return invalidRecord("corrupt-record");
  if (!isOptionalTimestamp(value.retryAt) || !isOptionalTimestamp(value.leaseExpiresAt)) {
    return invalidRecord("corrupt-record");
  }
  return { status: "valid", record: value as unknown as OfflineEditQueueMetadata };
}

/**
 * Validate one persisted tombstone.
 *
 * Tombstones exist precisely so a pruned identity cannot be re-enqueued, so a
 * valid one is always preserved by recovery rather than treated as an orphan.
 */
export function inspectStoredOfflineEditTombstone(
  value: unknown,
): OfflineEditQueueInspection<OfflineEditQueueTombstone> {
  if (!isStoredRecord(value)) return invalidRecord("corrupt-record");
  if (!isDigest(value.id) || !isDigest(value.requestFingerprint) || !isDigest(value.authorizationScopeDigest)) {
    return invalidRecord("corrupt-record");
  }
  if (!isPersistedText(value.sourceId)) return invalidRecord("corrupt-record");
  if (screenPersistedString(value.sourceId, "identity")) return invalidRecord("credential-screened");
  if (!isNormalizedTimestamp(value.prunedAt)) return invalidRecord("corrupt-record");
  if (typeof value.terminalState !== "string" || !TERMINAL_STATES.has(value.terminalState)) {
    return invalidRecord("corrupt-record");
  }
  return { status: "valid", record: value as unknown as OfflineEditQueueTombstone };
}

/**
 * Plan one bounded recovery pass over every persisted row.
 *
 * Pure and deterministic, so the same rows always produce the same mutation
 * set, and so a healthy database plans nothing at all. The edit/metadata
 * relationship is repaired rather than abandoned in both directions: a metadata
 * row whose edit is gone is deleted, and an edit whose metadata row is missing
 * or disagrees has its index row re-derived from the edit itself. That is what
 * keeps a claim from throwing `Offline edit metadata references missing edit`
 * halfway through a replay pass.
 */
export function planOfflineEditQueueRecovery(
  rows: OfflineEditQueueRecoveryRowsV1,
  limits: OfflineEditQueueRecoveryLimits = {},
): OfflineEditQueueRecoveryPlanV1 {
  const budget: RecoveryBudget = {
    records: 0,
    bytes: 0,
    maxRecords: tightenedPositive(
      limits.maxRecords,
      DEFAULT_OFFLINE_EDIT_QUEUE_MAX_RECOVERY_RECORDS,
      "recovery.maxRecords",
    ),
    maxBytes: tightenedPositive(limits.maxBytes, DEFAULT_OFFLINE_EDIT_QUEUE_MAX_RECOVERY_BYTES, "recovery.maxBytes"),
  };
  const tally = emptyTally();
  const { live, deleteEditKeys } = inspectEditRows(rows.edits, budget, tally);
  const { deleteMetadataKeys, putMetadata } = reconcileMetadataRows(rows.metadata, live, { budget, tally });
  const deleteTombstoneKeys = inspectTombstoneRows(rows.tombstones, budget, tally);
  return {
    report: recoveryReport(tally, "open"),
    deleteEditKeys,
    deleteMetadataKeys,
    deleteTombstoneKeys,
    putMetadata,
  };
}

function inspectEditRows(
  editRows: OfflineEditQueueRecoveryRowsV1["edits"],
  budget: RecoveryBudget,
  tally: RecoveryTally,
): { readonly live: Map<string, OfflineQueuedEdit>; readonly deleteEditKeys: string[] } {
  const live = new Map<string, OfflineQueuedEdit>();
  const deleteEditKeys: string[] = [];
  for (const row of editRows) {
    charge(row, budget, tally);
    const inspection = inspectStoredOfflineEdit(row.value);
    if (inspection.status === "invalid" || inspection.record.id !== row.key) {
      deleteEditKeys.push(row.key);
      discard(tally, inspection.status === "invalid" ? inspection.reason : "corrupt-record");
      continue;
    }
    live.set(inspection.record.id, inspection.record);
  }
  return { live, deleteEditKeys };
}

function reconcileMetadataRows(
  metadataRows: OfflineEditQueueRecoveryRowsV1["metadata"],
  live: Map<string, OfflineQueuedEdit>,
  ctx: { readonly budget: RecoveryBudget; readonly tally: RecoveryTally },
): { readonly deleteMetadataKeys: string[]; readonly putMetadata: OfflineEditQueueMetadata[] } {
  const deleteMetadataKeys: string[] = [];
  const putMetadata: OfflineEditQueueMetadata[] = [];
  const indexed = new Set<string>();
  for (const row of metadataRows) {
    charge(row, ctx.budget, ctx.tally);
    const inspection = inspectStoredOfflineEditMetadata(row.value);
    if (inspection.status === "invalid" || inspection.record.id !== row.key) {
      deleteMetadataKeys.push(row.key);
      discard(ctx.tally, inspection.status === "invalid" ? inspection.reason : "corrupt-record");
      continue;
    }
    const edit = live.get(inspection.record.id);
    if (!edit) {
      deleteMetadataKeys.push(row.key);
      discard(ctx.tally, "orphaned-metadata");
      continue;
    }
    indexed.add(edit.id);
    if (!sameMetadata(inspection.record, metadataFor(edit))) repairMetadata(putMetadata, ctx.tally, edit);
  }
  for (const edit of live.values()) {
    if (!indexed.has(edit.id)) repairMetadata(putMetadata, ctx.tally, edit);
  }
  return { deleteMetadataKeys, putMetadata };
}

function inspectTombstoneRows(
  tombstoneRows: OfflineEditQueueRecoveryRowsV1["tombstones"],
  budget: RecoveryBudget,
  tally: RecoveryTally,
): string[] {
  const deleteTombstoneKeys: string[] = [];
  for (const row of tombstoneRows) {
    charge(row, budget, tally);
    const inspection = inspectStoredOfflineEditTombstone(row.value);
    if (inspection.status === "invalid" || inspection.record.id !== row.key) {
      deleteTombstoneKeys.push(row.key);
      discard(tally, inspection.status === "invalid" ? inspection.reason : "corrupt-record");
    }
  }
  return deleteTombstoneKeys;
}

function repairMetadata(target: OfflineEditQueueMetadata[], tally: RecoveryTally, edit: OfflineQueuedEdit): void {
  target.push(metadataFor(edit));
  tally.repaired += 1;
  tally.repairedByReason["restored-metadata"] += 1;
}

export function emptyTally(): RecoveryTally {
  return {
    inspected: 0,
    discarded: 0,
    repaired: 0,
    discardedByReason: {
      "foreign-version": 0,
      "corrupt-record": 0,
      "credential-screened": 0,
      "orphaned-metadata": 0,
    },
    repairedByReason: { "restored-metadata": 0 },
  };
}

function discard(tally: RecoveryTally, reason: OfflineEditQueueDiscardReason): void {
  tally.discarded += 1;
  tally.discardedByReason[reason] += 1;
}

function charge(row: OfflineEditQueueStoredRecord, budget: RecoveryBudget, tally: RecoveryTally): void {
  budget.records += 1;
  tally.inspected += 1;
  if (budget.records > budget.maxRecords) {
    fail("queue-limit-exceeded", `Offline edit queue recovery exceeded ${budget.maxRecords} records.`);
  }
  measureBytes(row.value, budget, 0);
  if (budget.bytes > budget.maxBytes) {
    fail("queue-limit-exceeded", `Offline edit queue recovery exceeded ${budget.maxBytes} bytes.`);
  }
}

/**
 * Accumulate an approximate persisted size with an explicit ceiling, so a
 * damaged or hostile database cannot make recovery scan unboundedly. It reads
 * sizes only — nothing is copied, decoded, or reported — and it stops as soon as
 * the budget is spent, so no oversized string is ever materialized.
 */
function measureBytes(value: unknown, budget: RecoveryBudget, depth: number): void {
  if (budget.bytes > budget.maxBytes || depth > RECOVERY_MEASURE_DEPTH) return;
  if (typeof value === "string") {
    budget.bytes += value.length * 2 + 2;
    return;
  }
  if (value === null || typeof value !== "object") {
    budget.bytes += 8;
    return;
  }
  if (ArrayBuffer.isView(value)) {
    budget.bytes += value.byteLength;
    return;
  }
  budget.bytes += 2;
  if (Array.isArray(value)) {
    measureArrayBytes(value, budget, depth + 1);
    return;
  }
  for (const key of Object.keys(value)) {
    budget.bytes += key.length * 2 + 3;
    measureBytes((value as Record<string, unknown>)[key], budget, depth + 1);
    if (budget.bytes > budget.maxBytes) return;
  }
}

function measureArrayBytes(items: readonly unknown[], budget: RecoveryBudget, depth: number): void {
  for (const entry of items) {
    measureBytes(entry, budget, depth);
    if (budget.bytes > budget.maxBytes) return;
  }
}

export function recoveryReport(tally: RecoveryTally, operation: "open" | "read"): OfflineEditQueueRecoveryV1 {
  return deepFreeze({
    kind: HONUA_OFFLINE_EDIT_QUEUE_RECOVERY_KIND,
    version: HONUA_OFFLINE_EDIT_QUEUE_RECOVERY_VERSION,
    operation,
    inspectedRecords: tally.inspected,
    discardedRecords: tally.discarded,
    repairedRecords: tally.repaired,
    discardedByReason: { ...tally.discardedByReason },
    repairedByReason: { ...tally.repairedByReason },
    error: new HonuaOfflineEditQueueError(
      "record-unreadable",
      `Offline edit queue recovery discarded ${tally.discarded} unreadable record(s) and repaired ${tally.repaired}.`,
    ),
  });
}

export function emitRecovery(
  onRecovery: ((report: OfflineEditQueueRecoveryV1) => void) | undefined,
  tally: RecoveryTally,
  operation: "open" | "read",
): void {
  if (!onRecovery || tally.discarded + tally.repaired === 0) return;
  onRecovery(recoveryReport(tally, operation));
}

function invalidRecord(reason: OfflineEditQueueDiscardReason): OfflineEditQueueInspection<never> {
  return { status: "invalid", reason };
}

function isStoredRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isDigest(value: unknown): value is `sha256:${string}` {
  return typeof value === "string" && EDIT_ID_PATTERN.test(value);
}

/** Same shape `requiredString` enforces on write, without throwing. */
function isPersistedText(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 1024 &&
    value.trim() === value &&
    encoder.encode(value).byteLength <= 1024
  );
}

function isNormalizedTimestamp(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString() === value;
}

function isOptionalTimestamp(value: unknown): boolean {
  return value === undefined || isNormalizedTimestamp(value);
}

function isStoredDependencyIds(value: unknown, id: unknown): boolean {
  if (!Array.isArray(value) || value.length > DEFAULT_OFFLINE_EDIT_QUEUE_MAX_DEPENDENCIES) return false;
  const seen = new Set<string>();
  for (const entry of value) {
    if (!isDigest(entry) || entry === id || seen.has(entry)) return false;
    seen.add(entry);
  }
  return true;
}

/**
 * Validate the edit envelope without reading a payload value. Only the presence
 * of `attributes`/`geometry` is consulted, because the delete-shape rule is
 * defined over presence; their contents are never inspected.
 */
function isStoredFeatureEdit(value: unknown): boolean {
  if (!isStoredRecord(value)) return false;
  const operation = value.operation;
  if (operation !== "add" && operation !== "update" && operation !== "delete") return false;
  const featureId = value.featureId;
  if (featureId === undefined) {
    if (operation !== "add") return false;
  } else if (!isPersistedText(featureId) && !Number.isSafeInteger(featureId)) {
    return false;
  }
  const hasAttributes = value.attributes !== undefined;
  const hasGeometry = value.geometry !== undefined;
  if (operation === "delete") return !hasAttributes && !hasGeometry;
  return hasAttributes || hasGeometry;
}

/** A state must carry exactly the outcome its transition wrote, and no other. */
function isStoredOutcome(value: Record<string, unknown>): boolean {
  const state = value.state;
  if (!matchesStateField(state, "leased", { field: value.lease, validate: isStoredLease })) return false;
  if (!matchesStateField(state, "retryable", { field: value.retry, validate: isStoredRetry })) return false;
  if (!matchesStateField(state, "applied", { field: value.applied, validate: isStoredApplied })) return false;
  if (!matchesStateField(state, "conflicted", { field: value.conflict, validate: isStoredConflict })) return false;
  if (!matchesStateField(state, "cancelled", { field: value.cancellation, validate: isStoredCancellation })) {
    return false;
  }
  return isStoredConflictResolution(value.conflictResolution, state);
}

function matchesStateField(
  state: unknown,
  expectedState: string,
  check: { readonly field: unknown; readonly validate: (v: unknown) => boolean },
): boolean {
  return state === expectedState ? check.validate(check.field) : check.field === undefined;
}

function isStoredLease(lease: unknown): boolean {
  return (
    isStoredRecord(lease) &&
    isPersistedText(lease.token) &&
    isPersistedText(lease.workerId) &&
    isNormalizedTimestamp(lease.expiresAt)
  );
}

function isStoredRetry(retry: unknown): boolean {
  return isStoredRecord(retry) && isNormalizedTimestamp(retry.retryAt) && isPersistedText(retry.reasonCode);
}

function isStoredApplied(applied: unknown): boolean {
  return isStoredRecord(applied) && isNormalizedTimestamp(applied.appliedAt);
}

function isStoredConflict(conflict: unknown): boolean {
  return (
    isStoredRecord(conflict) &&
    isPersistedText(conflict.conflictId) &&
    isNormalizedTimestamp(conflict.detectedAt) &&
    (conflict.conflictClass === undefined || isOfflineEditConflictClass(conflict.conflictClass))
  );
}

function isStoredCancellation(cancellation: unknown): boolean {
  return (
    isStoredRecord(cancellation) &&
    isNormalizedTimestamp(cancellation.cancelledAt) &&
    isPersistedText(cancellation.reasonCode)
  );
}

/** Screens an already shape-validated resolution's reviewer-authored strings. */
function isCredentialShapedResolution(value: unknown): boolean {
  if (!isStoredRecord(value)) return false;
  const resolvedBy = value.resolvedBy;
  if (typeof resolvedBy === "string" && screenPersistedString(resolvedBy, "identity")) return true;
  const note = value.note;
  return typeof note === "string" && screenPersistedString(note, "label") !== undefined;
}

function isStoredConflictResolution(value: unknown, state: unknown): boolean {
  if (value === undefined) return true;
  if (state === "conflicted") return false;
  if (!isStoredRecord(value)) return false;
  if (!isPersistedText(value.conflictId) || !isNormalizedTimestamp(value.detectedAt)) return false;
  if (value.serverGeneration !== undefined && !isPersistedText(value.serverGeneration)) return false;
  if (typeof value.choice !== "string" || !RESOLUTION_CHOICES.has(value.choice)) return false;
  if (typeof value.disposition !== "string" || !RESOLUTION_DISPOSITIONS.has(value.disposition)) return false;
  if (value.acknowledgement !== "unacknowledged-by-server") return false;
  if (!isNormalizedTimestamp(value.resolvedAt)) return false;
  if (value.resolvedBy !== undefined && !isPersistedText(value.resolvedBy)) return false;
  if (value.note !== undefined && !isPersistedText(value.note)) return false;
  if (!isStoredResolutionProvenance(value)) return false;
  // `accept-client` is the only choice that keeps the edit deliverable; the
  // other two abandon it. A record whose disposition disagrees with its choice
  // cannot be trusted to describe what the queue actually did.
  return value.disposition === (value.choice === "accept-client" ? "requeued" : "discarded");
}

function isStoredAudit(value: unknown): boolean {
  if (!Array.isArray(value) || value.length === 0 || value.length > DEFAULT_OFFLINE_EDIT_QUEUE_MAX_AUDIT_EVENTS) {
    return false;
  }
  let previous = 0;
  for (const entry of value) {
    if (!isStoredRecord(entry)) return false;
    if (!Number.isSafeInteger(entry.sequence) || (entry.sequence as number) <= previous) return false;
    previous = entry.sequence as number;
    if (typeof entry.kind !== "string" || !AUDIT_KINDS.has(entry.kind)) return false;
    if (!isNormalizedTimestamp(entry.at)) return false;
    if (!Number.isSafeInteger(entry.attempt) || (entry.attempt as number) < 0) return false;
  }
  return true;
}

function sameMetadata(left: OfflineEditQueueMetadata, right: OfflineEditQueueMetadata): boolean {
  return (
    left.id === right.id &&
    left.authorizationScopeDigest === right.authorizationScopeDigest &&
    left.sourceId === right.sourceId &&
    left.state === right.state &&
    left.createdAt === right.createdAt &&
    left.updatedAt === right.updatedAt &&
    left.retryAt === right.retryAt &&
    left.leaseExpiresAt === right.leaseExpiresAt &&
    left.dependencyIds.length === right.dependencyIds.length &&
    left.dependencyIds.every((id, index) => id === right.dependencyIds[index])
  );
}

/**
 * Read one persisted edit, counting rather than trusting a record that fails
 * validation. Returns `undefined` for a record that must not be acted on, so a
 * record written between recovery passes — by another tab, or by a partially
 * applied write — can never be leased unvalidated.
 */
export function readStoredEdit(value: unknown, id: string, tally: RecoveryTally): OfflineQueuedEdit | undefined {
  if (value === undefined) return undefined;
  tally.inspected += 1;
  const inspection = inspectStoredOfflineEdit(value);
  if (inspection.status === "invalid" || inspection.record.id !== id) {
    discard(tally, inspection.status === "invalid" ? inspection.reason : "corrupt-record");
    return undefined;
  }
  return inspection.record;
}

export function readStoredTombstone(value: unknown, tally: RecoveryTally): OfflineEditQueueTombstone | undefined {
  if (value === undefined) return undefined;
  tally.inspected += 1;
  const inspection = inspectStoredOfflineEditTombstone(value);
  if (inspection.status === "invalid") {
    discard(tally, inspection.reason);
    return undefined;
  }
  return inspection.record;
}

export function readStoredMetadata(value: unknown, tally: RecoveryTally): OfflineEditQueueMetadata | undefined {
  if (value === undefined) return undefined;
  tally.inspected += 1;
  const inspection = inspectStoredOfflineEditMetadata(value);
  if (inspection.status === "invalid") {
    discard(tally, inspection.reason);
    return undefined;
  }
  return inspection.record;
}

/**
 * One bounded startup pass over edits, metadata, and tombstones.
 *
 * Reads are capped at the record ceiling before anything is materialized, so a
 * database past its bounds fails with a typed `queue-limit-exceeded` rather
 * than being scanned. Everything the plan decides is applied inside the single
 * transaction that read it.
 */
