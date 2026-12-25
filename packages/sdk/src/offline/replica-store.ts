import type { HonuaClient } from "../types.js";
import { type OfflineDataOptions, ownedStorageKey, withStoreClient } from "./owner.js";
import type { ReplicaLayerGeneration, ReplicaSyncModel } from "./replica-response.js";
import { HonuaOfflineStorageError, createRecordStore } from "./storage.js";

export type ReplicaSyncDirection = "download" | "upload" | "bidirectional";

export interface ReplicaLayerEdits {
  readonly id: number;
  readonly adds?: readonly Record<string, unknown>[];
  readonly updates?: readonly Record<string, unknown>[];
  readonly deletes?: readonly (string | number)[];
}

export interface PendingReplicaUpload {
  readonly idempotencyKey: string;
  /** ISO time of the first attempt. The server recognises a repeat for 24 hours from then. */
  readonly firstSentAt?: string;
  readonly direction: ReplicaSyncDirection;
  readonly edits: readonly ReplicaLayerEdits[];
  readonly rollbackOnFailure?: boolean;
  /** The server answered and refused the edits, so corrected edits may replace them. */
  readonly refused?: boolean;
}

export interface ReplicaPosition {
  readonly serverGen: number;
  readonly layerServerGens?: readonly ReplicaLayerGeneration[];
}

/** `serverGen` and `layerServerGens` move only when a download is complete. */
export interface ReplicaCheckpoint extends ReplicaPosition {
  readonly replicaId: string;
  readonly serviceId: string;
  readonly replicaName?: string;
  readonly layers: readonly number[];
  readonly syncModel: ReplicaSyncModel;
  readonly exceededTransferLimit?: boolean;
  /** Where the next request continues a download of which only some pages were applied. */
  readonly resumeFrom?: ReplicaPosition;
  readonly createdAt: string;
  readonly lastSyncedAt?: string;
  /** Edits the server has not confirmed yet, with the key that identifies them. */
  readonly pendingUpload?: PendingReplicaUpload;
}

export interface ReplicaStore {
  get(replicaId: string): ReplicaCheckpoint | null;
  list(serviceId?: string): readonly ReplicaCheckpoint[];
  save(checkpoint: ReplicaCheckpoint): ReplicaCheckpoint;
  remove(replicaId: string): boolean;
  clear(serviceId?: string): void;
}

export type ReplicaStoreOptions = OfflineDataOptions;

function parseCheckpoint(value: string): ReplicaCheckpoint {
  try {
    const checkpoint = JSON.parse(value) as ReplicaCheckpoint | null;
    if (typeof checkpoint?.replicaId === "string") return checkpoint;
  } catch (cause) {
    throw new HonuaOfflineStorageError("Stored replica checkpoint is unreadable", { cause });
  }
  throw new HonuaOfflineStorageError("Stored replica checkpoint is unreadable");
}

/** Persistent local checkpoint store for disconnected replica synchronization. Only `client` can use its replicas. */
export function createReplicaStore(client: HonuaClient, options: ReplicaStoreOptions): ReplicaStore {
  const storageKey = ownedStorageKey(client, options?.user, options?.storageKey ?? "honua:replicas");
  const records = createRecordStore(storageKey, options.storage);
  const keyOf = (replicaId: string) => `${records.prefix}${encodeURIComponent(replicaId)}`;
  const read = (key: string) => {
    const value = records.read(key);
    return value === null ? null : parseCheckpoint(value);
  };
  const list = (serviceId?: string) =>
    records
      .keys()
      .flatMap((key) => read(key) ?? [])
      .filter((checkpoint) => !serviceId || checkpoint.serviceId === serviceId);
  const store: ReplicaStore = {
    get: (replicaId) => read(keyOf(replicaId)),
    list,
    save(checkpoint) {
      records.write(keyOf(checkpoint.replicaId), JSON.stringify(checkpoint));
      return checkpoint;
    },
    remove(replicaId) {
      const key = keyOf(replicaId);
      if (records.read(key) === null) return false;
      records.remove(key);
      return true;
    },
    clear(serviceId) {
      const keys = serviceId ? list(serviceId).map(({ replicaId }) => keyOf(replicaId)) : records.keys();
      for (const key of keys) records.remove(key);
    },
  };
  return withStoreClient(store, client);
}
