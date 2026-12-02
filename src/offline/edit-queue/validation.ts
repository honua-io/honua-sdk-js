import { credentialScreenMessage, screenPersistedString } from "../credential-screen.js";
import {
  type OfflineEditPins,
  copyOfflineEditPins,
  isOfflineEditConflictClass,
  isStoredOfflineEditPins,
} from "../replay-pins.js";
import {
  APPLIED_KEYS,
  CLAIM_KEYS,
  CONFLICT_KEYS,
  type ClaimOfflineEditsOptions,
  EDIT_ID_PATTERN,
  FEATURE_EDIT_KEYS,
  HonuaOfflineEditQueueError,
  type JsonCaptureBudget,
  LIST_KEYS,
  type ListOfflineEditsOptions,
  MAX_OFFLINE_EDIT_LEASE_DURATION_MS,
  type MarkOfflineEditAppliedInput,
  type MarkOfflineEditConflictedInput,
  type MarkOfflineEditRetryInput,
  type NormalizedClaimOptions,
  type NormalizedPruneOptions,
  type NormalizedQueueOptions,
  type OfflineEditAppliedOutcome,
  type OfflineEditAuditEvent,
  type OfflineEditConflictOutcome,
  type OfflineEditDependencyEvidence,
  type OfflineEditJsonValue,
  type OfflineEditOperation,
  type OfflineEditQueueErrorCode,
  type OfflineEditQueueMetadata,
  type OfflineEditQueuePartition,
  type OfflineEditQueueTombstone,
  type OfflineEditRetry,
  type OfflineFeatureEdit,
  type OfflineQueuedEdit,
  type OfflineQueuedEditState,
  PARTITION_KEYS,
  PRUNE_KEYS,
  type PreparedEdit,
  type PruneTerminalOfflineEditsOptions,
  RETRY_KEYS,
  encoder,
  isTerminal,
} from "./types.js";

export function captureFeatureEdit(value: unknown, maxPayloadBytes: number): OfflineFeatureEdit {
  const record = plainRecord(value, "edit");
  allowedKeys(record, FEATURE_EDIT_KEYS, "edit");
  const operation = record.operation;
  if (operation !== "add" && operation !== "update" && operation !== "delete") {
    fail("invalid-edit", "edit.operation is invalid.", { path: "edit.operation" });
  }
  const featureId = captureFeatureId(record.featureId, operation);
  const budget: JsonCaptureBudget = { nodes: 0, bytes: 0, maxBytes: maxPayloadBytes };
  const capturedAttributes =
    record.attributes === undefined
      ? undefined
      : cloneJson(record.attributes, { path: "edit.attributes", depth: 0, budget });
  const attributes =
    capturedAttributes === undefined
      ? undefined
      : (plainRecord(capturedAttributes, "edit.attributes") as Readonly<Record<string, OfflineEditJsonValue>>);
  const geometry =
    record.geometry === undefined ? undefined : cloneJson(record.geometry, { path: "edit.geometry", depth: 0, budget });
  if (operation === "delete" && (attributes !== undefined || geometry !== undefined)) {
    fail("invalid-edit", "Delete edits cannot contain attributes or geometry.", { path: "edit" });
  }
  if (operation !== "delete" && attributes === undefined && geometry === undefined) {
    fail("invalid-edit", "Add and update edits require attributes and/or geometry.", { path: "edit" });
  }
  const edit = {
    operation,
    ...(featureId !== undefined ? { featureId } : {}),
    ...(attributes !== undefined ? { attributes } : {}),
    ...(geometry !== undefined ? { geometry } : {}),
  } satisfies OfflineFeatureEdit;
  if (encoder.encode(canonicalJson(edit)).byteLength > maxPayloadBytes) {
    fail("invalid-edit", "Offline edit payload exceeds maxPayloadBytes.", { path: "edit" });
  }
  return deepFreeze(edit);
}

export function captureFeatureId(value: unknown, operation: OfflineEditOperation): string | number | undefined {
  if (value === undefined) {
    if (operation !== "add") fail("invalid-edit", `${operation} edits require featureId.`, { path: "edit.featureId" });
    return undefined;
  }
  if (typeof value === "number" && Number.isSafeInteger(value)) return value;
  if (typeof value === "string") return requiredString(value, "edit.featureId");
  fail("invalid-edit", "edit.featureId must be a string or safe integer.", { path: "edit.featureId" });
}

