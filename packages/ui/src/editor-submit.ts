import { isHonuaError } from "@honua/sdk";
import type { EditResult, FeatureEdits, HonuaSource } from "@honua/sdk";
import { type OfflineEditQueue, type QueuedEditBatch, createIdempotencyKey } from "@honua/sdk/offline";
import type { QueryFeature } from "@honua/sdk/query";

export interface EditorFieldConflict {
  readonly field: string;
  readonly base: unknown;
  readonly local: unknown;
  readonly server: unknown;
}

export type EditorOperation = "create" | "update" | "delete";
export type EditorSourceLike = Pick<HonuaSource<Record<string, unknown>>, "id" | "applyEdits"> & {
  /** Optional server read used for optimistic conflict detection before updates. */
  readCurrent?: (id: string | number) => Promise<QueryFeature | null>;
};
export type EditorOfflineQueueLike = Pick<OfflineEditQueue, "enqueue"> &
  Partial<Pick<OfflineEditQueue, "followCreates">>;

/** `unknown`: the server may have applied the edit. Only the same key may send it again. */
export type EditorOutcome = "saved" | "queued" | "unknown" | "failed" | "unchanged" | "conflict";

export interface EditorSaveResult {
  /** True once the edit is saved, or queued without having been sent. False while its outcome is unknown. */
  readonly ok: boolean;
  readonly outcome: EditorOutcome;
  readonly queued: boolean;
  readonly operation?: EditorOperation;
  readonly feature?: QueryFeature;
  readonly featureId?: string;
  readonly result?: EditResult;
  readonly batch?: QueuedEditBatch<Record<string, unknown>>;
  readonly errors?: Readonly<Record<string, string>>;
  readonly conflicts?: readonly EditorFieldConflict[];
  /** The source may hold the new record already. Check it and cancel the new feature before adding it again. */
  readonly needsReconciliation?: boolean;
  readonly error?: string;
}

export interface EditConflictCheck {
  readonly id: string | number;
  readonly base: Readonly<Record<string, unknown>>;
  readonly values: Readonly<Record<string, unknown>>;
}

export interface EditAttempt {
  readonly operation: EditorOperation;
  readonly featureId: string;
  readonly edits: FeatureEdits<Record<string, unknown>>;
  readonly idempotencyKey: string;
  /** ISO time from which the server may know the key. */
  readonly firstSentAt: string;
  /** It was sent and got no answer. */
  readonly mayBeApplied?: boolean;
  /** Starting and edited values used to detect server-side field conflicts before an update. */
  readonly conflictCheck?: EditConflictCheck;
  /** Apply the edit to the local context once it is saved or queued. */
  readonly commit: (result?: EditResult) => { readonly feature: QueryFeature; readonly featureId: string };
}

export interface SubmittedEdit {
  readonly outcome: Exclude<EditorOutcome, "unchanged">;
  readonly result?: EditResult;
  readonly batch?: QueuedEditBatch<Record<string, unknown>>;
  readonly conflicts?: readonly EditorFieldConflict[];
  readonly error?: string;
  readonly needsReconciliation?: boolean;
}

/** Return fields where both the local edit and the server changed the value differently from `base`. */
export function detectFieldConflicts(
  base: Readonly<Record<string, unknown>>,
  local: Readonly<Record<string, unknown>>,
  server: Readonly<Record<string, unknown>>,
): readonly EditorFieldConflict[] {
  const conflicts: EditorFieldConflict[] = [];
  for (const field of new Set([...Object.keys(base), ...Object.keys(local)])) {
    if (Object.is(base[field], local[field])) continue;
    if (Object.is(server[field], base[field]) || Object.is(server[field], local[field])) continue;
    conflicts.push({ field, base: base[field], local: local[field], server: server[field] });
  }
  return conflicts;
}

export const identifyAttempt = (): Pick<EditAttempt, "idempotencyKey" | "firstSentAt"> => ({
  idempotencyKey: createIdempotencyKey(),
  firstSentAt: new Date().toISOString(),
});

const TEMPORARY_ID = /^offline-\d+-\d+$/;
let lastTemporaryId = 0;
export const createTemporaryId = (): string => `offline-${Date.now()}-${++lastTemporaryId}`;

export const notSubmitted = (error: string, operation?: EditorOperation): EditorSaveResult => ({
  ok: false,
  outcome: "failed",
  queued: false,
  operation,
  error,
});

interface Destination {
  readonly source: EditorSourceLike;
  readonly queue: EditorOfflineQueueLike | null;
  /** An earlier send of the same attempt got no answer. */
  readonly isRetry: boolean;
  /** Sending the attempt again could add a second record. */
  readonly needsReconciliation?: boolean;
}

const INDETERMINATE_EDIT = "honua.edit.indeterminate";
const REDIRECT_FOLLOWED = "honua.http.redirect_followed";
const OFFLINE_ERROR_RE = /offline|network|failed to fetch|econnrefused/i;
const RESULT_ROWS = { create: "adds", update: "updates", delete: "deletes" } as const;
const isOffline = () => typeof navigator !== "undefined" && navigator.onLine === false;
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

