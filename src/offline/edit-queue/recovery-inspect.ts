import { screenPersistedString } from "../credential-screen.js";
import { isOfflineEditConflictClass, isStoredOfflineEditPins, isStoredResolutionProvenance } from "../replay-pins.js";
import {
  DEFAULT_OFFLINE_EDIT_QUEUE_MAX_AUDIT_EVENTS,
  DEFAULT_OFFLINE_EDIT_QUEUE_MAX_DEPENDENCIES,
  EDIT_ID_PATTERN,
  HONUA_OFFLINE_EDIT_QUEUE_VERSION,
  type OfflineEditQueueDiscardReason,
  type OfflineEditQueueInspection,
  type OfflineEditQueueMetadata,
  type OfflineEditQueueTombstone,
  type OfflineQueuedEdit,
  QUEUE_STATES,
  encoder,
} from "./types.js";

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
  if (!isPersistedText(value.sourceId) || !isPersistedText(value.idempotencyKey)) {
    return invalidRecord("corrupt-record");
  }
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

export function sameMetadata(left: OfflineEditQueueMetadata, right: OfflineEditQueueMetadata): boolean {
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
