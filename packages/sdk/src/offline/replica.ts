import { type RequestClientLike, sendClientJson } from "../client-request.js";
import { HonuaValidationError } from "../errors.js";
import { trimTrailingSlashes } from "../http.js";
import type { HonuaClient, HonuaOptions } from "../types.js";
import { initialLayers, optionalRecords, replicaGenerations, validateLayerIds } from "./replica-response.js";

export type ReplicaSyncDirection = "download" | "upload" | "bidirectional";
export type ReplicaSyncModel = "perReplica" | "perLayer";

export interface ReplicaStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface ReplicaLayerGeneration {
  readonly id: number;
  readonly serverGen: number;
}

export interface ReplicaLayerSnapshot {
  readonly id: number;
  readonly serverGen?: number;
  readonly features: readonly Record<string, unknown>[];
}

export interface CreateReplicaResult extends ReplicaCheckpoint {
  readonly initialLayers: readonly ReplicaLayerSnapshot[];
  readonly exceededTransferLimit: boolean;
}

export interface ReplicaCheckpoint {
  readonly replicaId: string;
  readonly serviceId: string;
  readonly replicaName?: string;
  readonly layers: readonly number[];
  readonly syncModel: ReplicaSyncModel;
  readonly serverGen: number;
  readonly layerServerGens?: readonly ReplicaLayerGeneration[];
  readonly exceededTransferLimit?: boolean;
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

export type ReplicaClientLike = RequestClientLike;

export type ReplicaClientInput = HonuaClient | HonuaOptions | ReplicaClientLike;

export interface CreateReplicaOptions {
  /** Apply the initial features before the checkpoint is saved. */
  readonly onDownload?: (result: CreateReplicaResult) => void | Promise<void>;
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
  /** Apply downloaded edits before the checkpoint advances. */
  readonly onDownload?: (result: SyncReplicaResult) => void | Promise<void>;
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
  readonly layerServerGens?: readonly ReplicaLayerGeneration[];
  readonly exceededTransferLimit: boolean;
  readonly fullResyncRequired: boolean;
  readonly replicaId: string;
  readonly serverGen: number;
  readonly direction: ReplicaSyncDirection;
  readonly edits: readonly Record<string, unknown>[];
  readonly conflicts: readonly Record<string, unknown>[];
  readonly syncedAt: string;
}

export interface UnregisterReplicaOptions {
  readonly replicaId?: string;
  readonly restBasePath?: string;
  readonly store?: ReplicaStore;
  readonly signal?: AbortSignal;
  readonly headers?: Readonly<Record<string, string>>;
}

function hydrateReplicaMap(storage: ReplicaStorageLike | null, storageKey: string): Map<string, ReplicaCheckpoint> {
  const map = new Map<string, ReplicaCheckpoint>();
  if (!storage) return map;
  try {
    const raw = storage.getItem(storageKey);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (item && typeof item === "object" && typeof (item as ReplicaCheckpoint).replicaId === "string") {
          const cp = item as ReplicaCheckpoint;
          map.set(cp.replicaId, cp);
        }
      }
    }
  } catch {
    // Ignore corrupt storage entries.
  }
  return map;
}

function persistReplicaMap(
  storage: ReplicaStorageLike | null,
  storageKey: string,
  map: Map<string, ReplicaCheckpoint>,
): void {
  if (!storage) return;
  try {
    if (map.size === 0) storage.removeItem(storageKey);
    else storage.setItem(storageKey, JSON.stringify([...map.values()]));
  } catch {
    // In-memory store remains authoritative on quota errors.
  }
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
  const map = hydrateReplicaMap(storage, storageKey);
  const persist = () => persistReplicaMap(storage, storageKey, map);

  return {
    get: (replicaId) => map.get(replicaId) ?? null,
    list: (serviceId) => {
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
      if (!serviceId) map.clear();
      else for (const [id, cp] of map.entries()) if (cp.serviceId === serviceId) map.delete(id);
      persist();
    },
  };
}

async function postReplicaJson<T extends Record<string, unknown>>(
  client: ReplicaClientInput,
  path: string,
  request: {
    readonly payload: Record<string, unknown>;
    readonly signal?: AbortSignal;
    readonly headers?: Readonly<Record<string, string>>;
  },
): Promise<T> {
  return sendClientJson<T>(client, path, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json", ...request.headers },
    body: JSON.stringify({ ...request.payload, f: "json" }),
    signal: request.signal,
  });
}

function replicaPath(serviceId: string, op: string, restBasePath = "/rest"): string {
  const cleanService = serviceId.trim();
  if (!cleanService) throw new HonuaValidationError("serviceId must be a non-empty string");
  const encoded = cleanService.split("/").map(encodeURIComponent).join("/");
  return `${trimTrailingSlashes(restBasePath)}/services/${encoded}/FeatureServer/${op}`;
}

