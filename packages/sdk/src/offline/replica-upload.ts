import { HonuaHttpError, HonuaValidationError, isHonuaError } from "../errors.js";
import { createIdempotencyKey, mayBeForgotten } from "./queue-records.js";
import type {
  PendingReplicaUpload,
  ReplicaCheckpoint,
  ReplicaLayerEdits,
  ReplicaStore,
  ReplicaSyncDirection,
} from "./replica-store.js";

export interface ReplicaUploadOptions {
  readonly direction?: ReplicaSyncDirection;
  /** Edits to upload. Leave out to send the stored edits of an unconfirmed upload again. */
  readonly edits?: readonly ReplicaLayerEdits[];
  /**
   * Identifies the upload. Generated and stored with the edits when the store holds a checkpoint. Without a store or a
   * key, the server recognises the same edits, sent again, by their content.
   */
  readonly idempotencyKey?: string;
  readonly rollbackOnFailure?: boolean;
  readonly store?: ReplicaStore;
}

type ReplicaReply = Record<string, unknown>;
type ReplicaUpload = Omit<PendingReplicaUpload, "idempotencyKey"> & { readonly idempotencyKey?: string };

const contentOf = ({ direction, edits, rollbackOnFailure }: ReplicaUpload): string =>
  JSON.stringify([direction, edits, rollbackOnFailure ?? true]);

function requestedUpload(options: ReplicaUploadOptions): ReplicaUpload | undefined {
  const { edits, direction = "bidirectional", rollbackOnFailure, idempotencyKey } = options;
  if (direction === "download" || !edits?.length) return undefined;
  return { idempotencyKey, direction, edits, ...(rollbackOnFailure !== undefined ? { rollbackOnFailure } : {}) };
}

/** The upload under the key and from the time of its first attempt, unless the server may have forgotten that key. */
function repeatedUpload({ refused, ...stored }: PendingReplicaUpload): ReplicaUpload {
  if (refused && !stored.firstSentAt) return stored;
  if (!mayBeForgotten(stored.firstSentAt)) return stored;
  throw new HonuaValidationError(
    "An earlier upload has an unknown outcome: it had no confirmation for so long that the server may not recognise it. It was not sent again. Look for its rows on the server, save the checkpoint without its pendingUpload, and upload what is missing.",
    { code: "honua.replica.upload_outcome_unknown" },
  );
}

/** An unconfirmed upload goes first and keeps its key, because the server may have applied it already. */
function chooseUpload(options: ReplicaUploadOptions, stored?: PendingReplicaUpload): ReplicaUpload | undefined {
  const requested = requestedUpload(options);
  if (!stored || options.direction === "download") return requested;
  if (!requested || contentOf(stored) === contentOf(requested)) return repeatedUpload(stored);
  if (stored.refused) return requested;
  throw new HonuaValidationError(
    "An earlier upload has no confirmed outcome. Call syncReplica without edits to finish it before sending others.",
    { code: "honua.replica.upload_unconfirmed" },
  );
}

class UnsuccessfulSyncError extends HonuaValidationError {
  readonly isRefusal: boolean;
  constructor(body: ReplicaReply) {
    super("synchronizeReplica did not report success=true");
    this.isRefusal = body.success === false;
  }
}

function isRefusal(error: unknown): boolean {
  if (error instanceof UnsuccessfulSyncError) return error.isRefusal;
  if (!(error instanceof HonuaHttpError)) return false;
  return error.kind === "validation" || (error.body as ReplicaReply | undefined)?.success === false;
}

/** The server turned the request away before it read the edits. */
const wasTurnedAway = (error: unknown): boolean =>
  isHonuaError(error) && (error.kind === "auth" || error.kind === "rate_limit");

/** Two uploads of one replica at once would each send the edits under a key of their own. */
export function withUploadLock<T>(replicaId: string, run: () => Promise<T>): Promise<T> {
  const locks = globalThis.navigator?.locks;
  if (!locks) return run();
  return locks.request(`honua:replica-upload/${replicaId}`, { ifAvailable: true }, (lock) => {
    if (lock) return run();
    throw new HonuaValidationError("Another upload of this replica is running. Try again when it has finished.", {
      code: "honua.replica.upload_running",
    });
  }) as Promise<T>;
}

/** An upload that a checkpoint can keep, with a key and the time of its first attempt. */
const storable = (upload: ReplicaUpload): PendingReplicaUpload => ({
  ...upload,
  idempotencyKey: upload.idempotencyKey ?? createIdempotencyKey(),
  firstSentAt: upload.firstSentAt ?? new Date().toISOString(),
});

/** Store the edits with their key before they are sent and drop them once the server confirms them. */
export function resolveUpload(options: ReplicaUploadOptions, existing?: ReplicaCheckpoint | null) {
  const { store, rollbackOnFailure, edits } = options;
  const chosen = chooseUpload(options, existing?.pendingUpload);
  if (chosen && store && !existing && !options.idempotencyKey) {
    throw new HonuaValidationError(
      "The store has no checkpoint for this replica to keep the upload with. Pass an idempotencyKey and reuse it on a retry.",
    );
  }
  const pending = chosen && existing ? storable(chosen) : undefined;
  const upload = pending ?? chosen;
  const keep = (kept?: PendingReplicaUpload) => {
    if (existing && pending) store?.save({ ...existing, pendingUpload: kept });
  };
  const content = upload ?? { edits, rollbackOnFailure };
  const headers: Record<string, string> = upload?.idempotencyKey ? { "Idempotency-Key": upload.idempotencyKey } : {};
  return {
    upload,
    headers,
    payload: {
      ...(content.edits !== undefined ? { edits: JSON.stringify(content.edits), returnIdsForAdds: true } : {}),
      ...(content.rollbackOnFailure !== undefined ? { rollbackOnFailure: content.rollbackOnFailure } : {}),
    },
    async confirm<T>(send: () => Promise<ReplicaReply>, read: (body: ReplicaReply) => T): Promise<T> {
      keep(pending);
      try {
        const body = await send();
        if (body.success !== true) throw new UnsuccessfulSyncError(body);
        const reply = read(body);
        keep(undefined);
        return reply;
      } catch (error) {
        if (!pending) throw error;
        const isFirstAttempt = !chosen?.firstSentAt;
        if (isFirstAttempt && wasTurnedAway(error)) keep({ ...pending, refused: true, firstSentAt: undefined });
        else if (isRefusal(error)) keep({ ...pending, refused: true });
        throw error;
      }
    },
  };
}
