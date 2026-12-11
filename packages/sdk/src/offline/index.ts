import type { EditResult, FeatureEdits, HonuaSource } from "../types.js";

export interface QueuedEditBatch<P extends Record<string, unknown> = Record<string, unknown>> {
  readonly id: string;
  readonly sourceId: string;
  readonly edits: FeatureEdits<P>;
  readonly createdAt: string;
}

export interface OfflineEditQueue {
  enqueue<P extends Record<string, unknown>>(sourceId: string, edits: FeatureEdits<P>): QueuedEditBatch<P>;
  list(sourceId?: string): readonly QueuedEditBatch[];
  replay(
    resolveSource: (sourceId: string) => HonuaSource<any> | Promise<HonuaSource<any>>,
    options?: { readonly rollbackOnFailure?: boolean; readonly signal?: AbortSignal },
  ): Promise<readonly { readonly batchId: string; readonly result: EditResult }[]>;
  clear(sourceId?: string): void;
}

export function createOfflineEditQueue(): OfflineEditQueue {
  const queue: QueuedEditBatch[] = [];
  let seq = 0;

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
      return batch;
    },

    list(sourceId) {
      return sourceId ? queue.filter((b) => b.sourceId === sourceId) : queue.slice();
    },

    async replay(resolveSource, options = {}) {
      const results: Array<{ readonly batchId: string; readonly result: EditResult }> = [];
      const rollbackOnFailure = options.rollbackOnFailure ?? true;

      while (queue.length > 0) {
        const batch = queue[0];
        const source = await resolveSource(batch.sourceId);
        const result = await source.applyEdits(batch.edits, {
          rollbackOnFailure,
          idempotencyKey: batch.id,
          signal: options.signal,
        });
        results.push({ batchId: batch.id, result });
        queue.shift();
      }
      return results;
    },

    clear(sourceId) {
      if (!sourceId) {
        queue.length = 0;
        return;
      }
      for (let i = queue.length - 1; i >= 0; i -= 1) {
        if (queue[i].sourceId === sourceId) queue.splice(i, 1);
      }
    },
  };
}
