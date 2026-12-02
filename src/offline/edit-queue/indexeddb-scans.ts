import { type RecoveryTracker, planOfflineEditQueueRecovery } from "./recovery.js";
import { compareMetadataCreated, compareMetadataUpdated } from "./transitions.js";
import {
  DATABASE_VERSION,
  DEFAULT_OFFLINE_EDIT_QUEUE_MAX_RECOVERY_RECORDS,
  DEPENDENCY_INDEX,
  EDIT_STORE,
  METADATA_STORE,
  type NormalizedClaimOptions,
  type NormalizedPruneOptions,
  type OfflineEditDependencyEvidence,
  type OfflineEditQueueMetadata,
  type OfflineEditQueuePartition,
  type OfflineEditQueueRecoveryLimits,
  type OfflineEditQueueRecoveryV1,
  type OfflineEditQueueStoredRecord,
  type OfflineQueuedEditState,
  PARTITION_ORDER_INDEX,
  PARTITION_STATE_ORDER_INDEX,
  type QueueStores,
  TOMBSTONE_STORE,
  isTerminal,
} from "./types.js";
import { dependencyState, fail, tightenedPositive } from "./validation.js";

export async function scanPartitionIds(
  store: IDBObjectStore,
  query: { readonly partition: OfflineEditQueuePartition; readonly limit: number },
  tracker: RecoveryTracker,
): Promise<readonly `sha256:${string}`[]> {
  const index = store.index(PARTITION_ORDER_INDEX);
  let cursor = await request<IDBCursorWithValue | null>(index.openCursor(partitionRange(query.partition)));
  const ids: `sha256:${string}`[] = [];
  while (cursor && ids.length < query.limit) {
    const metadata = tracker.readMetadata(cursor.value);
    if (metadata) ids.push(metadata.id);
    cursor = await continueCursor(cursor);
  }
  return ids;
}

class ReadyMetadataScanner {
  readonly #cache = new Map<string, OfflineEditDependencyEvidence | undefined>();
  readonly #metadataStore: IDBObjectStore;
  readonly #tombstoneStore: IDBObjectStore;
  readonly #tracker: RecoveryTracker;

  public constructor(metadataStore: IDBObjectStore, tombstoneStore: IDBObjectStore, tracker: RecoveryTracker) {
    this.#metadataStore = metadataStore;
    this.#tombstoneStore = tombstoneStore;
    this.#tracker = tracker;
  }

  public async scan(options: NormalizedClaimOptions): Promise<readonly OfflineEditQueueMetadata[]> {
    const states = ["pending", "retryable", "leased"] as const;
    const candidates = (await Promise.all(states.map((state) => this.#scanState(state, options)))).flat();
    return candidates.sort(compareMetadataCreated).slice(0, options.limit);
  }

  async #scanState(
    state: "pending" | "retryable" | "leased",
    options: NormalizedClaimOptions,
  ): Promise<readonly OfflineEditQueueMetadata[]> {
    const index = this.#metadataStore.index(PARTITION_STATE_ORDER_INDEX);
    let cursor = await request<IDBCursorWithValue | null>(index.openCursor(partitionStateRange(options, state)));
    const candidates: OfflineEditQueueMetadata[] = [];
    while (cursor && candidates.length < options.limit) {
      const metadata = this.#tracker.readMetadata(cursor.value);
      const eligibleAt =
        metadata !== undefined &&
        (state === "pending"
          ? true
          : Date.parse(state === "retryable" ? (metadata.retryAt ?? "") : (metadata.leaseExpiresAt ?? "")) <=
            options.now.getTime());
      if (metadata && eligibleAt && (await this.#dependenciesAreApplied(metadata.dependencyIds))) {
        candidates.push(metadata);
      }
      cursor = await continueCursor(cursor);
    }
    return candidates;
  }

  async #dependenciesAreApplied(dependencyIds: readonly `sha256:${string}`[]): Promise<boolean> {
    for (const id of dependencyIds) {
      let dependency = this.#cache.get(id);
      if (!this.#cache.has(id)) {
        dependency = this.#tracker.readMetadata(await request<unknown>(this.#metadataStore.get(id)));
        dependency ??= this.#tracker.readTombstone(await request<unknown>(this.#tombstoneStore.get(id)));
        this.#cache.set(id, dependency);
      }
      if (!dependency || dependencyState(dependency) !== "applied") return false;
    }
    return true;
  }
}

export function scanReadyMetadata(
  stores: { readonly metadataStore: IDBObjectStore; readonly tombstoneStore: IDBObjectStore },
  options: NormalizedClaimOptions,
  tracker: RecoveryTracker,
): Promise<readonly OfflineEditQueueMetadata[]> {
  return new ReadyMetadataScanner(stores.metadataStore, stores.tombstoneStore, tracker).scan(options);
}

export async function scanTerminalMetadata(
  store: IDBObjectStore,
  options: NormalizedPruneOptions,
  tracker: RecoveryTracker,
): Promise<readonly OfflineEditQueueMetadata[]> {
  const candidates: OfflineEditQueueMetadata[] = [];
  for (const state of ["applied", "conflicted", "cancelled"] as const) {
    const stateItems = await scanTerminalMetadataForState(store, state, { options, tracker });
    candidates.push(...stateItems);
  }
  return candidates.sort(compareMetadataUpdated);
}

async function scanTerminalMetadataForState(
  store: IDBObjectStore,
  state: "applied" | "conflicted" | "cancelled",
  ctx: { readonly options: NormalizedPruneOptions; readonly tracker: RecoveryTracker },
): Promise<OfflineEditQueueMetadata[]> {
  const index = store.index(PARTITION_STATE_ORDER_INDEX);
  let cursor = await request<IDBCursorWithValue | null>(index.openCursor(partitionStateRange(ctx.options, state)));
  const items: OfflineEditQueueMetadata[] = [];
  while (cursor) {
    const metadata = ctx.tracker.readMetadata(cursor.value);
    if (metadata && Date.parse(metadata.updatedAt) <= ctx.options.terminalBeforeMs) {
      items.push(metadata);
    }
    cursor = await continueCursor(cursor);
  }
  return items;
}

export async function hasActiveMetadataDependent(store: IDBObjectStore, editId: string): Promise<boolean> {
  let cursor = await request<IDBCursorWithValue | null>(
    store.index(DEPENDENCY_INDEX).openCursor(IDBKeyRange.only(editId)),
  );
  while (cursor) {
    if (!isTerminal((cursor.value as OfflineEditQueueMetadata).state)) return true;
    cursor = await continueCursor(cursor);
  }
  return false;
}

export function partitionRange(partition: OfflineEditQueuePartition): IDBKeyRange {
  return compoundPrefixRange([partition.authorizationScopeDigest, partition.sourceId]);
}

export function partitionStateRange(partition: OfflineEditQueuePartition, state: OfflineQueuedEditState): IDBKeyRange {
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

export async function recoverQueueDatabase(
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

export function openDatabase(factory: IDBFactory, name: string): Promise<IDBDatabase> {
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

export function runTransaction<T>(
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

export function request<T>(value: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    value.onsuccess = () => resolve(value.result);
    value.onerror = () => reject(value.error ?? new Error("Offline edit queue request failed."));
  });
}
