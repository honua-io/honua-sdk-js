import { HonuaHttpError, HonuaValidationError } from "../errors.js";
import { CLIENT_TRANSPORTS, createHttpTransport } from "../http.js";
import type { HonuaClient, HonuaOptions } from "../types.js";

export type ReplicaSyncDirection = "download" | "upload" | "bidirectional";
export type ReplicaSyncModel = "perReplica" | "perLayer";

export interface ReplicaStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface ReplicaCheckpoint {
  readonly replicaId: string;
  readonly serviceId: string;
  readonly replicaName?: string;
  readonly layers: readonly number[];
  readonly syncModel: ReplicaSyncModel;
  readonly serverGen: number;
  readonly createdAt: string;
  readonly lastSyncedAt?: string;
}

export interface ReplicaStore {
  get(replicaId: string): ReplicaCheckpoint | null;
  list(serviceId?: string): readonly ReplicaCheckpoint[];
  save(checkpoint: ReplicaCheckpoint): ReplicaCheckpoint;
  remove(replicaId: string): boolean;
  clear(serviceId?: string): void;
}

export interface ReplicaStoreOptions {
  readonly storageKey?: string;
  readonly storage?: ReplicaStorageLike | null;
}

export interface ReplicaClientLike {
  readonly baseUrl?: string;
  readonly url?: string;
  request?(path: string, init?: RequestInit): Promise<Response>;
  readonly fetch?: typeof globalThis.fetch;
  readonly headers?: Readonly<Record<string, string>>;
}

export type ReplicaClientInput = HonuaClient | HonuaOptions | ReplicaClientLike;

export interface CreateReplicaOptions {
  readonly replicaName: string;
  readonly layers: readonly number[];
  readonly syncModel?: ReplicaSyncModel;
  readonly restBasePath?: string;
  readonly store?: ReplicaStore;
  readonly signal?: AbortSignal;
  readonly headers?: Readonly<Record<string, string>>;
}

export interface ReplicaLayerEdits {
  readonly id: number;
  readonly adds?: readonly Record<string, unknown>[];
  readonly updates?: readonly Record<string, unknown>[];
  readonly deletes?: readonly (string | number)[];
}

export interface SyncReplicaOptions {
  readonly replicaId: string;
  readonly direction?: ReplicaSyncDirection;
  readonly replicaServerGen?: number;
  readonly edits?: readonly ReplicaLayerEdits[];
  readonly rollbackOnFailure?: boolean;
  readonly restBasePath?: string;
  readonly store?: ReplicaStore;
  readonly signal?: AbortSignal;
  readonly headers?: Readonly<Record<string, string>>;
}

export interface SyncReplicaResult {
  readonly replicaId: string;
  readonly serverGen: number;
  readonly direction: ReplicaSyncDirection;
  readonly edits: readonly Record<string, unknown>[];
  readonly conflicts: readonly Record<string, unknown>[];
  readonly syncedAt: string;
}

export interface UnregisterReplicaOptions {
  readonly restBasePath?: string;
  readonly store?: ReplicaStore;
  readonly signal?: AbortSignal;
  readonly headers?: Readonly<Record<string, string>>;
}

function resolveReplicaStorage(explicit?: ReplicaStorageLike | null): ReplicaStorageLike | null {
  if (explicit === null) return null;
  if (explicit) return explicit;
  try {
    if (typeof globalThis !== "undefined" && "localStorage" in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // Restricted storage environment; fall back to in-memory map.
  }
  return null;
}

/** Persistent local checkpoint store for disconnected replica synchronization. */
export function createReplicaStore(options: ReplicaStoreOptions = {}): ReplicaStore {
  const storageKey = options.storageKey ?? "honua:replicas";
  const storage = resolveReplicaStorage(options.storage);
  const map = new Map<string, ReplicaCheckpoint>();

  if (storage) {
    try {
      const raw = storage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (item && typeof item === "object" && typeof (item as ReplicaCheckpoint).replicaId === "string") {
              const cp = item as ReplicaCheckpoint;
              map.set(cp.replicaId, cp);
            }
          }
        }
      }
    } catch {
      // Ignore corrupt storage entries.
    }
  }

  const persist = (): void => {
    if (!storage) return;
    try {
      if (map.size === 0) storage.removeItem(storageKey);
      else storage.setItem(storageKey, JSON.stringify([...map.values()]));
    } catch {
      // In-memory store remains authoritative on quota errors.
    }
  };

  return {
    get(replicaId) {
      return map.get(replicaId) ?? null;
    },
    list(serviceId) {
      const all = [...map.values()];
      return serviceId ? all.filter((c) => c.serviceId === serviceId) : all;
    },
    save(checkpoint) {
      map.set(checkpoint.replicaId, checkpoint);
      persist();
      return checkpoint;
    },
    remove(replicaId) {
      const removed = map.delete(replicaId);
      if (removed) persist();
      return removed;
    },
    clear(serviceId) {
      if (!serviceId) {
        map.clear();
      } else {
        for (const [id, cp] of map.entries()) {
          if (cp.serviceId === serviceId) map.delete(id);
        }
      }
      persist();
    },
  };
}