export function captureDependencies(value: unknown, maximum: number): readonly `sha256:${string}`[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    fail("invalid-edit", "dependencyIds must be an array.", { path: "dependencyIds" });
  }
  if (value.length > maximum) {
    fail("invalid-edit", `dependencyIds must contain at most ${maximum} entries.`, { path: "dependencyIds" });
  }
  const dependencies = denseArray(value, "dependencyIds");
  const ids = dependencies.map((id, index) => requiredDigest(id, `dependencyIds[${index}]`));
  const unique = [...new Set(ids)].sort(compareCodeUnits);
  if (unique.length !== ids.length)
    fail("invalid-edit", "dependencyIds cannot contain duplicates.", { path: "dependencyIds" });
  return deepFreeze(unique);
}

export function captureApplied(value: MarkOfflineEditAppliedInput, appliedAt: string): OfflineEditAppliedOutcome {
  const record = plainRecord(value, "outcome");
  allowedKeys(record, APPLIED_KEYS, "outcome");
  return {
    appliedAt,
    ...(record.serverOperationId === undefined
      ? {}
      : { serverOperationId: requiredString(record.serverOperationId, "serverOperationId") }),
    ...(record.serverGeneration === undefined
      ? {}
      : { serverGeneration: requiredString(record.serverGeneration, "serverGeneration") }),
  };
}

export function captureRetry(value: MarkOfflineEditRetryInput, now: Date): OfflineEditRetry {
  const record = plainRecord(value, "outcome");
  allowedKeys(record, RETRY_KEYS, "outcome");
  const retryAt = normalizedTimestamp(record.retryAt, "retryAt");
  if (Date.parse(retryAt) < now.getTime()) fail("invalid-edit", "retryAt cannot be in the past.", { path: "retryAt" });
  return { retryAt, reasonCode: requiredString(record.reasonCode, "reasonCode") };
}

export function captureConflict(value: MarkOfflineEditConflictedInput, detectedAt: string): OfflineEditConflictOutcome {
  const record = plainRecord(value, "outcome");
  allowedKeys(record, CONFLICT_KEYS, "outcome");
  const conflictClass = record.conflictClass;
  if (conflictClass !== undefined && !isOfflineEditConflictClass(conflictClass)) {
    fail("invalid-edit", "conflictClass is not an offline edit conflict class.", { path: "conflictClass" });
  }
  return {
    conflictId: requiredString(record.conflictId, "conflictId"),
    detectedAt,
    ...(record.serverGeneration === undefined
      ? {}
      : { serverGeneration: requiredString(record.serverGeneration, "serverGeneration") }),
    ...(conflictClass === undefined ? {} : { conflictClass }),
  };
}

export function capturePins(value: unknown): OfflineEditPins {
  const record = plainRecord(value, "pins");
  if (!isStoredOfflineEditPins(record)) {
    fail("invalid-edit", "pins need a schema digest, an optional plan digest, and a normalized base version.", {
      path: "pins",
    });
  }
  return copyOfflineEditPins(record);
}

export function appendAudit(
  record: OfflineQueuedEdit,
  event: Omit<OfflineEditAuditEvent, "sequence">,
  options: NormalizedQueueOptions,
): readonly OfflineEditAuditEvent[] {
  const sequence = (record.audit.at(-1)?.sequence ?? 0) + 1;
  const history = [...record.audit, { sequence, ...event }];
  return history.slice(-options.maxAuditEvents);
}

export function sortedRecords(records: readonly OfflineQueuedEdit[]): readonly OfflineQueuedEdit[] {
  return [...records].sort(
    (left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt) || compareCodeUnits(left.id, right.id),
  );
}

export function captureClaimOptions(
  value: ClaimOfflineEditsOptions,
  options: NormalizedQueueOptions,
): NormalizedClaimOptions {
  const record = plainRecord(value, "options");
  allowedKeys(record, CLAIM_KEYS, "options");
  const partition = partitionFromRecord(record, "options");
  const limit = requireBoundedOperationLimit(record.limit, "limit");
  const leaseDurationMs = positiveInteger(record.leaseDurationMs, "leaseDurationMs");
  if (leaseDurationMs > MAX_OFFLINE_EDIT_LEASE_DURATION_MS) {
    fail("invalid-edit", "leaseDurationMs cannot exceed 24 hours.", { path: "leaseDurationMs" });
  }
  return {
    ...partition,
    workerId: requiredString(record.workerId, "workerId"),
    limit,
    leaseDurationMs,
    now: validNow(options.now),
  };
}

