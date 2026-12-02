import {
  type OfflineEditPins,
  copyOfflineEditPins,
  isOfflineEditConflictClass,
  isStoredOfflineEditPins,
} from "../replay-pins.js";
import {
  JsonCaptureBudgetTracker,
  allowedKeys,
  canonicalJson,
  compareCodeUnits,
  deepFreeze,
  denseArray,
  fail,
  normalizedTimestamp,
  plainRecord,
  positiveInteger,
  requiredDigest,
  requiredPersistedIdentity,
  requiredString,
  validNow,
} from "./json-capture.js";
import {
  APPLIED_KEYS,
  CLAIM_KEYS,
  CONFLICT_KEYS,
  type ClaimOfflineEditsOptions,
  FEATURE_EDIT_KEYS,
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

export {
  allowedKeys,
  canonicalJson,
  compareCodeUnits,
  copy,
  deepFreeze,
  defaultLeaseToken,
  denseArray,
  fail,
  normalizedTimestamp,
  plainRecord,
  positiveInteger,
  requiredDigest,
  requiredId,
  requiredPersistedIdentity,
  requiredPersistedLabel,
  requiredString,
  sha256,
  tightenedPositive,
  timestamp,
  validNow,
} from "./json-capture.js";

export function captureFeatureEdit(value: unknown, maxPayloadBytes: number): OfflineFeatureEdit {
  const record = plainRecord(value, "edit");
  allowedKeys(record, FEATURE_EDIT_KEYS, "edit");
  const operation = record.operation;
  if (operation !== "add" && operation !== "update" && operation !== "delete") {
    fail("invalid-edit", "edit.operation is invalid.", { path: "edit.operation" });
  }
  const featureId = captureFeatureId(record.featureId, operation);
  const tracker = new JsonCaptureBudgetTracker(maxPayloadBytes);
  const capturedAttributes =
    record.attributes === undefined ? undefined : tracker.clone(record.attributes, "edit.attributes");
  const attributes =
    capturedAttributes === undefined
      ? undefined
      : (plainRecord(capturedAttributes, "edit.attributes") as Readonly<Record<string, OfflineEditJsonValue>>);
  const geometry = record.geometry === undefined ? undefined : tracker.clone(record.geometry, "edit.geometry");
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
