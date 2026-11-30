/**
 * Undo for edits the server already committed.
 *
 * An in-session undo only rewinds staged state. Once an edit is committed,
 * undoing it means sending a second, compensating edit — and that is only safe
 * when the compensation is deterministic: the exact inverse, computable from
 * what the caller retained. {@link planCompensatingEdit} decides that up
 * front and refuses by name when it is not, and {@link undoCommittedEdit}
 * reports `undone` only after the server accepted every compensating row.
 *
 * The compensating write carries no version precondition, so it overwrites
 * any change another writer made after the committed edit: undo is
 * last-writer-wins for the feature it restores. Pass `before` as the editable
 * members the caller read (no server-managed fields a protocol rejects on
 * update).
 *
 * | Committed edit | Compensation | When refused |
 * | --- | --- | --- |
 * | create | delete the created feature | no committed feature id |
 * | update | write the full prior feature back | a changed member has no prior value, or the prior state cannot be snapshotted |
 * | delete | refused: re-adding mints a new identity | always |
 * | attachment add | delete the added attachment | no committed attachment id |
 * | attachment update / delete | refused: the prior content is not retained | always |
 *
 * @module
 */

import { isAuthorizationLossError, isAuthorizationLossOutcome } from "./authorization-loss.js";
import type {
  AttachmentDelete,
  AttachmentEditOutcome,
  CanonicalFeature,
  EditEnvelope,
  EditOutcome,
  FeatureId,
  Source,
} from "./types.js";

export type CommittedEdit<T = Record<string, unknown>> =
  | { readonly operation: "create"; readonly featureId?: FeatureId }
  | { readonly operation: "update"; readonly before: CanonicalFeature<T>; readonly after: CanonicalFeature<T> }
  | { readonly operation: "delete"; readonly featureId: FeatureId }
  | { readonly operation: "attachment-add"; readonly parentId: FeatureId; readonly attachmentId?: FeatureId }
  | { readonly operation: "attachment-update"; readonly parentId: FeatureId; readonly attachmentId: FeatureId }
  | {
      readonly operation: "attachment-delete";
      readonly parentId: FeatureId;
      readonly attachmentIds: readonly FeatureId[];
    };

export type CompensationRefusalReason =
  /** Re-adding a deleted feature mints a new identity, so related state would not converge. */
  | "delete-not-reversible"
  /** The prior attachment content was not retained, so it cannot be restored. */
  | "attachment-content-not-retained"
  /** The server's id for what was created is unknown. */
  | "missing-committed-id"
  /** An updated member has no prior value to restore. */
  | "missing-prior-value"
  /** The prior state holds values that cannot be snapshotted (functions, class instances, proxies). */
  | "prior-state-not-cloneable";

export type CompensationPlan<T = Record<string, unknown>> =
  | {
      readonly kind: "reversible";
      /** The caller's input, held by reference; only `compensation` is a snapshot. */
      readonly edit: CommittedEdit<T>;
      readonly compensation:
        | { readonly target: "features"; readonly envelope: EditEnvelope<T> }
        | { readonly target: "attachments"; readonly request: AttachmentDelete };
    }
  | { readonly kind: "refused"; readonly edit: CommittedEdit<T>; readonly reason: CompensationRefusalReason };

export type UndoStatus = "undone" | "refused" | "partial-failure" | "authorization-lost" | "failed";

export interface UndoReceipt<T = Record<string, unknown>> {
  readonly status: UndoStatus;
  readonly plan: CompensationPlan<T>;
  /** Rows the server did not accept; empty unless `status` is `partial-failure`. */
  readonly rejected: readonly (EditOutcome | AttachmentEditOutcome)[];
  readonly error?: unknown;
}

