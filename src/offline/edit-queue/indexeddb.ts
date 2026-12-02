import { BaseOfflineEditQueue, type QueueTransitionRequest } from "./base.js";
import {
  hasActiveMetadataDependent,
  openDatabase,
  partitionStateRange,
  recoverQueueDatabase,
  request,
  runTransaction,
  scanPartitionIds,
  scanReadyMetadata,
  scanTerminalMetadata,
} from "./indexeddb-scans.js";
import { RecoveryTracker } from "./recovery.js";
import {
  cancelRecord,
  claimRecord,
  enqueuePreparedRecord,
  normalizeOptions,
  prepareEdit,
  resolveConflictRecord,
  transitionRecord,
} from "./transitions.js";
import {
  type CancelOfflineEditInput,
  type ClaimOfflineEditsOptions,
  type EnqueueOfflineEditInput,
  HonuaOfflineEditQueueError,
  type IndexedDbOfflineEditQueueOptions,
  type ListOfflineEditsOptions,
  type NormalizedQueueOptions,
  type OfflineEditEnqueueResult,
  type OfflineEditQueuePartition,
  type OfflineEditQueueRecoveryV1,
  type OfflineEditQueueStateCounts,
  type OfflineQueuedEdit,
  PARTITION_STATE_ORDER_INDEX,
  type PruneTerminalOfflineEditsOptions,
  QUEUE_STATES,
  type QueueStores,
  type ResolveOfflineEditConflictInput,
  emptyStateCounts,
} from "./types.js";
import {
  captureClaimOptions,
  captureListOptions,
  capturePartition,
  capturePruneOptions,
  copy,
  deepFreeze,
  fail,
  matchesPartition,
  metadataFor,
  rejectPrunedIdentity,
  requiredId,
  timestamp,
  tombstoneFor,
} from "./validation.js";

/** Persistent browser implementation with atomic IndexedDB claims and transitions. */
export class IndexedDbOfflineEditQueue extends BaseOfflineEditQueue {
  readonly #database: Promise<IDBDatabase>;
  readonly #options: NormalizedQueueOptions;
  readonly #onRecovery?: (report: OfflineEditQueueRecoveryV1) => void;

  public constructor(options: IndexedDbOfflineEditQueueOptions = {}) {
    super();
    const factory = options.indexedDB ?? globalThis.indexedDB;
    if (!factory) throw new Error("IndexedDB is not available in this runtime.");
    const name = options.name ?? "honua-offline-edit-queue";
    if (name.trim().length === 0) throw new Error("IndexedDB database name must be non-empty.");
    this.#options = normalizeOptions(options);
    if (options.onRecovery) this.#onRecovery = options.onRecovery;
    const limits = options.recovery ?? {};
    const onRecovery = options.onRecovery;
    // Recovery runs once, before any caller can read, so an unreadable record
    // is gone before it can be leased and replayed as though it were a write.
    const opened = openDatabase(factory, name).then(async (database) => {
      await recoverQueueDatabase(database, limits, onRecovery);
      return database;
    });
    // A queue that refuses to open reports through every method that awaits it;
    // swallowing the copy keeps that from also being an unhandled rejection.
    opened.catch(() => undefined);
    this.#database = opened;
  }

  public async enqueue(input: EnqueueOfflineEditInput): Promise<OfflineEditEnqueueResult> {
    const prepared = await prepareEdit(input, this.#options);
    return this.#run("readwrite", async ({ edits, metadata, tombstones }, tracker) => {
      const existing = tracker.readEdit(await request<unknown>(edits.get(prepared.id)), prepared.id);
      const tombstone = tracker.readTombstone(await request<unknown>(tombstones.get(prepared.id)));
      rejectPrunedIdentity(tombstone, prepared);
      const dependencies = await Promise.all(
        prepared.dependencyIds.map(async (id) => {
          const live = tracker.readMetadata(await request<unknown>(metadata.get(id)));
          return live ?? tracker.readTombstone(await request<unknown>(tombstones.get(id)));
        }),
      );
      const queueSize = await request<number>(metadata.count());
      const result = enqueuePreparedRecord({
        existing,
        dependencies,
        queueSize,
        prepared,
        now: timestamp(this.#options.now),
        options: this.#options,
      });
      if (result.record) {
        edits.put(result.record);
        metadata.put(metadataFor(result.record));
      }
      return copy(result.result);
    });
  }

