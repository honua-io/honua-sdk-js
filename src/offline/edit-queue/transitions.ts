import {
  type ClaimOfflineEditsOptions,
  DEFAULT_OFFLINE_EDIT_QUEUE_MAX_AUDIT_EVENTS,
  DEFAULT_OFFLINE_EDIT_QUEUE_MAX_DEPENDENCIES,
  DEFAULT_OFFLINE_EDIT_QUEUE_MAX_EDITS,
  DEFAULT_OFFLINE_EDIT_QUEUE_MAX_PAYLOAD_BYTES,
  ENQUEUE_KEYS,
  type EnqueueOfflineEditInput,
  HONUA_OFFLINE_EDIT_QUEUE_VERSION,
  type NormalizedClaimOptions,
  type NormalizedPruneOptions,
  type NormalizedQueueOptions,
  type OfflineEditDependencyEvidence,
  type OfflineEditEnqueueResult,
  type OfflineEditQueueMetadata,
  type OfflineEditQueueOptions,
  type OfflineEditQueueTombstone,
  type OfflineQueuedEdit,
  type PreparedEdit,
  isTerminal,
} from "./types.js";
import {
  allowedKeys,
  appendAudit,
  canonicalJson,
  captureClaimOptions,
  captureDependencies,
  captureFeatureEdit,
  capturePins,
  compareCodeUnits,
  deepFreeze,
  defaultLeaseToken,
  dependencyState,
  fail,
  matchesPartition,
  plainRecord,
  requiredDigest,
  requiredPersistedIdentity,
  requiredString,
  sha256,
  sortedRecords,
  tightenedPositive,
} from "./validation.js";

export { cancelRecord, resolveConflictRecord, transitionRecord } from "./outcomes.js";

export function normalizeOptions(options: OfflineEditQueueOptions): NormalizedQueueOptions {
  return {
    now: options.now ?? (() => new Date()),
    createLeaseToken: options.createLeaseToken ?? defaultLeaseToken,
    maxEdits: tightenedPositive(options.maxEdits, DEFAULT_OFFLINE_EDIT_QUEUE_MAX_EDITS, "maxEdits"),
    maxPayloadBytes: tightenedPositive(
      options.maxPayloadBytes,
      DEFAULT_OFFLINE_EDIT_QUEUE_MAX_PAYLOAD_BYTES,
      "maxPayloadBytes",
    ),
    maxAuditEvents: tightenedPositive(
      options.maxAuditEvents,
      DEFAULT_OFFLINE_EDIT_QUEUE_MAX_AUDIT_EVENTS,
      "maxAuditEvents",
    ),
    maxDependencies: tightenedPositive(
      options.maxDependencies,
      DEFAULT_OFFLINE_EDIT_QUEUE_MAX_DEPENDENCIES,
      "maxDependencies",
    ),
  };
}

export async function prepareEdit(
  input: EnqueueOfflineEditInput,
  options: NormalizedQueueOptions,
): Promise<PreparedEdit> {
  const record = plainRecord(input, "input");
  allowedKeys(record, ENQUEUE_KEYS, "input");
  const authorizationScopeDigest = requiredDigest(record.authorizationScopeDigest, "authorizationScopeDigest");
  const sourceId = requiredPersistedIdentity(record.sourceId, "sourceId");
  const idempotencyKey = requiredPersistedIdentity(record.idempotencyKey, "idempotencyKey");
  const edit = captureFeatureEdit(record.edit, options.maxPayloadBytes);
  const dependencyIds = captureDependencies(record.dependencyIds, options.maxDependencies);
  const pins = record.pins === undefined ? undefined : capturePins(record.pins);
  const identity = { authorizationScopeDigest, sourceId, idempotencyKey };
  const request = { ...identity, edit, dependencyIds, ...(pins === undefined ? {} : { pins }) };
  const [id, requestFingerprint] = await Promise.all([
    sha256(`honua-offline-edit:v1:${canonicalJson(identity)}`),
    sha256(`honua-offline-edit-request:v1:${canonicalJson(request)}`),
  ]);
  if (dependencyIds.includes(id))
    fail("invalid-edit", "Offline edit cannot depend on itself.", { path: "dependencyIds" });
  return { id, requestFingerprint, ...request };
}

export function enqueueRecord(input: {
  readonly records: readonly OfflineQueuedEdit[];
  readonly tombstones: ReadonlyMap<string, OfflineEditQueueTombstone>;
  readonly prepared: PreparedEdit;
  readonly now: string;
  readonly options: NormalizedQueueOptions;
}): { readonly result: OfflineEditEnqueueResult; readonly record?: OfflineQueuedEdit } {
  const { records, tombstones, prepared, now, options } = input;
  const existing = records.find((record) => record.id === prepared.id);
  const byId = new Map(records.map((record) => [record.id, record]));
  return enqueuePreparedRecord({
    existing,
    dependencies: prepared.dependencyIds.map((id) => byId.get(id) ?? tombstones.get(id)),
    queueSize: records.length,
    prepared,
    now,
    options,
  });
}