export function captureListOptions(value: ListOfflineEditsOptions): {
  readonly partition: OfflineEditQueuePartition;
  readonly limit: number;
} {
  const record = plainRecord(value, "options");
  allowedKeys(record, LIST_KEYS, "options");
  return {
    partition: partitionFromRecord(record, "options"),
    limit: optionalBoundedOperationLimit(record.limit, "limit"),
  };
}

export function capturePruneOptions(value: PruneTerminalOfflineEditsOptions): NormalizedPruneOptions {
  const record = plainRecord(value, "options");
  allowedKeys(record, PRUNE_KEYS, "options");
  const terminalBefore = normalizedTimestamp(record.terminalBefore, "terminalBefore");
  return {
    ...partitionFromRecord(record, "options"),
    terminalBefore,
    terminalBeforeMs: Date.parse(terminalBefore),
    limit: optionalBoundedOperationLimit(record.limit, "limit"),
  };
}

export function capturePartition(value: OfflineEditQueuePartition, path: string): OfflineEditQueuePartition {
  const record = plainRecord(value, path);
  allowedKeys(record, new Set(PARTITION_KEYS), path);
  return partitionFromRecord(record, path);
}

export function partitionFromRecord(record: Record<string, unknown>, path: string): OfflineEditQueuePartition {
  return {
    authorizationScopeDigest: requiredDigest(record.authorizationScopeDigest, `${path}.authorizationScopeDigest`),
    sourceId: requiredPersistedIdentity(record.sourceId, `${path}.sourceId`),
  };
}

export function requireBoundedOperationLimit(value: unknown, path: string): number {
  const limit = positiveInteger(value, path);
  if (limit > 100) fail("invalid-edit", `${path} cannot exceed 100.`, { path });
  return limit;
}

export function optionalBoundedOperationLimit(value: unknown, path: string): number {
  return value === undefined ? 100 : requireBoundedOperationLimit(value, path);
}

export function matchesPartition(
  record: Pick<OfflineQueuedEdit, "authorizationScopeDigest" | "sourceId">,
  partition: OfflineEditQueuePartition,
): boolean {
  return (
    record.authorizationScopeDigest === partition.authorizationScopeDigest && record.sourceId === partition.sourceId
  );
}

export function metadataFor(record: OfflineQueuedEdit): OfflineEditQueueMetadata {
  return {
    id: record.id,
    authorizationScopeDigest: record.authorizationScopeDigest,
    sourceId: record.sourceId,
    state: record.state,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    dependencyIds: record.dependencyIds,
    ...(record.retry ? { retryAt: record.retry.retryAt } : {}),
    ...(record.lease ? { leaseExpiresAt: record.lease.expiresAt } : {}),
  };
}

export function tombstoneFor(record: OfflineQueuedEdit, prunedAt: string): OfflineEditQueueTombstone {
  if (!isTerminal(record.state)) {
    fail("invalid-transition", "Only terminal offline edits can be pruned.", { editId: record.id });
  }
  return {
    id: record.id,
    requestFingerprint: record.requestFingerprint,
    authorizationScopeDigest: record.authorizationScopeDigest,
    sourceId: record.sourceId,
    prunedAt,
    terminalState: record.state,
  };
}

export function rejectPrunedIdentity(tombstone: OfflineEditQueueTombstone | undefined, prepared: PreparedEdit): void {
  if (!tombstone) return;
  if (tombstone.requestFingerprint !== prepared.requestFingerprint) {
    fail("idempotency-conflict", "Idempotency key was reused for a different pruned offline edit.", {
      editId: prepared.id,
    });
  }
  fail("edit-pruned", "Offline edit identity was already completed and pruned; it cannot be enqueued again.", {
    editId: prepared.id,
  });
}

export function dependencyState(evidence: OfflineEditDependencyEvidence): OfflineQueuedEditState {
  return "terminalState" in evidence ? evidence.terminalState : evidence.state;
}

