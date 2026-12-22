import { INDETERMINATE_EDIT, indeterminateEdit, verifyReceipt } from "../edit-receipts.js";
import { HonuaValidationError } from "../errors.js";
import type { EditResult, FeatureEdits, HonuaSource } from "../types.js";

export interface QueuedEditBatch<P extends Record<string, unknown> = Record<string, unknown>> {
  readonly id: string;
  readonly sourceId: string;
  readonly edits: FeatureEdits<P>;
  readonly createdAt: string;
  /** Check the server state and remove this batch manually before replaying any outstanding rows. */
  readonly needsReconciliation?: boolean;
}

export interface OfflineStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface OfflineQueueOptions {
  readonly storageKey?: string;
  readonly storage?: OfflineStorageLike | null;
}

export type OfflineSourceResolver =
  | HonuaSource<any>
  | ((sourceId: string) => HonuaSource<any> | Promise<HonuaSource<any>>);

export interface OfflineEditQueue {
  enqueue<P extends Record<string, unknown>>(sourceId: string, edits: FeatureEdits<P>): QueuedEditBatch<P>;
  list(sourceId?: string): readonly QueuedEditBatch[];
  pending(sourceId?: string): readonly QueuedEditBatch[];
  size(sourceId?: string): number;
  remove(batchId: string): boolean;
  replay(
    resolveSource: OfflineSourceResolver,
    options?: { readonly rollbackOnFailure?: boolean; readonly signal?: AbortSignal },
  ): Promise<readonly { readonly batchId: string; readonly result: EditResult }[]>;
  flush(
    resolveSource: OfflineSourceResolver,
    options?: { readonly rollbackOnFailure?: boolean; readonly signal?: AbortSignal },
  ): Promise<readonly { readonly batchId: string; readonly result: EditResult }[]>;
  clear(sourceId?: string): void;
}

export type OfflineQueue = OfflineEditQueue;