/** Decide, without any I/O, whether a committed edit has a deterministic inverse. */
export function planCompensatingEdit<T>(edit: CommittedEdit<T>): CompensationPlan<T> {
  const refuse = (reason: CompensationRefusalReason): CompensationPlan<T> =>
    Object.freeze({ kind: "refused", edit, reason });
  switch (edit.operation) {
    case "create":
      if (edit.featureId === undefined) return refuse("missing-committed-id");
      return reversible(edit, { target: "features", envelope: { deletes: [edit.featureId] } });
    case "update":
      return planUpdateCompensation(edit, refuse);
    case "delete":
      return refuse("delete-not-reversible");
    case "attachment-add":
      if (edit.attachmentId === undefined) return refuse("missing-committed-id");
      return reversible(edit, {
        target: "attachments",
        request: { parentId: edit.parentId, attachmentIds: [edit.attachmentId] },
      });
    case "attachment-update":
    case "attachment-delete":
      return refuse("attachment-content-not-retained");
  }
}

/** Send the compensating edit; `undone` only once the server accepted every row of it. */
export async function undoCommittedEdit<T>(
  source: Source<T>,
  plan: CompensationPlan<T>,
  options: { readonly signal?: AbortSignal } = {},
): Promise<UndoReceipt<T>> {
  if (plan.kind === "refused") return receipt(plan, "refused");
  const { compensation } = plan;
  const signal = options.signal === undefined ? {} : { signal: options.signal };
  let rows: readonly (EditOutcome | AttachmentEditOutcome)[];
  try {
    rows =
      compensation.target === "features"
        ? allRows(await source.applyEdits({ ...compensation.envelope, ...signal }))
        : await source.attachments.delete({ ...compensation.request, ...signal });
  } catch (error) {
    return receipt(plan, isAuthorizationLossError(error) ? "authorization-lost" : "failed", { error });
  }
  const rejected = rows.filter((row) => !row.success);
  if (rows.length === 0) return receipt(plan, "failed");
  if (rejected.length === 0) return receipt(plan, "undone");
  if (rejected.some(isAuthorizationLossOutcome)) {
    return receipt(plan, "authorization-lost", { rejected });
  }
  return receipt(plan, "partial-failure", { rejected });
}

function planUpdateCompensation<T>(
  edit: Extract<CommittedEdit<T>, { operation: "update" }>,
  refuse: (reason: CompensationRefusalReason) => CompensationPlan<T>,
): CompensationPlan<T> {
  const id = edit.before.id ?? edit.after.id;
  if (id === undefined) return refuse("missing-committed-id");
  const before = edit.before.attributes as Record<string, unknown>;
  const after = edit.after.attributes as Record<string, unknown>;
  if (Object.keys(after).some((name) => !Object.hasOwn(before, name))) return refuse("missing-prior-value");
  if (edit.after.geometry !== undefined && edit.before.geometry === undefined) return refuse("missing-prior-value");
  // The whole prior feature, not only the changed members: protocols that
  // replace a feature on update would otherwise erase what the undo omitted.
  // A snapshot, so later edits to the caller's feature cannot change what undo restores.
  const snapshot = snapshotOf({ attributes: before, geometry: edit.before.geometry });
  if (snapshot === undefined) return refuse("prior-state-not-cloneable");
  const update = {
    id,
    attributes: snapshot.attributes as T,
    ...(snapshot.geometry === undefined ? {} : { geometry: snapshot.geometry }),
  } as CanonicalFeature<T>;
  return reversible(edit, { target: "features", envelope: { updates: [update] } });
}

function snapshotOf<S>(state: S): S | undefined {
  try {
    return structuredClone(state);
  } catch {
    return undefined;
  }
}

function reversible<T>(
  edit: CommittedEdit<T>,
  compensation: Extract<CompensationPlan<T>, { kind: "reversible" }>["compensation"],
): CompensationPlan<T> {
  return Object.freeze({ kind: "reversible", edit, compensation: Object.freeze(compensation) });
}

function allRows(result: {
  added: readonly EditOutcome[];
  updated: readonly EditOutcome[];
  deleted: readonly EditOutcome[];
}) {
  return [...result.added, ...result.updated, ...result.deleted];
}

function receipt<T>(
  plan: CompensationPlan<T>,
  status: UndoStatus,
  details: { readonly rejected?: readonly (EditOutcome | AttachmentEditOutcome)[]; readonly error?: unknown } = {},
): UndoReceipt<T> {
  return Object.freeze({
    status,
    plan,
    rejected: Object.freeze([...(details.rejected ?? [])]),
    ...(details.error === undefined ? {} : { error: details.error }),
  });
}
