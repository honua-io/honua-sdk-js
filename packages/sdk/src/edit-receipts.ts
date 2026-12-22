import { HonuaValidationError } from "./errors.js";
import type { EditResult, FeatureEdits } from "./types.js";

export const INDETERMINATE_EDIT = "honua.edit.indeterminate";

export function indeterminateEditError(hint?: string): HonuaValidationError {
  const message = "Edit outcome unknown. Reconcile with the source before replay.";
  return new HonuaValidationError(hint ? `${hint} ${message}` : message, { code: INDETERMINATE_EDIT });
}

export function indeterminateEdit(): never {
  throw indeterminateEditError();
}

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