/** Register a disconnected replica on Honua Server (`POST .../FeatureServer/createReplica`) and save its checkpoint. */
export async function createReplica(
  client: ReplicaClientInput,
  serviceId: string,
  options: CreateReplicaOptions,
): Promise<CreateReplicaResult> {
  const replicaName = options.replicaName.trim();
  if (!replicaName) throw new HonuaValidationError("replicaName must be a non-empty string");
  const layers = [...options.layers];
  validateLayerIds(layers);

  const syncModel = options.syncModel ?? "perReplica";
  const body = await postReplicaJson<Record<string, unknown>>(
    client,
    replicaPath(serviceId, "createReplica", options.restBasePath),
    {
      payload: { replicaName, layers: layers.join(","), syncModel },
      signal: options.signal,
      headers: options.headers,
    },
  );

  const replicaId = String(body.replicaID ?? body.replicaId ?? "").trim();
  if (!replicaId) throw new HonuaValidationError("createReplica response missing replicaID");
  const model = body.syncModel === "perLayer" || body.syncModel === "perReplica" ? body.syncModel : syncModel;
  const checkpoint = {
    replicaId,
    serviceId,
    replicaName: typeof body.replicaName === "string" ? body.replicaName : replicaName,
    layers,
    syncModel: model,
    ...replicaGenerations(body, model, layers),
    exceededTransferLimit: body.exceededTransferLimit === true,
    createdAt: new Date().toISOString(),
  };
  const result = { ...checkpoint, initialLayers: initialLayers(body, layers) };
  await options.onDownload?.(result);
  options.store?.save(checkpoint);
  return result;
}

function syncedCheckpoint(
  serviceId: string,
  existing: ReplicaCheckpoint | null | undefined,
  result: SyncReplicaResult,
): ReplicaCheckpoint {
  const { replicaId, layerServerGens, serverGen, syncedAt } = result;
  return {
    replicaId,
    serviceId,
    replicaName: existing?.replicaName,
    layers: existing?.layers ?? layerServerGens?.map((row) => row.id) ?? [],
    syncModel: layerServerGens ? "perLayer" : "perReplica",
    serverGen,
    layerServerGens,
    exceededTransferLimit:
      result.direction === "upload" ? existing?.exceededTransferLimit : result.exceededTransferLimit,
    createdAt: existing?.createdAt ?? syncedAt,
    lastSyncedAt: syncedAt,
  };
}

function buildSyncPayload(
  replicaId: string,
  direction: ReplicaSyncDirection,
  opts: { readonly cursor?: number; readonly options: SyncReplicaOptions },
): Record<string, unknown> {
  return {
    replicaID: replicaId,
    syncDirection: direction,
    ...(opts.cursor !== undefined ? { replicaServerGen: opts.cursor } : {}),
    ...(opts.options.edits !== undefined ? { edits: JSON.stringify(opts.options.edits) } : {}),
    ...(opts.options.rollbackOnFailure !== undefined ? { rollbackOnFailure: opts.options.rollbackOnFailure } : {}),
  };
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
  const body = await postReplicaJson<Record<string, unknown>>(
    client,
    replicaPath(serviceId, "synchronizeReplica", options.restBasePath),
    {
      payload: buildSyncPayload(replicaId, direction, { cursor, options }),
      signal: options.signal,
      headers: options.headers,
    },
  );
  if (body.success !== true) throw new HonuaValidationError("synchronizeReplica did not report success=true");
  const model = existing?.syncModel ?? (body.layerServerGens != null ? "perLayer" : "perReplica");
  const result = {
    replicaId,
    ...replicaGenerations(body, model, existing?.layers ?? []),
    direction,
    edits: optionalRecords(body.edits, "edits"),
    conflicts: optionalRecords(body.conflicts, "conflicts"),
    exceededTransferLimit: body.exceededTransferLimit === true,
    fullResyncRequired: body.fullResyncRequired === true,
    syncedAt: new Date().toISOString(),
  };
  if (direction !== "upload") await options.onDownload?.(result);
  options.store?.save(syncedCheckpoint(serviceId, existing, result));
  return result;
}

/** Unregister a replica on Honua Server (`POST .../FeatureServer/unRegisterReplica`) and remove its local checkpoint. */
export async function unregisterReplica(
  client: ReplicaClientInput,
  serviceId: string,
  replicaOrOptions: string | (UnregisterReplicaOptions & { readonly replicaId: string }),
): Promise<{ readonly replicaId: string; readonly unregistered: boolean }> {
  const options: UnregisterReplicaOptions = typeof replicaOrOptions === "string" ? {} : replicaOrOptions;
  const cleanId = (typeof replicaOrOptions === "string" ? replicaOrOptions : replicaOrOptions.replicaId).trim();
  if (!cleanId) throw new HonuaValidationError("replicaId must be a non-empty string");

  const body = await postReplicaJson<Record<string, unknown>>(
    client,
    replicaPath(serviceId, "unRegisterReplica", options.restBasePath),
    { payload: { replicaID: cleanId }, signal: options.signal, headers: options.headers },
  );
  if (body.success !== true) throw new HonuaValidationError("unRegisterReplica did not report success=true");
  options.store?.remove(cleanId);
  return { replicaId: cleanId, unregistered: true };
}