async function postReplicaJson<T extends Record<string, unknown>>(
  client: ReplicaClientInput,
  path: string,
  payload: Record<string, unknown>,
  options: { readonly signal?: AbortSignal; readonly headers?: Readonly<Record<string, string>> },
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "Content-Type": "application/json",
    ...options.headers,
  };
  const body = JSON.stringify({ ...payload, f: "json" });
  const custom = client as ReplicaClientLike;
  if (typeof custom.request === "function") {
    const base = (custom.baseUrl ?? custom.url ?? "").replace(/\/+$/, "");
    const url = base ? `${base}${path}` : path;
    const res = await custom.request(url, {
      method: "POST",
      headers: { ...custom.headers, ...headers },
      body,
      signal: options.signal,
    });
    if (!res.ok) {
      throw new HonuaHttpError(res.status, res.statusText || `HTTP ${res.status}`, { url, method: "POST" });
    }
    return (await res.json()) as T;
  }
  const transport = CLIENT_TRANSPORTS.get(client as object) ?? createHttpTransport(client as HonuaOptions);
  return transport.json<T>(path, { method: "POST", headers, body, signal: options.signal });
}

function replicaPath(serviceId: string, op: string, restBasePath = "/rest"): string {
  const cleanService = serviceId.trim();
  if (!cleanService) throw new HonuaValidationError("serviceId must be a non-empty string");
  const encoded = cleanService.split("/").map(encodeURIComponent).join("/");
  return `${restBasePath.replace(/\/+$/, "")}/services/${encoded}/FeatureServer/${op}`;
}

/** Register a disconnected replica on Honua Server (`POST .../FeatureServer/createReplica`) and save its checkpoint. */
export async function createReplica(
  client: ReplicaClientInput,
  serviceId: string,
  options: CreateReplicaOptions,
): Promise<ReplicaCheckpoint> {
  const replicaName = options.replicaName.trim();
  if (!replicaName) throw new HonuaValidationError("replicaName must be a non-empty string");
  if (!options.layers.length) throw new HonuaValidationError("layers must contain at least one layer id");

  const syncModel = options.syncModel ?? "perReplica";
  const body = await postReplicaJson<Record<string, unknown>>(
    client,
    replicaPath(serviceId, "createReplica", options.restBasePath),
    { replicaName, layers: options.layers.join(","), syncModel },
    options,
  );

  const replicaId = String(body.replicaID ?? body.replicaId ?? "").trim();
  const serverGen = Number(body.serverGen);
  if (!replicaId || !Number.isSafeInteger(serverGen) || serverGen < 0) {
    throw new HonuaValidationError("createReplica response missing valid replicaID or integer serverGen");
  }

  const checkpoint: ReplicaCheckpoint = {
    replicaId,
    serviceId,
    replicaName: typeof body.replicaName === "string" ? body.replicaName : replicaName,
    layers: [...options.layers],
    syncModel: body.syncModel === "perLayer" ? "perLayer" : syncModel,
    serverGen,
    createdAt: new Date().toISOString(),
  };
  options.store?.save(checkpoint);
  return checkpoint;
}

/** Exchange delta edits with Honua Server (`POST .../FeatureServer/synchronizeReplica`) and advance the checkpoint cursor. */
export async function syncReplica(
  client: ReplicaClientInput,
  serviceId: string,
  options: SyncReplicaOptions,
): Promise<SyncReplicaResult> {
  const replicaId = options.replicaId.trim();
  if (!replicaId) throw new HonuaValidationError("replicaId must be a non-empty string");

  const existing = options.store?.get(replicaId);
  const direction = options.direction ?? "bidirectional";
  const cursor = options.replicaServerGen ?? existing?.serverGen;
  const payload: Record<string, unknown> = {
    replicaID: replicaId,
    syncDirection: direction,
    ...(cursor !== undefined ? { replicaServerGen: cursor } : {}),
    ...(options.edits !== undefined ? { edits: JSON.stringify(options.edits) } : {}),
    ...(options.rollbackOnFailure !== undefined ? { rollbackOnFailure: options.rollbackOnFailure } : {}),
  };

  const body = await postReplicaJson<Record<string, unknown>>(
    client,
    replicaPath(serviceId, "synchronizeReplica", options.restBasePath),
    payload,
    options,
  );
  if (body.success !== true) {
    throw new HonuaValidationError("synchronizeReplica did not report success=true");
  }
  const nextGen = Number(body.serverGen ?? cursor ?? 0);
  if (!Number.isSafeInteger(nextGen) || nextGen < 0) {
    throw new HonuaValidationError("synchronizeReplica returned an invalid serverGen cursor");
  }

  const syncedAt = new Date().toISOString();
  if (options.store) {
    options.store.save({
      replicaId,
      serviceId,
      replicaName: existing?.replicaName,
      layers: existing?.layers ?? [],
      syncModel: existing?.syncModel ?? "perReplica",
      serverGen: nextGen,
      createdAt: existing?.createdAt ?? syncedAt,
      lastSyncedAt: syncedAt,
    });
  }

  return {
    replicaId,
    serverGen: nextGen,
    direction,
    edits: Array.isArray(body.edits) ? (body.edits as Record<string, unknown>[]) : [],
    conflicts: Array.isArray(body.conflicts) ? (body.conflicts as Record<string, unknown>[]) : [],
    syncedAt,
  };
}

/** Unregister a replica on Honua Server (`POST .../FeatureServer/unRegisterReplica`) and remove its local checkpoint. */
export async function unregisterReplica(
  client: ReplicaClientInput,
  serviceId: string,
  replicaId: string,
  options: UnregisterReplicaOptions = {},
): Promise<{ readonly replicaId: string; readonly unregistered: boolean }> {
  const cleanId = replicaId.trim();
  if (!cleanId) throw new HonuaValidationError("replicaId must be a non-empty string");

  const body = await postReplicaJson<Record<string, unknown>>(
    client,
    replicaPath(serviceId, "unRegisterReplica", options.restBasePath),
    { replicaID: cleanId },
    options,
  );
  if (body.success !== true) {
    throw new HonuaValidationError("unRegisterReplica did not report success=true");
  }
  options.store?.remove(cleanId);
  return { replicaId: cleanId, unregistered: true };
}
