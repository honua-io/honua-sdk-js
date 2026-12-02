import { keepLocalRefusal } from "../replay-pins.js";
import {
  CANCEL_KEYS,
  type CancelOfflineEditInput,
  type ClaimOfflineEditsOptions,
  DEFAULT_OFFLINE_EDIT_QUEUE_MAX_AUDIT_EVENTS,
  DEFAULT_OFFLINE_EDIT_QUEUE_MAX_DEPENDENCIES,
  DEFAULT_OFFLINE_EDIT_QUEUE_MAX_EDITS,
  DEFAULT_OFFLINE_EDIT_QUEUE_MAX_PAYLOAD_BYTES,
  ENQUEUE_KEYS,
  type EnqueueOfflineEditInput,
  HONUA_OFFLINE_EDIT_QUEUE_VERSION,
  type MarkOfflineEditAppliedInput,
  type MarkOfflineEditConflictedInput,
  type MarkOfflineEditRetryInput,
  type NormalizedClaimOptions,
  type NormalizedPruneOptions,
  type NormalizedQueueOptions,
  type OfflineEditConflictResolutionOutcome,
  type OfflineEditDependencyEvidence,
  type OfflineEditEnqueueResult,
  type OfflineEditQueueMetadata,
  type OfflineEditQueueOptions,
  type OfflineEditQueueTombstone,
  type OfflineQueuedEdit,
  type PreparedEdit,
  RESOLVE_CONFLICT_KEYS,
  type ResolveOfflineEditConflictInput,
  isTerminal,
} from "./types.js";
import {
  allowedKeys,
  appendAudit,
  canonicalJson,
  captureApplied,
  captureClaimOptions,
  captureConflict,
  captureDependencies,
  captureFeatureEdit,
  capturePins,
  captureRetry,
  compareCodeUnits,
  deepFreeze,
  defaultLeaseToken,
  dependencyState,
  fail,
  matchesPartition,
  plainRecord,
  requiredDigest,
  requiredPersistedIdentity,
  requiredPersistedLabel,
  requiredString,
  sha256,
  sortedRecords,
  tightenedPositive,
  timestamp,
  validNow,
} from "./validation.js";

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

export function transitionRecord(spec: {
  readonly record: OfflineQueuedEdit;
  readonly leaseToken: string;
  readonly state: "applied" | "retryable" | "conflicted";
  readonly input: MarkOfflineEditAppliedInput | MarkOfflineEditRetryInput | MarkOfflineEditConflictedInput;
  readonly options: NormalizedQueueOptions;
}): OfflineQueuedEdit {
  const { record, leaseToken, state, input, options } = spec;
  const token = requiredString(leaseToken, "leaseToken");
  const now = validNow(options.now);
  if (record.state !== "leased" || !record.lease) {
    fail("invalid-transition", "Offline edit is not currently leased.", { editId: record.id });
  }
  if (record.lease.token !== token) {
    fail("lease-mismatch", "Offline edit lease token does not match.", { editId: record.id });
  }
  if (Date.parse(record.lease.expiresAt) <= now.getTime()) {
    fail("lease-expired", "Offline edit lease has expired.", { editId: record.id });
  }
  const at = now.toISOString();
  if (state === "applied") {
    return buildAppliedTransition(record, input as MarkOfflineEditAppliedInput, { at, options });
  }
  if (state === "retryable") {
    return buildRetryTransition(record, input as MarkOfflineEditRetryInput, { now, at, options });
  }
  return buildConflictTransition(record, input as MarkOfflineEditConflictedInput, { at, options });
}

function buildAppliedTransition(
  record: OfflineQueuedEdit,
  input: MarkOfflineEditAppliedInput,
  ctx: { readonly at: string; readonly options: NormalizedQueueOptions },
): OfflineQueuedEdit {
  const outcome = captureApplied(input, ctx.at);
  return deepFreeze({
    ...record,
    state: "applied" as const,
    updatedAt: ctx.at,
    lease: undefined,
    retry: undefined,
    applied: outcome,
    audit: appendAudit(
      record,
      {
        kind: "applied",
        at: ctx.at,
        attempt: record.attemptCount,
        ...(outcome.serverOperationId ? { serverOperationId: outcome.serverOperationId } : {}),
        ...(outcome.serverGeneration ? { serverGeneration: outcome.serverGeneration } : {}),
      },
      ctx.options,
    ),
  });
}

function buildRetryTransition(
  record: OfflineQueuedEdit,
  input: MarkOfflineEditRetryInput,
  ctx: { readonly now: Date; readonly at: string; readonly options: NormalizedQueueOptions },
): OfflineQueuedEdit {
  const outcome = captureRetry(input, ctx.now);
  return deepFreeze({
    ...record,
    state: "retryable" as const,
    updatedAt: ctx.at,
    lease: undefined,
    retry: outcome,
    audit: appendAudit(
      record,
      { kind: "retry-scheduled", at: ctx.at, attempt: record.attemptCount, reasonCode: outcome.reasonCode },
      ctx.options,
    ),
  });
}

function buildConflictTransition(
  record: OfflineQueuedEdit,
  input: MarkOfflineEditConflictedInput,
  ctx: { readonly at: string; readonly options: NormalizedQueueOptions },
): OfflineQueuedEdit {
  const outcome = captureConflict(input, ctx.at);
  return deepFreeze({
    ...record,
    state: "conflicted" as const,
    updatedAt: ctx.at,
    lease: undefined,
    retry: undefined,
    conflict: outcome,
    conflictResolution: undefined,
    audit: appendAudit(
      record,
      {
        kind: "conflicted",
        at: ctx.at,
        attempt: record.attemptCount,
        conflictId: outcome.conflictId,
        ...(outcome.serverGeneration ? { serverGeneration: outcome.serverGeneration } : {}),
      },
      ctx.options,
    ),
  });
}