function resolveBrowserStorage(explicit?: OfflineStorageLike | null): OfflineStorageLike | null {
  if (explicit === null) return null;
  if (explicit) return explicit;
  try {
    if (typeof globalThis !== "undefined" && "localStorage" in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // Restricted storage environment (private mode, sandboxed iframe, etc.)
  }
  return null;
}

function newBatchId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `batch-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function rejectedRows(batch: QueuedEditBatch, result: EditResult): QueuedEditBatch | undefined {
  const { adds, updates, deletes } = batch.edits;
  const rows = [...result.adds, ...result.updates, ...result.deletes];
  if (rows.every((row) => row.success)) return;
  if (rows.every((row) => !row.success)) return batch;
  return {
    ...batch,
    id: newBatchId(),
    edits: {
      adds: adds?.filter((_, i) => !result.adds[i].success),
      updates: updates?.filter((_, i) => !result.updates[i].success),
      deletes: deletes?.filter((_, i) => !result.deletes[i].success),
    },
  };
}

function restoreQueue(storage: OfflineStorageLike | null, storageKey: string | null): QueuedEditBatch[] {
  const queue: QueuedEditBatch[] = [];

  if (storage && storageKey) {
    try {
      const raw = storage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (item && typeof item === "object" && "id" in item && "sourceId" in item && "edits" in item) {
              queue.push(item as QueuedEditBatch);
            }
          }
        }
      }
    } catch {
      // Ignore corrupt/unreadable storage and fall back cleanly to in-memory queue
    }
  }

  return queue;
}

async function applyBatch(
  source: HonuaSource<any>,
  batch: QueuedEditBatch,
  options: NonNullable<Parameters<OfflineEditQueue["replay"]>[1]>,
): Promise<EditResult> {
  return verifyReceipt(
    batch.edits,
    await source.applyEdits(structuredClone(batch.edits), {
      rollbackOnFailure: options.rollbackOnFailure ?? true,
      idempotencyKey: batch.id,
      signal: options.signal,
    }),
  );
}

function makeDrain(queue: QueuedEditBatch[], persist: () => void): OfflineEditQueue["replay"] {
  return async (resolveSource, options = {}) => {
    const results: Array<{ readonly batchId: string; readonly result: EditResult }> = [];

    while (queue.length > 0) {
      const batch = queue[0];
      if (typeof resolveSource !== "function" && resolveSource.id !== batch.sourceId) break;
      if (batch.needsReconciliation) indeterminateEdit();
      const source = typeof resolveSource === "function" ? await resolveSource(batch.sourceId) : resolveSource;
      if (queue[0] !== batch) break;
      if (source.id !== batch.sourceId) {
        throw new HonuaValidationError("Offline source ID mismatch. Reconcile legacy queue entries before replay.");
      }
      let result: EditResult;
      try {
        result = await applyBatch(source, batch, options);
      } catch (error) {
        if (queue[0] === batch && error instanceof HonuaValidationError && error.code === INDETERMINATE_EDIT) {
          queue[0] = { ...batch, needsReconciliation: true };
          persist();
        }
        throw error;
      }
      results.push({ batchId: batch.id, result });
      if (queue[0] !== batch || !result.committed) break;
      const remaining = rejectedRows(batch, result);
      if (remaining) queue[0] = remaining;
      else queue.shift();
      persist();
      if (remaining) break;
    }
    return results;
  };
}

function makeReplay(queue: QueuedEditBatch[], persist: () => void): OfflineEditQueue["replay"] {
  let active: ReturnType<OfflineEditQueue["replay"]> | undefined;
  const drain = makeDrain(queue, persist);
  // Share the in-flight drain, even if the resolver synchronously calls flush().
  return (resolveSource, options) => {
    active ??= Promise.resolve()
      .then(() => drain(resolveSource, options))
      .finally(() => {
        active = undefined;
      });
    return active;
  };
}

function buildQueue(storage: OfflineStorageLike | null, storageKey: string | null): OfflineEditQueue {
  const queue = restoreQueue(storage, storageKey);
  const persist = (): void => {
    if (!storage || !storageKey) return;
    try {
      if (queue.length === 0) storage.removeItem(storageKey);
      else storage.setItem(storageKey, JSON.stringify(queue));
    } catch {
      // Ignore storage quota/security errors; in-memory queue remains authoritative
    }
  };

  const select = (sourceId?: string) => (sourceId ? queue.filter((b) => b.sourceId === sourceId) : queue);
  const list = (sourceId?: string) => structuredClone(select(sourceId));

  const replay = makeReplay(queue, persist);
  return {
    enqueue(sourceId, edits) {
      const batch = { id: newBatchId(), sourceId, edits: structuredClone(edits), createdAt: new Date().toISOString() };
      queue.push(batch);
      persist();
      return structuredClone(batch);
    },

    list,
    pending: list,
    size(sourceId) {
      return select(sourceId).length;
    },

    replay,
    flush: replay,

    ...removalActions(queue, persist),
  };
}

function removalActions(queue: QueuedEditBatch[], persist: () => void): Pick<OfflineEditQueue, "remove" | "clear"> {
  return {
    remove(batchId) {
      const idx = queue.findIndex((b) => b.id === batchId);
      if (idx < 0) return false;
      queue.splice(idx, 1);
      persist();
      return true;
    },

    clear(sourceId) {
      if (!sourceId) {
        queue.length = 0;
        persist();
        return;
      }
      for (let i = queue.length - 1; i >= 0; i -= 1) {
        if (queue[i].sourceId === sourceId) queue.splice(i, 1);
      }
      persist();
    },
  };
}

/**
 * Browser-safe persistent offline edit queue backed by `localStorage` with automatic
 * in-memory fallback when storage is unavailable or restricted.
 */
export function createOfflineQueue(options: OfflineQueueOptions = {}): OfflineQueue {
  const storageKey = options.storageKey ?? "honua:offline-queue";
  const storage = resolveBrowserStorage(options.storage);
  return buildQueue(storage, storage ? storageKey : null);
}

/**
 * Creates an offline edit queue. Defaults to in-memory storage unless `storageKey` or `storage` is provided.
 */
export function createOfflineEditQueue(options?: OfflineQueueOptions): OfflineEditQueue {
  if (!options?.storageKey && !options?.storage) {
    return buildQueue(null, null);
  }
  const storage = resolveBrowserStorage(options.storage);
  return buildQueue(storage, storage ? (options.storageKey ?? "honua:offline-queue") : null);
}

export { createReplica, createReplicaStore, syncReplica, unregisterReplica } from "./replica.js";
export type {
  CreateReplicaOptions,
  CreateReplicaResult,
  ReplicaCheckpoint,
  ReplicaClientInput,
  ReplicaClientLike,
  ReplicaLayerEdits,
  ReplicaLayerGeneration,
  ReplicaLayerSnapshot,
  ReplicaStorageLike,
  ReplicaStore,
  ReplicaStoreOptions,
  ReplicaSyncDirection,
  ReplicaSyncModel,
  SyncReplicaOptions,
  SyncReplicaResult,
  UnregisterReplicaOptions,
} from "./replica.js";
