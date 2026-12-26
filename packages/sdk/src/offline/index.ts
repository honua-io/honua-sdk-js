/**
 * A queue for edits that wait for a connection, and replicas that synchronise.
 * @packageDocumentation
 */

import type { FeatureEdits, HonuaClient } from "../types.js";
import { clearQueue, followEarlierCreates, prepareUnqueued, releaseReusedIds, removeBatch } from "./assigned-ids.js";
import { type OfflineDataOptions, ownedStorageKey } from "./owner.js";
import {
  type QueuedEditBatch,
  type UnreadableQueueEntry,
  createBatchRecords,
  createIdempotencyKey,
} from "./queue-records.js";
import { type Replay, createReplay } from "./replay.js";

export type OfflineQueueOptions = OfflineDataOptions;
export type { OfflineDataOptions } from "./owner.js";
export type {
  EditItemResult,
  EditOptions,
  EditResult,
  FailureKind,
  FeatureEdits,
  FeatureUpdate,
  HonuaClient,
  HonuaFailureReceipt,
  HonuaFieldFailure,
  HonuaSource,
  SourceProtocol,
} from "../types.js";

export interface EnqueueOptions {
  /** Key of an attempt that was already sent, so its replay is recognised as the same edit. */
  readonly idempotencyKey?: string;
  /** That attempt got no answer, so the server may have applied it. */
  readonly mayBeApplied?: boolean;
  /** ISO time of that attempt. Defaults to now. After 23 hours the batch is not sent any more. */
  readonly firstSentAt?: string;
}

export interface OfflineEditQueue {
  /** Throws `HonuaOfflineStorageError` when the batch could not be saved. */
  enqueue<P extends Record<string, unknown>>(
    sourceId: string,
    edits: FeatureEdits<P>,
    options?: EnqueueOptions,
  ): QueuedEditBatch<P>;
  /**
   * Prepare edits that are sent without the queue. They get the IDs that the server gave to features created through
   * the queue. While `waitsForCreate` is true, such a feature is not created yet: enqueue the edits instead. When
   * `hasForgottenId` is true, they change a feature by a temporary ID that `clear` or `remove` forgot: load the feature again. An
   * ID is not forgotten when the server may have created the feature with it.
   */
  followCreates<P extends Record<string, unknown>>(
    sourceId: string,
    edits: FeatureEdits<P>,
  ): { readonly edits: FeatureEdits<P>; readonly waitsForCreate: boolean; readonly hasForgottenId: boolean };
  list(sourceId?: string): readonly QueuedEditBatch[];
  pending(sourceId?: string): readonly QueuedEditBatch[];
  /** Stored data that could not be read as an edit batch. */
  unreadable(): readonly UnreadableQueueEntry[];
  size(sourceId?: string): number;
  /** Remove one batch, and forget the features it would have created, or remove one unreadable entry. */
  remove(id: string): boolean;
  /**
   * Send every batch that does not depend on an unfinished one. A batch that fails stays queued, and the first
   * failure is thrown after the independent batches were sent.
   */
  replay: Replay;
  flush: Replay;
  /** Remove all batches and forget the IDs of created features. Unreadable entries stay. */
  clear(sourceId?: string): void;
}

/**
 * Offline edit queue that keeps every batch in `localStorage` until the server confirms it. It sends edits only to
 * sources that `client` opened. Create a client and a queue again when another user signs in.
 */
export function createOfflineQueue(client: HonuaClient, options: OfflineQueueOptions): OfflineEditQueue {
  const storageKey = ownedStorageKey(client, options?.user, options?.storageKey ?? "honua:offline-queue");
  const records = createBatchRecords(storageKey, options.storage);
  const list = (sourceId?: string) => records.list(sourceId).map(({ batch }) => batch);
  const replay = createReplay({ client, records, storageKey });
  return {
    enqueue<P extends Record<string, unknown>>(
      sourceId: string,
      edits: FeatureEdits<P>,
      { idempotencyKey = createIdempotencyKey(), mayBeApplied, firstSentAt }: EnqueueOptions = {},
    ) {
      const createdAt = new Date().toISOString();
      const attempt = mayBeApplied && { mayBeApplied, firstSentAt: firstSentAt ?? createdAt };
      const batch = { id: idempotencyKey, sourceId, edits, createdAt, ...attempt };
      const followed = followEarlierCreates(batch as QueuedEditBatch, records);
      releaseReusedIds(followed, records);
      return records.append(followed) as QueuedEditBatch<P>;
    },
    followCreates<P extends Record<string, unknown>>(sourceId: string, edits: FeatureEdits<P>) {
      const batch = { id: "", sourceId, edits, createdAt: "" } as QueuedEditBatch;
      const { edits: followed, ...state } = prepareUnqueued(batch, records);
      return { edits: followed as FeatureEdits<P>, ...state };
    },
    list,
    pending: list,
    unreadable: records.unreadable,
    size: (sourceId) => list(sourceId).length,
    remove(id) {
      const record = records.list().find(({ batch }) => batch.id === id);
      const isUnreadable = !record && records.unreadable().some((entry) => entry.id === id);
      if (record) removeBatch(record, records);
      else if (isUnreadable) records.remove(id);
      return Boolean(record) || isUnreadable;
    },
    replay,
    flush: replay,
    clear: (sourceId) => clearQueue(records, sourceId),
  };
}

export { createIdempotencyKey } from "./queue-records.js";
export type { QueuedEditBatch, UnreadableQueueEntry } from "./queue-records.js";
export type { OfflineSourceResolver, Replay, ReplayOptions, ReplayedBatch } from "./replay.js";
export { HonuaOfflineStorageError } from "./storage.js";
export type { OfflineStorageLike } from "./storage.js";
export { resolveReplicaConflict, reviewReplicaConflicts } from "./replica-conflicts.js";
export type { ReplicaConflict, ReplicaConflictResolution, ResolvedReplicaConflict } from "./replica-conflicts.js";
export { createReplica, createReplicaStore, syncReplica, unregisterReplica } from "./replica.js";
export type {
  CreateReplicaOptions,
  CreateReplicaResult,
  PendingReplicaUpload,
  ReplicaAddResult,
  ReplicaCheckpoint,
  ReplicaLayerAddResults,
  ReplicaLayerChanges,
  ReplicaLayerEdits,
  ReplicaLayerGeneration,
  ReplicaLayerSnapshot,
  ReplicaPosition,
  ReplicaStore,
  ReplicaStoreOptions,
  ReplicaSyncDirection,
  ReplicaSyncModel,
  SyncReplicaOptions,
  SyncReplicaResult,
  UnregisterReplicaOptions,
} from "./replica.js";