export function cancelRecord(
  record: OfflineQueuedEdit,
  input: CancelOfflineEditInput,
  options: NormalizedQueueOptions,
): OfflineQueuedEdit {
  if (record.state !== "pending" && record.state !== "retryable") {
    fail("invalid-transition", "Only pending or retryable offline edits can be cancelled.", { editId: record.id });
  }
  const value = plainRecord(input, "outcome");
  allowedKeys(value, CANCEL_KEYS, "outcome");
  const reasonCode = requiredString(value.reasonCode, "reasonCode");
  const at = timestamp(options.now);
  return deepFreeze({
    ...record,
    state: "cancelled" as const,
    updatedAt: at,
    retry: undefined,
    cancellation: { cancelledAt: at, reasonCode },
    audit: appendAudit(record, { kind: "cancelled", at, attempt: record.attemptCount, reasonCode }, options),
  });
}

/**
 * Close a conflicted record's conflict with a reviewed choice.
 *
 * Three properties make the transition safe to trust:
 *
 * - **It is bound to the conflict it claims to close.** A resolution naming a
 *   different `conflictId` than the record carries is refused, so a review of a
 *   conflict the queue has already replaced cannot land on the newer one.
 * - **It leaves no conflicted state behind.** `conflict` is cleared and its
 *   identity, detection time, and server generation move into the resolution,
 *   so nothing that reads conflicted records — a replay pass, the local-first
 *   status, the sync-conflict projection — can re-surface a closed conflict.
 * - **It is honest about delivery.** The resolution is recorded as
 *   `unacknowledged-by-server`, because nothing here reaches a server. A
 *   requeued edit is re-delivered by an ordinary replay pass; a discarded one
 *   is terminal and was never delivered at all.
 */
function parseConflictResolutionInput(
  record: OfflineQueuedEdit,
  input: ResolveOfflineEditConflictInput,
): {
  readonly conflict: NonNullable<OfflineQueuedEdit["conflict"]>;
  readonly conflictId: string;
  readonly choice: "accept-client" | "accept-server" | "discard";
  readonly resolvedBy: string | undefined;
  readonly note: string | undefined;
  readonly accepted: string | undefined;
} {
  if (record.state !== "conflicted" || !record.conflict) {
    fail("invalid-transition", "Only a conflicted offline edit can have its conflict resolved.", { editId: record.id });
  }
  const value = plainRecord(input, "resolution");
  allowedKeys(value, RESOLVE_CONFLICT_KEYS, "resolution");
  const conflictId = requiredString(value.conflictId, "resolution.conflictId");
  if (conflictId !== record.conflict.conflictId) {
    fail("invalid-edit", "resolution.conflictId does not match the conflict this edit carries.", {
      editId: record.id,
      path: "resolution.conflictId",
    });
  }
  const choice = value.choice;
  if (choice !== "accept-client" && choice !== "accept-server" && choice !== "discard") {
    fail("invalid-edit", "resolution.choice must be accept-client, accept-server, or discard.", {
      editId: record.id,
      path: "resolution.choice",
    });
  }
  const resolvedBy =
    value.resolvedBy === undefined ? undefined : requiredPersistedIdentity(value.resolvedBy, "resolution.resolvedBy");
  const note = value.note === undefined ? undefined : requiredPersistedLabel(value.note, "resolution.note");
  const accepted = value.acceptedRemoteVersion as string | undefined;
  const refused = keepLocalRefusal({ conflict: record.conflict, choice, accepted });
  if (refused) fail("invalid-edit", refused.message, { editId: record.id, path: refused.path });
  return { conflict: record.conflict, conflictId, choice, resolvedBy, note, accepted };
}

export function resolveConflictRecord(
  record: OfflineQueuedEdit,
  input: ResolveOfflineEditConflictInput,
  options: NormalizedQueueOptions,
): OfflineQueuedEdit {
  const { conflict, conflictId, choice, resolvedBy, note, accepted } = parseConflictResolutionInput(record, input);
  const at = timestamp(options.now);
  const requeued = choice === "accept-client";
  const resolution: OfflineEditConflictResolutionOutcome = {
    conflictId,
    detectedAt: conflict.detectedAt,
    ...(conflict.serverGeneration === undefined ? {} : { serverGeneration: conflict.serverGeneration }),
    ...(conflict.conflictClass === undefined ? {} : { conflictClass: conflict.conflictClass }),
    choice,
    disposition: requeued ? "requeued" : "discarded",
    acknowledgement: "unacknowledged-by-server",
    resolvedAt: at,
    ...(resolvedBy === undefined ? {} : { resolvedBy }),
    ...(note === undefined ? {} : { note }),
    ...(accepted === undefined ? {} : { acceptedRemoteVersion: accepted }),
  };
  const audit = appendAudit(
    record,
    { kind: "conflict-resolved", at, attempt: record.attemptCount, conflictId, resolutionChoice: choice },
    options,
  );
  return deepFreeze({
    ...record,
    state: requeued ? ("pending" as const) : ("cancelled" as const),
    updatedAt: at,
    lease: undefined,
    retry: undefined,
    conflict: undefined,
    conflictResolution: resolution,
    ...(requeued ? {} : { cancellation: { cancelledAt: at, reasonCode: `conflict-resolved:${choice}` } }),
    audit,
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