export function cloneJson(
  value: unknown,
  ctx: { readonly path: string; readonly depth: number; readonly budget: JsonCaptureBudget },
): OfflineEditJsonValue {
  const { path, depth, budget } = ctx;
  budget.nodes += 1;
  if (budget.nodes > 100_000 || depth > 64) fail("invalid-edit", `${path} exceeds JSON structure limits.`, { path });
  if (value === null || typeof value === "boolean" || typeof value === "string" || typeof value === "number") {
    return captureJsonPrimitive(value, path, budget);
  }
  if (Array.isArray(value)) return cloneJsonArray(value, ctx);
  const record = plainRecord(value, path);
  const keys = Object.keys(record).sort(compareCodeUnits);
  addJsonBytes(budget, 2 + Math.max(0, keys.length - 1) + keys.length, path);
  const out: Record<string, OfflineEditJsonValue> = Object.create(null);
  for (const key of keys) {
    if (key === "__proto__" || key === "prototype" || key === "constructor") {
      fail("invalid-edit", `${path}.${key} is not allowed.`, { path: `${path}.${key}` });
    }
    const descriptor = Object.getOwnPropertyDescriptor(record, key);
    if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) {
      fail("invalid-edit", `${path}.${key} must be an enumerable data property.`, { path: `${path}.${key}` });
    }
    addJsonStringBytes(budget, key, `${path}.${key}`);
    out[key] = cloneJson(descriptor.value, { path: `${path}.${key}`, depth: depth + 1, budget });
  }
  return out;
}

function captureJsonPrimitive(
  value: null | boolean | string | number,
  path: string,
  budget: JsonCaptureBudget,
): null | boolean | string | number {
  if (value === null) {
    addJsonBytes(budget, 4, path);
    return value;
  }
  if (typeof value === "boolean") {
    addJsonBytes(budget, value ? 4 : 5, path);
    return value;
  }
  if (typeof value === "string") {
    addJsonStringBytes(budget, value, path);
    return value;
  }
  if (!Number.isFinite(value)) fail("invalid-edit", `${path} contains a non-finite number.`, { path });
  addJsonBytes(budget, String(value).length, path);
  return value;
}

function cloneJsonArray(
  value: unknown[],
  ctx: { readonly path: string; readonly depth: number; readonly budget: JsonCaptureBudget },
): OfflineEditJsonValue[] {
  const { path, depth, budget } = ctx;
  if (value.length > 100_000 - budget.nodes) {
    fail("invalid-edit", `${path} exceeds JSON structure limits.`, { path });
  }
  const array = denseArray(value, path);
  addJsonBytes(budget, 2 + Math.max(0, array.length - 1), path);
  const out: OfflineEditJsonValue[] = [];
  for (let index = 0; index < array.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(array, index);
    if (!descriptor || !("value" in descriptor)) fail("invalid-edit", `${path} must be dense data.`, { path });
    out.push(cloneJson(descriptor.value, { path: `${path}[${index}]`, depth: depth + 1, budget }));
  }
  return out;
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort(compareCodeUnits)
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(",")}}`;
}

export async function sha256(value: string): Promise<`sha256:${string}`> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) fail("invalid-edit", "Offline edit identity requires Web Crypto SHA-256.", { path: "crypto" });
  const digest = await subtle.digest("SHA-256", encoder.encode(value));
  return `sha256:${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

export function defaultLeaseToken(): string {
  const token = globalThis.crypto?.randomUUID?.();
  if (!token) fail("invalid-edit", "Offline edit leases require crypto.randomUUID().", { path: "crypto" });
  return token;
}

export function validNow(now: () => Date): Date {
  const value = now();
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) fail("invalid-edit", "Queue clock is invalid.");
  return new Date(value.getTime());
}

export function timestamp(now: () => Date): string {
  return validNow(now).toISOString();
}

export function normalizedTimestamp(value: unknown, path: string): string {
  const raw = requiredString(value, path);
  const date = new Date(raw);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== raw) {
    fail("invalid-edit", `${path} must be a normalized ISO-8601 timestamp.`, { path });
  }
  return raw;
}

export function requiredString(value: unknown, path: string): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 1024 ||
    value.trim() !== value ||
    encoder.encode(value).byteLength > 1024
  ) {
    fail("invalid-edit", `${path} must be a normalized non-empty string of at most 1024 UTF-8 bytes.`, { path });
  }
  return value;
}

/**
 * A durable partition key that is persisted verbatim and used as an index key.
 * Screened with the same denylist that governs endpoint normalization; the
 * message names the path and never echoes the rejected value.
 */
export function requiredPersistedIdentity(value: unknown, path: string): string {
  const normalized = requiredString(value, path);
  const reason = screenPersistedString(normalized, "identity");
  if (reason) fail("invalid-edit", credentialScreenMessage(path, reason), { path });
  return normalized;
}

