import { keepLocalRefusal } from "../replay-pins.js";
import {
  CANCEL_KEYS,
  type CancelOfflineEditInput,
  type MarkOfflineEditAppliedInput,
  type MarkOfflineEditConflictedInput,
  type MarkOfflineEditRetryInput,
  type NormalizedQueueOptions,
  type OfflineEditConflictResolutionOutcome,
  type OfflineQueuedEdit,
  RESOLVE_CONFLICT_KEYS,
  type ResolveOfflineEditConflictInput,
} from "./types.js";
import {
  allowedKeys,
  appendAudit,
  captureApplied,
  captureConflict,
  captureRetry,
  deepFreeze,
  fail,
  plainRecord,
  requiredPersistedIdentity,
  requiredPersistedLabel,
  requiredString,
  timestamp,
  validNow,
} from "./validation.js";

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