function assertEnqueueDependencies(
  prepared: PreparedEdit,
  dependencies: readonly (OfflineEditDependencyEvidence | undefined)[],
): void {
  for (let index = 0; index < prepared.dependencyIds.length; index += 1) {
    const dependencyId = prepared.dependencyIds[index];
    const dependency = dependencies[index];
    if (dependency?.id !== dependencyId) {
      fail("dependency-not-found", `Offline edit dependency "${dependencyId}" was not found.`, {
        editId: prepared.id,
      });
    }
    if (!matchesPartition(dependency, prepared)) {
      fail("invalid-edit", `Offline edit dependency "${dependencyId}" belongs to another partition.`, {
        editId: prepared.id,
        path: `dependencyIds[${index}]`,
      });
    }
    const state = dependencyState(dependency);
    if (state === "conflicted" || state === "cancelled") {
      fail("invalid-edit", `Offline edit dependency "${dependencyId}" did not complete successfully.`, {
        editId: prepared.id,
        path: `dependencyIds[${index}]`,
      });
    }
  }
}

export function enqueuePreparedRecord(input: {
  readonly existing: OfflineQueuedEdit | undefined;
  readonly dependencies: readonly (OfflineEditDependencyEvidence | undefined)[];
  readonly queueSize: number;
  readonly prepared: PreparedEdit;
  readonly now: string;
  readonly options: NormalizedQueueOptions;
}): { readonly result: OfflineEditEnqueueResult; readonly record?: OfflineQueuedEdit } {
  const { existing, dependencies, queueSize, prepared, now, options } = input;
  if (existing) {
    if (existing.requestFingerprint !== prepared.requestFingerprint) {
      fail("idempotency-conflict", "Idempotency key was reused for a different offline edit.", {
        editId: prepared.id,
      });
    }
    return { result: { status: "duplicate", edit: existing } };
  }
  if (queueSize >= options.maxEdits) fail("queue-limit-exceeded", "Offline edit queue limit exceeded.");
  assertEnqueueDependencies(prepared, dependencies);
  const record: OfflineQueuedEdit = deepFreeze({
    version: HONUA_OFFLINE_EDIT_QUEUE_VERSION,
    ...prepared,
    state: "pending",
    createdAt: now,
    updatedAt: now,
    attemptCount: 0,
    audit: [{ sequence: 1, kind: "enqueued", at: now, attempt: 0 }],
  });
  return { result: { status: "enqueued", edit: record }, record };
}

export function claimRecords(
  store: {
    readonly records: readonly OfflineQueuedEdit[];
    readonly tombstones: ReadonlyMap<string, OfflineEditQueueTombstone>;
  },
  input: ClaimOfflineEditsOptions,
  options: NormalizedQueueOptions,
): { readonly claimed: readonly OfflineQueuedEdit[]; readonly changed: readonly OfflineQueuedEdit[] } {
  const { records, tombstones } = store;
  const normalized = captureClaimOptions(input, options);
  const nowMs = normalized.now.getTime();
  const byId = new Map(records.map((record) => [record.id, record]));
  const eligible = sortedRecords(records).filter((record) => {
    if (!matchesPartition(record, normalized)) return false;
    if (
      !record.dependencyIds.every(
        (id) => byId.get(id)?.state === "applied" || tombstones.get(id)?.terminalState === "applied",
      )
    )
      return false;
    if (record.state === "pending") return true;
    if (record.state === "retryable") return Date.parse(record.retry?.retryAt ?? "") <= nowMs;
    return record.state === "leased" && Date.parse(record.lease?.expiresAt ?? "") <= nowMs;
  });
  const claimed: OfflineQueuedEdit[] = [];
  for (const record of eligible.slice(0, normalized.limit)) claimed.push(claimRecord(record, normalized, options));
  return { claimed, changed: claimed };
}

export function claimRecord(
  record: OfflineQueuedEdit,
  claim: NormalizedClaimOptions,
  options: NormalizedQueueOptions,
): OfflineQueuedEdit {
  const reclaimed = record.state === "leased";
  const token = requiredString(options.createLeaseToken(), "leaseToken");
  const at = claim.now.toISOString();
  const expiresAt = new Date(claim.now.getTime() + claim.leaseDurationMs).toISOString();
  const attemptCount = record.attemptCount + 1;
  return deepFreeze({
    ...record,
    state: "leased" as const,
    updatedAt: at,
    attemptCount,
    lease: { token, workerId: claim.workerId, expiresAt },
    retry: undefined,
    audit: appendAudit(
      record,
      {
        kind: reclaimed ? "lease-reclaimed" : "claimed",
        at,
        attempt: attemptCount,
        workerId: claim.workerId,
      },
      options,
    ),
  });
}

export function terminalPruneCandidates(
  records: readonly OfflineQueuedEdit[],
  options: NormalizedPruneOptions,
): readonly OfflineQueuedEdit[] {
  return records
    .filter(
      (record) =>
        matchesPartition(record, options) &&
        isTerminal(record.state) &&
        Date.parse(record.updatedAt) <= options.terminalBeforeMs,
    )
    .sort(compareUpdated);
}

export function hasActiveDependent(records: readonly OfflineQueuedEdit[], editId: `sha256:${string}`): boolean {
  return records.some((record) => !isTerminal(record.state) && record.dependencyIds.includes(editId));
}

export function compareMetadataCreated(left: OfflineEditQueueMetadata, right: OfflineEditQueueMetadata): number {
  return Date.parse(left.createdAt) - Date.parse(right.createdAt) || compareCodeUnits(left.id, right.id);
}

export function compareMetadataUpdated(left: OfflineEditQueueMetadata, right: OfflineEditQueueMetadata): number {
  return Date.parse(left.updatedAt) - Date.parse(right.updatedAt) || compareCodeUnits(left.id, right.id);
}

export function compareUpdated(left: OfflineQueuedEdit, right: OfflineQueuedEdit): number {
  return Date.parse(left.updatedAt) - Date.parse(right.updatedAt) || compareCodeUnits(left.id, right.id);
}