function isConnectionError(error: unknown): boolean {
  if (isHonuaError(error)) return error.retryable || error.code === REDIRECT_FOLLOWED;
  return isOffline() || OFFLINE_ERROR_RE.test(messageOf(error));
}

const REFUSED_KINDS = new Set(["validation", "auth", "conflict", "not_found", "capability"]);

function wasRefused(error: unknown): boolean {
  if (!isHonuaError(error) || error.code === INDETERMINATE_EDIT) return false;
  if (isConnectionError(error) || error.kind === "aborted") return false;
  return error.status !== undefined ? error.status < 500 : REFUSED_KINDS.has(error.kind);
}

function enqueue(attempt: EditAttempt, { source, queue }: Destination): Pick<SubmittedEdit, "batch" | "error"> {
  const { edits, idempotencyKey, mayBeApplied, firstSentAt } = attempt;
  try {
    return { batch: queue?.enqueue(source.id, edits, { idempotencyKey, mayBeApplied, firstSentAt }) };
  } catch (error) {
    return { error: messageOf(error) };
  }
}

/** Queue an edit the server has certainly not applied. */
function queueUnsent(attempt: EditAttempt, destination: Destination, reason: string): SubmittedEdit {
  const { batch, error = reason } = enqueue(attempt, destination);
  return batch ? { outcome: "queued", batch } : { outcome: "failed", error };
}

/** Queue an edit that was sent and may be applied. */
const queueUnanswered = (attempt: EditAttempt, destination: Destination) =>
  enqueue({ ...attempt, mayBeApplied: true }, destination);

function classifyError(attempt: EditAttempt, destination: Destination, error: unknown): SubmittedEdit {
  const message = messageOf(error);
  if (!destination.isRetry) {
    if (wasRefused(error)) return { outcome: "failed", error: message };
    if (isHonuaError(error) && error.kind === "rate_limit") return queueUnsent(attempt, destination, message);
  }
  if (attempt.operation === "create" && isHonuaError(error) && error.code === INDETERMINATE_EDIT) {
    return { outcome: "unknown", error: message, needsReconciliation: true };
  }
  const queued = isConnectionError(error) ? queueUnanswered(attempt, destination) : {};
  return { outcome: "unknown", error: message, ...queued };
}

/** Name the changed feature as the server does. */
function followCreate(attempt: EditAttempt, { source, queue }: Destination) {
  const { edits, waitsForCreate, hasForgottenId } = queue?.followCreates?.(source.id, attempt.edits) ?? {
    edits: attempt.edits,
    waitsForCreate: false,
    hasForgottenId: false,
  };
  const { updates = [], deletes = [] } = edits;
  const hasTemporaryId = [...updates.map(({ id }) => id), ...deletes].some((id) => TEMPORARY_ID.test(String(id)));
  if ((hasTemporaryId || hasForgottenId) && !waitsForCreate)
    throw new Error("The id that the source gave this new record is not known. Load the record again to change it.");
  return { attempt: { ...attempt, edits }, waitsForCreate };
}

async function readConflicts(attempt: EditAttempt, destination: Destination): Promise<readonly EditorFieldConflict[]> {
  const check = attempt.conflictCheck;
  if (!check || destination.isRetry || !destination.source.readCurrent || isOffline()) return [];
  const current = await destination.source.readCurrent(check.id);
  return current?.properties ? detectFieldConflicts(check.base, check.values, current.properties) : [];
}

export async function submitEdit(attempt: EditAttempt, destination: Destination): Promise<SubmittedEdit> {
  if (destination.needsReconciliation) {
    return { outcome: "unknown", error: "The edit was not sent again", needsReconciliation: true };
  }
  try {
    const conflicts = await readConflicts(attempt, destination);
    if (conflicts.length > 0) {
      const names = conflicts.map((c) => c.field).join(", ");
      return { outcome: "conflict", conflicts, error: `Server changed conflicting field(s): ${names}` };
    }
    const followed = followCreate(attempt, destination);
    if (followed.waitsForCreate) return queueUnsent(followed.attempt, destination, "The new record is not saved yet");
    return await send(followed.attempt, destination);
  } catch (error) {
    return { outcome: destination.isRetry ? "unknown" : "failed", error: messageOf(error) };
  }
}

async function send(attempt: EditAttempt, destination: Destination): Promise<SubmittedEdit> {
  const { operation, edits, idempotencyKey } = attempt;
  if (isOffline()) {
    const reason = "Offline; no offlineQueue";
    if (!destination.isRetry) return queueUnsent(attempt, destination, reason);
    return { outcome: "unknown", error: reason, ...queueUnanswered(attempt, destination) };
  }
  try {
    const result = await destination.source.applyEdits(edits, { idempotencyKey });
    if (result.committed) return { outcome: "saved", result };
    const failedRow = result[RESULT_ROWS[operation]].find((row) => !row.success);
    return { outcome: "failed", error: failedRow?.error ?? "Edit not committed", result };
  } catch (error) {
    return classifyError(attempt, destination, error);
  }
}