  public async get(editId: string, partition: OfflineEditQueuePartition): Promise<OfflineQueuedEdit | undefined> {
    const id = requiredId(editId, "editId");
    const normalized = capturePartition(partition, "partition");
    return this.#run("readonly", async ({ edits }, tracker) => {
      const record = tracker.readEdit(await request<unknown>(edits.get(id)), id);
      return record && matchesPartition(record, normalized) ? copy(record) : undefined;
    });
  }

  public async list(options: ListOfflineEditsOptions): Promise<readonly OfflineQueuedEdit[]> {
    const { partition, limit } = captureListOptions(options);
    return this.#run("readonly", async ({ edits, metadata }, tracker) => {
      const ids = await scanPartitionIds(metadata, { partition, limit }, tracker);
      const records = await Promise.all(
        ids.map(async (id) => tracker.readEdit(await request<unknown>(edits.get(id)), id)),
      );
      return copy(records.filter((record): record is OfflineQueuedEdit => record !== undefined));
    });
  }

  public async countByState(partition: OfflineEditQueuePartition): Promise<OfflineEditQueueStateCounts> {
    const normalized = capturePartition(partition, "partition");
    return this.#run("readonly", async ({ metadata }) => {
      const index = metadata.index(PARTITION_STATE_ORDER_INDEX);
      // Counts read index keys only; the startup pass has already reconciled the
      // index against the edits it projects.
      const counts = emptyStateCounts();
      for (const state of QUEUE_STATES) {
        counts[state] = await request<number>(index.count(partitionStateRange(normalized, state)));
      }
      return Object.freeze(counts);
    });
  }

  public async claimReady(options: ClaimOfflineEditsOptions): Promise<readonly OfflineQueuedEdit[]> {
    const normalized = captureClaimOptions(options, this.#options);
    return this.#run("readwrite", async ({ edits, metadata, tombstones }, tracker) => {
      const candidates = await scanReadyMetadata(
        { metadataStore: metadata, tombstoneStore: tombstones },
        normalized,
        tracker,
      );
      const claimed: OfflineQueuedEdit[] = [];
      for (const candidate of candidates) {
        const record = tracker.readEdit(await request<unknown>(edits.get(candidate.id)), candidate.id);
        if (!record) {
          // An index row whose edit is gone or unreadable is retired here rather
          // than thrown, so one damaged record cannot stall every other claim.
          edits.delete(candidate.id);
          metadata.delete(candidate.id);
          continue;
        }
        const updated = claimRecord(record, normalized, this.#options);
        edits.put(updated);
        metadata.put(metadataFor(updated));
        claimed.push(updated);
      }
      return copy(claimed);
    });
  }

  public async cancel(
    editId: string,
    partition: OfflineEditQueuePartition,
    outcome: CancelOfflineEditInput,
  ): Promise<OfflineQueuedEdit> {
    return this.#mutatePartitionRecord(editId, partition, (current) => cancelRecord(current, outcome, this.#options));
  }

  public async resolveConflict(
    editId: string,
    partition: OfflineEditQueuePartition,
    resolution: ResolveOfflineEditConflictInput,
  ): Promise<OfflineQueuedEdit> {
    return this.#mutatePartitionRecord(editId, partition, (current) =>
      resolveConflictRecord(current, resolution, this.#options),
    );
  }

  public async pruneTerminal(options: PruneTerminalOfflineEditsOptions): Promise<readonly `sha256:${string}`[]> {
    const normalized = capturePruneOptions(options);
    const prunedAt = timestamp(this.#options.now);
    return this.#run("readwrite", async ({ edits, metadata, tombstones }, tracker) => {
      const candidates = await scanTerminalMetadata(metadata, normalized, tracker);
      const removed: `sha256:${string}`[] = [];
      for (const candidate of candidates) {
        if (await hasActiveMetadataDependent(metadata, candidate.id)) continue;
        const record = tracker.readEdit(await request<unknown>(edits.get(candidate.id)), candidate.id);
        if (!record) {
          // Nothing readable to tombstone: retire the rows without inventing an
          // identity claim the queue cannot substantiate.
          edits.delete(candidate.id);
          metadata.delete(candidate.id);
          continue;
        }
        tombstones.put(tombstoneFor(record, prunedAt));
        edits.delete(candidate.id);
        metadata.delete(candidate.id);
        removed.push(candidate.id);
        if (removed.length === normalized.limit) break;
      }
      return deepFreeze(removed);
    });
  }

  protected async applyTransition(input: QueueTransitionRequest): Promise<OfflineQueuedEdit> {
    const id = requiredId(input.editId, "editId");
    return this.#run("readwrite", async ({ edits, metadata }, tracker) => {
      const stored = await request<unknown>(edits.get(id));
      const current = tracker.readEdit(stored, id);
      if (stored !== undefined && !current) {
        fail("record-unreadable", `Offline edit "${id}" is stored in a form this build cannot read.`, { editId: id });
      }
      if (!current) fail("edit-not-found", `Offline edit "${id}" was not found.`, { editId: id });
      const updated = transitionRecord({
        record: current,
        leaseToken: input.leaseToken,
        state: input.state,
        input: input.outcome,
        options: this.#options,
      });
      edits.put(updated);
      metadata.put(metadataFor(updated));
      return copy(updated);
    });
  }

  async #mutatePartitionRecord(
    editId: string,
    partition: OfflineEditQueuePartition,
    mutate: (current: OfflineQueuedEdit) => OfflineQueuedEdit,
  ): Promise<OfflineQueuedEdit> {
    const id = requiredId(editId, "editId");
    const normalized = capturePartition(partition, "partition");
    return this.#run("readwrite", async ({ edits, metadata }, tracker) => {
      const stored = await request<unknown>(edits.get(id));
      const current = tracker.readEdit(stored, id);
      if (stored !== undefined && !current) {
        fail("record-unreadable", `Offline edit "${id}" is stored in a form this build cannot read.`, { editId: id });
      }
      if (!current || !matchesPartition(current, normalized)) {
        fail("edit-not-found", `Offline edit "${id}" was not found.`, { editId: id });
      }
      const updated = mutate(current);
      edits.put(updated);
      metadata.put(metadataFor(updated));
      return copy(updated);
    });
  }

  async #run<T>(
    mode: IDBTransactionMode,
    body: (stores: QueueStores, tracker: RecoveryTracker) => Promise<T>,
  ): Promise<T> {
    const tracker = new RecoveryTracker();
    try {
      const result = await runTransaction(await this.#database, mode, (stores) => body(stores, tracker));
      tracker.emit(this.#onRecovery, "read");
      return result;
    } catch (cause) {
      if (cause instanceof HonuaOfflineEditQueueError) throw cause;
      throw new HonuaOfflineEditQueueError("store-failed", "Offline edit queue storage failed.", { cause });
    }
  }
}

export function createIndexedDbOfflineEditQueue(
  options: IndexedDbOfflineEditQueueOptions = {},
): IndexedDbOfflineEditQueue {
  return new IndexedDbOfflineEditQueue(options);
}
