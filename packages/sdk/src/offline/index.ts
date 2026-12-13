import type { EditResult, FeatureEdits, HonuaSource } from "../types.js";

export interface QueuedEditBatch<P extends Record<string, unknown> = Record<string, unknown>> {
  readonly id: string;
  readonly sourceId: string;
  readonly edits: FeatureEdits<P>;
  readonly createdAt: string;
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

function buildQueue(storage: OfflineStorageLike | null, storageKey: string | null): OfflineEditQueue {
  const queue: QueuedEditBatch[] = [];
  let seq = 0;

  if (storage && storageKey) {
    try {
      const raw = storage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (item && typeof item === "object" && "id" in item && "sourceId" in item && "edits" in item) {
              queue.push(item as QueuedEditBatch);
              const m = String((item as QueuedEditBatch).id).match(/^batch-(\d+)$/);
              if (m) seq = Math.max(seq, Number(m[1]));
            }
          }
        }
      }
    } catch {
      // Ignore corrupt/unreadable storage and fall back cleanly to in-memory queue
    }
  }

  const persist = (): void => {
    if (!storage || !storageKey) return;
    try {
      if (queue.length === 0) storage.removeItem(storageKey);
      else storage.setItem(storageKey, JSON.stringify(queue));
    } catch {
      // Ignore storage quota/security errors; in-memory queue remains authoritative
    }
  };

  const list = (sourceId?: string): readonly QueuedEditBatch[] =>
    sourceId ? queue.filter((b) => b.sourceId === sourceId) : queue.slice();

  const replay: OfflineEditQueue["replay"] = async (resolveSource, options = {}) => {
    const results: Array<{ readonly batchId: string; readonly result: EditResult }> = [];
    const rollbackOnFailure = options.rollbackOnFailure ?? true;

    while (queue.length > 0) {
      const batch = queue[0];
      const source = typeof resolveSource === "function" ? await resolveSource(batch.sourceId) : resolveSource;
      const result = await source.applyEdits(batch.edits, {
        rollbackOnFailure,
        idempotencyKey: batch.id,
        signal: options.signal,
      });
      results.push({ batchId: batch.id, result });
      if (!result.committed) {
        break;
      }
      queue.shift();
      persist();
    }
    return results;
  };

  return {
    enqueue(sourceId, edits) {
      seq += 1;
      const batch: QueuedEditBatch<any> = {
        id: `batch-${seq}`,
        sourceId,
        edits,
        createdAt: new Date().toISOString(),
      };
      queue.push(batch);
      persist();
      return batch;
    },

    list,
    pending: list,
    size(sourceId) {
      return list(sourceId).length;
    },

    remove(batchId) {
      const idx = queue.findIndex((b) => b.id === batchId);
      if (idx < 0) return false;
      queue.splice(idx, 1);
      persist();
      return true;
    },

    replay,
    flush: replay,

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
  ReplicaCheckpoint,
  ReplicaClientInput,
  ReplicaClientLike,
  ReplicaLayerEdits,
  ReplicaStorageLike,
  ReplicaStore,
  ReplicaStoreOptions,
  ReplicaSyncDirection,
  ReplicaSyncModel,
  SyncReplicaOptions,
  SyncReplicaResult,
  UnregisterReplicaOptions,
} from "./replica.js";
