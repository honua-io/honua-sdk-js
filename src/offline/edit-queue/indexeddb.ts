import {
  type RecoveryTally,
  emitRecovery,
  emptyTally,
  planOfflineEditQueueRecovery,
  readStoredEdit,
  readStoredMetadata,
  readStoredTombstone,
} from "./recovery.js";
import {
  cancelRecord,
  claimRecord,
  compareMetadataCreated,
  compareMetadataUpdated,
  enqueuePreparedRecord,
  normalizeOptions,
  prepareEdit,
  resolveConflictRecord,
  transitionRecord,
} from "./transitions.js";
import {
  type CancelOfflineEditInput,
  type ClaimOfflineEditsOptions,
  DATABASE_VERSION,
  DEFAULT_OFFLINE_EDIT_QUEUE_MAX_RECOVERY_RECORDS,
  DEPENDENCY_INDEX,
  EDIT_STORE,
  type EnqueueOfflineEditInput,
  HonuaOfflineEditQueueError,
  type IndexedDbOfflineEditQueueOptions,
  type ListOfflineEditsOptions,
  METADATA_STORE,
  type MarkOfflineEditAppliedInput,
  type MarkOfflineEditConflictedInput,
  type MarkOfflineEditRetryInput,
  type NormalizedClaimOptions,
  type NormalizedPruneOptions,
  type NormalizedQueueOptions,
  type OfflineEditDependencyEvidence,
  type OfflineEditEnqueueResult,
  type OfflineEditQueue,
  type OfflineEditQueueMetadata,
  type OfflineEditQueuePartition,
  type OfflineEditQueueRecoveryLimits,
  type OfflineEditQueueRecoveryV1,
  type OfflineEditQueueStateCounts,
  type OfflineEditQueueStoredRecord,
  type OfflineQueuedEdit,
  type OfflineQueuedEditState,
  PARTITION_ORDER_INDEX,
  PARTITION_STATE_ORDER_INDEX,
  type PruneTerminalOfflineEditsOptions,
  QUEUE_STATES,
  type QueueStores,
  type ResolveOfflineEditConflictInput,
  TOMBSTONE_STORE,
  emptyStateCounts,
  isTerminal,
} from "./types.js";
import {
  captureClaimOptions,
  captureListOptions,
  capturePartition,
  capturePruneOptions,
  copy,
  deepFreeze,
  dependencyState,
  fail,
  matchesPartition,
  metadataFor,
  rejectPrunedIdentity,
  requiredId,
  tightenedPositive,
  timestamp,
  tombstoneFor,
} from "./validation.js";

/** Persistent browser implementation with atomic IndexedDB claims and transitions. */
export class IndexedDbOfflineEditQueue implements OfflineEditQueue {
  readonly #database: Promise<IDBDatabase>;
  readonly #options: NormalizedQueueOptions;
  readonly #onRecovery?: (report: OfflineEditQueueRecoveryV1) => void;

  public constructor(options: IndexedDbOfflineEditQueueOptions = {}) {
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
    return this.#run("readwrite", async ({ edits, metadata, tombstones }, tally) => {
      const existing = readStoredEdit(await request<unknown>(edits.get(prepared.id)), prepared.id, tally);
      const tombstone = readStoredTombstone(await request<unknown>(tombstones.get(prepared.id)), tally);
      rejectPrunedIdentity(tombstone, prepared);
      const dependencies = await Promise.all(
        prepared.dependencyIds.map(async (id) => {
          const live = readStoredMetadata(await request<unknown>(metadata.get(id)), tally);
          return live ?? readStoredTombstone(await request<unknown>(tombstones.get(id)), tally);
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
    return this.#run("readonly", async ({ edits }, tally) => {
      const record = readStoredEdit(await request<unknown>(edits.get(id)), id, tally);
      return record && matchesPartition(record, normalized) ? copy(record) : undefined;
    });
  }

  public async list(options: ListOfflineEditsOptions): Promise<readonly OfflineQueuedEdit[]> {
    const { partition, limit } = captureListOptions(options);
    return this.#run("readonly", async ({ edits, metadata }, tally) => {
      const ids = await scanPartitionIds(metadata, { partition, limit }, tally);
      const records = await Promise.all(
        ids.map(async (id) => readStoredEdit(await request<unknown>(edits.get(id)), id, tally)),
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
      // The compound partition/state index counts without materializing or
      // reading any edit payload.
      for (const state of QUEUE_STATES) {
        counts[state] = await request<number>(index.count(partitionStateRange(normalized, state)));
      }
      return Object.freeze(counts);
    });
  }