/**
 * Reviewer-authored prose that is persisted verbatim. Screened with the label
 * strictness — a note may contain punctuation a machine identity may not, but
 * it must still not be a request URL or carry credential-shaped material.
 */
export function requiredPersistedLabel(value: unknown, path: string): string {
  const normalized = requiredString(value, path);
  const reason = screenPersistedString(normalized, "label");
  if (reason) fail("invalid-edit", credentialScreenMessage(path, reason), { path });
  return normalized;
}

export function requiredDigest(value: unknown, path: string): `sha256:${string}` {
  if (typeof value !== "string" || !EDIT_ID_PATTERN.test(value)) {
    fail("invalid-edit", `${path} must be a lowercase SHA-256 digest.`, { path });
  }
  return value as `sha256:${string}`;
}

export function requiredId(value: unknown, path: string): string {
  return requiredDigest(value, path);
}

export function positiveInteger(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    fail("invalid-edit", `${path} must be a positive safe integer.`, { path });
  }
  return value;
}

export function tightenedPositive(value: unknown, ceiling: number, path: string): number {
  return Math.min(value === undefined ? ceiling : positiveInteger(value, path), ceiling);
}

export function addJsonStringBytes(budget: JsonCaptureBudget, value: string, path: string): void {
  if (value.length > budget.maxBytes - budget.bytes) {
    fail("invalid-edit", `${path} exceeds the offline edit payload byte limit.`, { path });
  }
  addJsonBytes(budget, encoder.encode(JSON.stringify(value)).byteLength, path);
}

export function addJsonBytes(budget: JsonCaptureBudget, bytes: number, path: string): void {
  budget.bytes += bytes;
  if (budget.bytes > budget.maxBytes) {
    fail("invalid-edit", `${path} exceeds the offline edit payload byte limit.`, { path });
  }
}

export function plainRecord(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    fail("invalid-edit", `${path} must be a plain object.`, { path });
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    fail("invalid-edit", `${path} must be a plain object.`, { path });
  }
  if (Object.getOwnPropertySymbols(value).length > 0) {
    fail("invalid-edit", `${path} must not contain symbol properties.`, { path });
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !("value" in descriptor)) {
      fail("invalid-edit", `${path}.${key} must be a data property.`, { path: `${path}.${key}` });
    }
  }
  return value as Record<string, unknown>;
}

export function allowedKeys(record: Record<string, unknown>, allowed: ReadonlySet<string>, path: string): void {
  for (const key of Object.getOwnPropertyNames(record)) {
    if (!allowed.has(key)) fail("invalid-edit", `${path}.${key} is not supported.`, { path: `${path}.${key}` });
    const descriptor = Object.getOwnPropertyDescriptor(record, key);
    if (!descriptor?.enumerable) {
      fail("invalid-edit", `${path}.${key} must be enumerable.`, { path: `${path}.${key}` });
    }
  }
}

export function denseArray(value: unknown, path: string): readonly unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) {
    fail("invalid-edit", `${path} must be a plain array.`, { path });
  }
  if (Object.getOwnPropertySymbols(value).length > 0) {
    fail("invalid-edit", `${path} must not contain symbol properties.`, { path });
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    if (key === "length") continue;
    const index = Number(key);
    if (!Number.isSafeInteger(index) || index < 0 || index >= value.length || String(index) !== key) {
      fail("invalid-edit", `${path} must not contain named properties.`, { path: `${path}.${key}` });
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) {
      fail("invalid-edit", `${path}[${key}] must be an enumerable data property.`, { path: `${path}[${key}]` });
    }
  }
  for (let index = 0; index < value.length; index += 1) {
    if (!Object.hasOwn(value, index)) {
      fail("invalid-edit", `${path} must not contain sparse entries.`, { path: `${path}[${index}]` });
    }
  }
  return value;
}

export function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function copy<T>(value: T): T {
  return deepFreeze(structuredClone(value));
}

export function deepFreeze<T>(value: T): T {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const child of Object.values(value)) deepFreeze(child);
  return value;
}

export function fail(
  code: OfflineEditQueueErrorCode,
  message: string,
  options?: { readonly cause?: unknown; readonly editId?: string; readonly path?: string },
): never {
  throw new HonuaOfflineEditQueueError(code, message, options);
}
