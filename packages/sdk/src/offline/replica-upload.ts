import { HonuaHttpError, HonuaValidationError } from "../errors.js";
import { createIdempotencyKey } from "./queue-records.js";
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
  /** Identifies the upload. Generated and stored with the edits when the store holds a checkpoint. */
  readonly idempotencyKey?: string;
  readonly rollbackOnFailure?: boolean;
  readonly store?: ReplicaStore;
}

type ReplicaReply = Record<string, unknown>;

const contentOf = ({ direction, edits, rollbackOnFailure }: PendingReplicaUpload): string =>
  JSON.stringify([direction, edits, rollbackOnFailure ?? true]);

function requestedUpload(options: ReplicaUploadOptions, idempotencyKey: string): PendingReplicaUpload | undefined {
  const { edits, direction = "bidirectional", rollbackOnFailure } = options;
  if (direction === "download" || !edits?.length) return undefined;
  return { idempotencyKey, direction, edits, ...(rollbackOnFailure !== undefined ? { rollbackOnFailure } : {}) };
}

/** An unconfirmed upload goes first and keeps its key, because the server may have applied it already. */
function chooseUpload(options: ReplicaUploadOptions, stored?: PendingReplicaUpload): PendingReplicaUpload | undefined {
  if (options.direction === "download") return undefined;
  const requested = requestedUpload(options, options.idempotencyKey ?? createIdempotencyKey());
  if (!stored) return requested;
  if (!requested) return { ...stored, refused: undefined };
  if (contentOf(stored) === contentOf(requested)) return { ...requested, idempotencyKey: stored.idempotencyKey };
  if (!stored.refused) {
    throw new HonuaValidationError(
      "An earlier upload has no confirmed outcome. Call syncReplica without edits to finish it before sending others.",
      { code: "honua.replica.upload_unconfirmed" },
    );
  }
  return requested;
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

/** Store the edits with their key before they are sent and drop them once the server confirms them. */
export function resolveUpload(options: ReplicaUploadOptions, existing?: ReplicaCheckpoint | null) {
  const { store, rollbackOnFailure, edits } = options;
  const pending = chooseUpload(options, existing?.pendingUpload);
  if (pending && store && !existing && !options.idempotencyKey) {
    throw new HonuaValidationError(
      "The store has no checkpoint for this replica to keep the upload with. Pass an idempotencyKey and reuse it on a retry.",
    );
  }
  const keep = (upload?: PendingReplicaUpload) => {
    if (existing && pending) store?.save({ ...existing, pendingUpload: upload });
  };
  const content = pending ?? { edits, rollbackOnFailure };
  const headers: Record<string, string> = pending ? { "Idempotency-Key": pending.idempotencyKey } : {};
  return {
    pending,
    headers,
    payload: {
      ...(content.edits !== undefined ? { edits: JSON.stringify(content.edits) } : {}),
      ...(content.rollbackOnFailure !== undefined ? { rollbackOnFailure: content.rollbackOnFailure } : {}),
    },
    async confirm(send: () => Promise<ReplicaReply>): Promise<ReplicaReply> {
      keep(pending);
      try {
        const body = await send();
        if (body.success !== true) throw new UnsuccessfulSyncError(body);
        keep(undefined);
        return body;
      } catch (error) {
        if (pending && isRefusal(error)) keep({ ...pending, refused: true });
        throw error;
      }
    },
  };
}