  public async claimReady(options: ClaimOfflineEditsOptions): Promise<readonly OfflineQueuedEdit[]> {
    const normalized = captureClaimOptions(options, this.#options);
    return this.#run("readwrite", async ({ edits, metadata, tombstones }, tally) => {
      const candidates = await scanReadyMetadata(
        { metadataStore: metadata, tombstoneStore: tombstones },
        normalized,
        tally,
      );
      const claimed: OfflineQueuedEdit[] = [];
      for (const candidate of candidates) {
        const record = readStoredEdit(await request<unknown>(edits.get(candidate.id)), candidate.id, tally);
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

  public async markApplied(
    editId: string,
    leaseToken: string,
    outcome: MarkOfflineEditAppliedInput = {},
  ): Promise<OfflineQueuedEdit> {
    return this.#transition({ editId, leaseToken, state: "applied", outcome });
  }

  public async markRetry(
    editId: string,
    leaseToken: string,
    outcome: MarkOfflineEditRetryInput,
  ): Promise<OfflineQueuedEdit> {
    return this.#transition({ editId, leaseToken, state: "retryable", outcome });
  }

  public async markConflicted(
    editId: string,
    leaseToken: string,
    outcome: MarkOfflineEditConflictedInput,
  ): Promise<OfflineQueuedEdit> {
    return this.#transition({ editId, leaseToken, state: "conflicted", outcome });
  }

  public async cancel(
    editId: string,
    partition: OfflineEditQueuePartition,
    outcome: CancelOfflineEditInput,
  ): Promise<OfflineQueuedEdit> {
    const id = requiredId(editId, "editId");
    const normalized = capturePartition(partition, "partition");
    return this.#run("readwrite", async ({ edits, metadata }, tally) => {
      const stored = await request<unknown>(edits.get(id));
      const current = readStoredEdit(stored, id, tally);
      if (stored !== undefined && !current) {
        fail("record-unreadable", `Offline edit "${id}" is stored in a form this build cannot read.`, { editId: id });
      }
      if (!current || !matchesPartition(current, normalized)) {
        fail("edit-not-found", `Offline edit "${id}" was not found.`, { editId: id });
      }
      const updated = cancelRecord(current, outcome, this.#options);
      edits.put(updated);
      metadata.put(metadataFor(updated));
      return copy(updated);
    });
  }

  public async resolveConflict(
    editId: string,
    partition: OfflineEditQueuePartition,
    resolution: ResolveOfflineEditConflictInput,
  ): Promise<OfflineQueuedEdit> {
    const id = requiredId(editId, "editId");
    const normalized = capturePartition(partition, "partition");
    return this.#run("readwrite", async ({ edits, metadata }, tally) => {
      const stored = await request<unknown>(edits.get(id));
      const current = readStoredEdit(stored, id, tally);
      if (stored !== undefined && !current) {
        fail("record-unreadable", `Offline edit "${id}" is stored in a form this build cannot read.`, { editId: id });
      }
      if (!current || !matchesPartition(current, normalized)) {
        fail("edit-not-found", `Offline edit "${id}" was not found.`, { editId: id });
      }
      const updated = resolveConflictRecord(current, resolution, this.#options);
      edits.put(updated);
      metadata.put(metadataFor(updated));
      return copy(updated);
    });
  }

  public async pruneTerminal(options: PruneTerminalOfflineEditsOptions): Promise<readonly `sha256:${string}`[]> {
    const normalized = capturePruneOptions(options);
    const prunedAt = timestamp(this.#options.now);
    return this.#run("readwrite", async ({ edits, metadata, tombstones }, tally) => {
      const candidates = await scanTerminalMetadata(metadata, normalized, tally);
      const removed: `sha256:${string}`[] = [];
      for (const candidate of candidates) {
        if (await hasActiveMetadataDependent(metadata, candidate.id)) continue;
        const record = readStoredEdit(await request<unknown>(edits.get(candidate.id)), candidate.id, tally);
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

  async #transition(input: {
    readonly editId: string;
    readonly leaseToken: string;
    readonly state: "applied" | "retryable" | "conflicted";
    readonly outcome: MarkOfflineEditAppliedInput | MarkOfflineEditRetryInput | MarkOfflineEditConflictedInput;
  }): Promise<OfflineQueuedEdit> {
    const id = requiredId(input.editId, "editId");
    return this.#run("readwrite", async ({ edits, metadata }, tally) => {
      const stored = await request<unknown>(edits.get(id));
      const current = readStoredEdit(stored, id, tally);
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

  async #run<T>(mode: IDBTransactionMode, body: (stores: QueueStores, tally: RecoveryTally) => Promise<T>): Promise<T> {
    const tally = emptyTally();
    try {
      const result = await runTransaction(await this.#database, mode, (stores) => body(stores, tally));
      emitRecovery(this.#onRecovery, tally, "read");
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

async function scanPartitionIds(
  store: IDBObjectStore,
  query: { readonly partition: OfflineEditQueuePartition; readonly limit: number },
  tally: RecoveryTally,
): Promise<readonly `sha256:${string}`[]> {
  const index = store.index(PARTITION_ORDER_INDEX);
  let cursor = await request<IDBCursorWithValue | null>(index.openCursor(partitionRange(query.partition)));
  const ids: `sha256:${string}`[] = [];
  while (cursor && ids.length < query.limit) {
    const metadata = readStoredMetadata(cursor.value, tally);
    if (metadata) ids.push(metadata.id);
    cursor = await continueCursor(cursor);
  }
  return ids;
}

async function scanReadyMetadata(
  stores: { readonly metadataStore: IDBObjectStore; readonly tombstoneStore: IDBObjectStore },
  options: NormalizedClaimOptions,
  tally: RecoveryTally,
): Promise<readonly OfflineEditQueueMetadata[]> {
  const states = ["pending", "retryable", "leased"] as const;
  const cache = new Map<string, OfflineEditDependencyEvidence | undefined>();
  const candidates = (
    await Promise.all(states.map((state) => scanReadyState({ ...stores, state, options, cache, tally })))
  ).flat();
  return candidates.sort(compareMetadataCreated).slice(0, options.limit);
}

async function scanReadyState(input: {
  readonly metadataStore: IDBObjectStore;
  readonly tombstoneStore: IDBObjectStore;
  readonly state: "pending" | "retryable" | "leased";
  readonly options: NormalizedClaimOptions;
  readonly cache: Map<string, OfflineEditDependencyEvidence | undefined>;
  readonly tally: RecoveryTally;
}): Promise<readonly OfflineEditQueueMetadata[]> {
  const { metadataStore, tombstoneStore, state, options, cache, tally } = input;
  const index = metadataStore.index(PARTITION_STATE_ORDER_INDEX);
  let cursor = await request<IDBCursorWithValue | null>(index.openCursor(partitionStateRange(options, state)));
  const candidates: OfflineEditQueueMetadata[] = [];
  while (cursor && candidates.length < options.limit) {
    const metadata = readStoredMetadata(cursor.value, tally);
    const eligibleAt =
      metadata !== undefined &&
      (state === "pending"
        ? true
        : Date.parse(state === "retryable" ? (metadata.retryAt ?? "") : (metadata.leaseExpiresAt ?? "")) <=
          options.now.getTime());
    if (
      metadata &&
      eligibleAt &&
      (await dependenciesAreApplied({
        metadataStore,
        tombstoneStore,
        dependencyIds: metadata.dependencyIds,
        cache,
        tally,
      }))
    ) {
      candidates.push(metadata);
    }
    cursor = await continueCursor(cursor);
  }
  return candidates;
}

async function dependenciesAreApplied(input: {
  readonly metadataStore: IDBObjectStore;
  readonly tombstoneStore: IDBObjectStore;
  readonly dependencyIds: readonly `sha256:${string}`[];
  readonly cache: Map<string, OfflineEditDependencyEvidence | undefined>;
  readonly tally: RecoveryTally;
}): Promise<boolean> {
  const { metadataStore, tombstoneStore, dependencyIds, cache, tally } = input;
  for (const id of dependencyIds) {
    let dependency = cache.get(id);
    if (!cache.has(id)) {
      dependency = readStoredMetadata(await request<unknown>(metadataStore.get(id)), tally);
      dependency ??= readStoredTombstone(await request<unknown>(tombstoneStore.get(id)), tally);
      cache.set(id, dependency);
    }
    if (!dependency || dependencyState(dependency) !== "applied") return false;
  }
  return true;
}

async function scanTerminalMetadata(
  store: IDBObjectStore,
  options: NormalizedPruneOptions,
  tally: RecoveryTally,
): Promise<readonly OfflineEditQueueMetadata[]> {
  const candidates: OfflineEditQueueMetadata[] = [];
  for (const state of ["applied", "conflicted", "cancelled"] as const) {
    const stateItems = await scanTerminalMetadataForState(store, state, { options, tally });
    candidates.push(...stateItems);
  }
  return candidates.sort(compareMetadataUpdated);
}

async function scanTerminalMetadataForState(
  store: IDBObjectStore,
  state: "applied" | "conflicted" | "cancelled",
  ctx: { readonly options: NormalizedPruneOptions; readonly tally: RecoveryTally },
): Promise<OfflineEditQueueMetadata[]> {
  const index = store.index(PARTITION_STATE_ORDER_INDEX);
  let cursor = await request<IDBCursorWithValue | null>(index.openCursor(partitionStateRange(ctx.options, state)));
  const items: OfflineEditQueueMetadata[] = [];
  while (cursor) {
    const metadata = readStoredMetadata(cursor.value, ctx.tally);
    if (metadata && Date.parse(metadata.updatedAt) <= ctx.options.terminalBeforeMs) {
      items.push(metadata);
    }
    cursor = await continueCursor(cursor);
  }
  return items;
}

async function hasActiveMetadataDependent(store: IDBObjectStore, editId: string): Promise<boolean> {
  let cursor = await request<IDBCursorWithValue | null>(
    store.index(DEPENDENCY_INDEX).openCursor(IDBKeyRange.only(editId)),
  );
  while (cursor) {
    if (!isTerminal((cursor.value as OfflineEditQueueMetadata).state)) return true;
    cursor = await continueCursor(cursor);
  }
  return false;
}

function partitionRange(partition: OfflineEditQueuePartition): IDBKeyRange {
  return compoundPrefixRange([partition.authorizationScopeDigest, partition.sourceId]);
}

function partitionStateRange(partition: OfflineEditQueuePartition, state: OfflineQueuedEditState): IDBKeyRange {
  return compoundPrefixRange([partition.authorizationScopeDigest, partition.sourceId, state]);
}

function compoundPrefixRange(prefix: readonly IDBValidKey[]): IDBKeyRange {
  return IDBKeyRange.bound([...prefix], [...prefix, []]);
}

function continueCursor(cursor: IDBCursorWithValue): Promise<IDBCursorWithValue | null> {
  const cursorRequest = cursor.request as IDBRequest<IDBCursorWithValue | null>;
  return new Promise((resolve, reject) => {
    cursorRequest.onsuccess = () => resolve(cursorRequest.result);
    cursorRequest.onerror = () => reject(cursorRequest.error ?? new Error("Offline edit queue cursor failed."));
    cursor.continue();
  });
}

async function recoverQueueDatabase(
  database: IDBDatabase,
  limits: OfflineEditQueueRecoveryLimits,
  onRecovery?: (report: OfflineEditQueueRecoveryV1) => void,
): Promise<void> {
  const ceiling =
    tightenedPositive(limits.maxRecords, DEFAULT_OFFLINE_EDIT_QUEUE_MAX_RECOVERY_RECORDS, "recovery.maxRecords") + 1;
  const report = await runTransaction(database, "readwrite", async ({ edits, metadata, tombstones }) => {
    const rows = {
      edits: await readRows(edits, ceiling),
      metadata: await readRows(metadata, ceiling),
      tombstones: await readRows(tombstones, ceiling),
    };
    const plan = planOfflineEditQueueRecovery(rows, limits);
    for (const key of plan.deleteEditKeys) edits.delete(key);
    for (const key of plan.deleteMetadataKeys) metadata.delete(key);
    for (const key of plan.deleteTombstoneKeys) tombstones.delete(key);
    for (const row of plan.putMetadata) metadata.put(row);
    return plan.report;
  });
  if (onRecovery && report.discardedRecords + report.repairedRecords > 0) onRecovery(report);
}

async function readRows(store: IDBObjectStore, ceiling: number): Promise<readonly OfflineEditQueueStoredRecord[]> {
  const [keys, values] = await Promise.all([
    request<IDBValidKey[]>(store.getAllKeys(null, ceiling)),
    request<unknown[]>(store.getAll(null, ceiling)),
  ]);
  if (keys.length !== values.length) {
    fail("store-failed", "Offline edit queue recovery read mismatched keys and records.");
  }
  return keys.map((key, index) => ({ key: String(key), value: values[index] }));
}

function openDatabase(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = factory.open(name, DATABASE_VERSION);
    open.onupgradeneeded = () => {
      if (!open.result.objectStoreNames.contains(EDIT_STORE)) {
        open.result.createObjectStore(EDIT_STORE, { keyPath: "id" });
      }
      const metadata = open.result.objectStoreNames.contains(METADATA_STORE)
        ? open.transaction?.objectStore(METADATA_STORE)
        : open.result.createObjectStore(METADATA_STORE, { keyPath: "id" });
      if (metadata && !metadata.indexNames.contains(PARTITION_ORDER_INDEX)) {
        metadata.createIndex(PARTITION_ORDER_INDEX, ["authorizationScopeDigest", "sourceId", "createdAt", "id"]);
      }
      if (metadata && !metadata.indexNames.contains(PARTITION_STATE_ORDER_INDEX)) {
        metadata.createIndex(PARTITION_STATE_ORDER_INDEX, [
          "authorizationScopeDigest",
          "sourceId",
          "state",
          "createdAt",
          "id",
        ]);
      }
      if (metadata && !metadata.indexNames.contains(DEPENDENCY_INDEX)) {
        metadata.createIndex(DEPENDENCY_INDEX, "dependencyIds", { multiEntry: true });
      }
      if (!open.result.objectStoreNames.contains(TOMBSTONE_STORE)) {
        open.result.createObjectStore(TOMBSTONE_STORE, { keyPath: "id" });
      }
    };
    open.onsuccess = () => {
      open.result.onversionchange = () => open.result.close();
      resolve(open.result);
    };
    open.onerror = () => reject(open.error ?? new Error("Failed to open offline edit queue."));
    open.onblocked = () => reject(new Error("Offline edit queue database upgrade is blocked."));
  });
}

function runTransaction<T>(
  database: IDBDatabase,
  mode: IDBTransactionMode,
  body: (stores: QueueStores) => Promise<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction([EDIT_STORE, METADATA_STORE, TOMBSTONE_STORE], mode);
    const stores: QueueStores = {
      edits: transaction.objectStore(EDIT_STORE),
      metadata: transaction.objectStore(METADATA_STORE),
      tombstones: transaction.objectStore(TOMBSTONE_STORE),
    };
    let result: T;
    let settled = false;
    const settleReject = (error: unknown) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    void body(stores).then(
      (value) => {
        result = value;
      },
      (error: unknown) => {
        abortTransactionQuietly(transaction);
        settleReject(error);
      },
    );
    transaction.oncomplete = () => {
      if (!settled) {
        settled = true;
        resolve(result);
      }
    };
    transaction.onerror = () => settleReject(transaction.error ?? new Error("Offline edit queue transaction failed."));
    transaction.onabort = () => settleReject(transaction.error ?? new Error("Offline edit queue transaction aborted."));
  });
}

function abortTransactionQuietly(transaction: IDBTransaction): void {
  try {
    transaction.abort();
  } catch {
    // The transaction may already have completed or aborted.
  }
}

function request<T>(value: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    value.onsuccess = () => resolve(value.result);
    value.onerror = () => reject(value.error ?? new Error("Offline edit queue request failed."));
  });
}
