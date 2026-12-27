import { HonuaValidationError, isHonuaError } from "./errors.js";
import type { EditResult, FeatureEdits } from "./types.js";

export const INDETERMINATE_EDIT = "honua.edit.indeterminate";

export function indeterminateEditError(hint?: string, cause?: unknown): HonuaValidationError {
  const message = "Edit outcome unknown. Reconcile with the source before replay.";
  return new HonuaValidationError(hint ? `${hint} ${message}` : message, { code: INDETERMINATE_EDIT, cause });
}

export function indeterminateEdit(): never {
  throw indeterminateEditError();
}

/** The request went on to an address that the SDK did not choose, so nobody can tell what became of it. */
export const REDIRECT_FOLLOWED = "honua.http.redirect_followed";

/** The server may have applied the edits although no answer arrived. One with too many requests refuses them unread. */
export const isLostReply = (error: unknown): boolean =>
  isHonuaError(error) && (error.code === REDIRECT_FOLLOWED || (error.retryable && error.kind !== "rate_limit"));

/** Failures of what an edit needs before its request, such as a read of the stored shapes. */
const UNSENT = new WeakSet<object>();

export async function beforeSending<T>(prepare: () => Promise<T>): Promise<T> {
  try {
    return await prepare();
  } catch (error) {
    if (isHonuaError(error)) UNSENT.add(error);
    throw error;
  }
}

const REFUSED_KINDS = new Set(["validation", "auth", "conflict", "not_found", "capability"]);

/** The server answered that it did not apply the edits, or they were never sent. */
export const wasNotApplied = (error: unknown): boolean =>
  isHonuaError(error) &&
  (UNSENT.has(error) ||
    (error.code !== INDETERMINATE_EDIT &&
      !isLostReply(error) &&
      error.kind !== "aborted" &&
      (error.status !== undefined ? error.status < 500 : REFUSED_KINDS.has(error.kind))));

/** A commit flag alone cannot confirm the disposition of each submitted row. */
export function verifyReceipt(edits: FeatureEdits, result: EditResult): EditResult {
  if (typeof result?.committed !== "boolean") indeterminateEdit();
  for (const op of ["adds", "updates", "deletes"] as const) {
    const rows = result[op];
    if (!Array.isArray(rows) || rows.length !== (edits[op]?.length ?? 0)) indeterminateEdit();
    for (const [i, row] of rows.entries()) {
      const expected = op === "deletes" ? edits.deletes?.[i] : op === "updates" ? edits.updates?.[i]?.id : undefined;
      if (expected !== undefined && row?.id !== undefined && String(row.id) !== String(expected)) indeterminateEdit();
      if (typeof row?.success !== "boolean" || (row.success && row.error != null)) indeterminateEdit();
      if (!row.success && result.committed && result.rollbackOnFailure) indeterminateEdit();
    }
  }
  return result;
}
