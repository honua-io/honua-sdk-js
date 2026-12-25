import { HonuaValidationError } from "../errors.js";
import { clientTransport, trimTrailingSlashes } from "../http.js";
import { moreRowsRemain } from "../page-signals.js";
import type { HonuaClient } from "../types.js";
import { requireOwnStore } from "./owner.js";
import {
  type ReplicaLayerAddResults,
  type ReplicaLayerChanges,
  type ReplicaLayerGeneration,
  type ReplicaLayerSnapshot,
  type ReplicaSyncModel,
  initialLayers,
  lowestGeneration,
  optionalRecords,
  readAddResults,
  readChanges,
  replicaGenerations,
  validateLayerIds,
} from "./replica-response.js";
import type { ReplicaCheckpoint, ReplicaStore, ReplicaSyncDirection } from "./replica-store.js";
import { type ReplicaUploadOptions, resolveUpload, withUploadLock } from "./replica-upload.js";

export { createReplicaStore } from "./replica-store.js";
export type {
  PendingReplicaUpload,
  ReplicaCheckpoint,
  ReplicaLayerEdits,
  ReplicaPosition,
  ReplicaStore,
  ReplicaStoreOptions,
  ReplicaSyncDirection,
} from "./replica-store.js";
export type {
  ReplicaAddResult,
  ReplicaLayerAddResults,
  ReplicaLayerChanges,
  ReplicaLayerGeneration,
  ReplicaLayerSnapshot,
  ReplicaSyncModel,
} from "./replica-response.js";

export interface CreateReplicaResult extends ReplicaCheckpoint {
  readonly initialLayers: readonly ReplicaLayerSnapshot[];
  readonly exceededTransferLimit: boolean;
}

export interface CreateReplicaOptions {
  /** Apply the initial features before the checkpoint is saved. */
  readonly onDownload?: (result: CreateReplicaResult) => void | Promise<void>;
  readonly replicaName: string;
  readonly layers: readonly number[];
  readonly syncModel?: ReplicaSyncModel;
  readonly restBasePath?: string;
  readonly store?: ReplicaStore;
  readonly signal?: AbortSignal;
}

export interface SyncReplicaOptions extends ReplicaUploadOptions {
  /**
   * Apply downloaded edits before the checkpoint is saved. After a shortened reply the checkpoint keeps its
   * generation and stores where the next request continues.
   */
  readonly onDownload?: (result: SyncReplicaResult) => void | Promise<void>;
  readonly replicaId: string;
  readonly replicaServerGen?: number;
  /** Generation held for each layer of a `perLayer` replica. Defaults to the stored checkpoint. */
  readonly layerServerGens?: readonly ReplicaLayerGeneration[];
  readonly restBasePath?: string;
  readonly signal?: AbortSignal;
}

export interface SyncReplicaResult {
  readonly layerServerGens?: readonly ReplicaLayerGeneration[];
  readonly exceededTransferLimit: boolean;
  readonly fullResyncRequired: boolean;
  /** Why the stored checkpoint did not move: the reply needs `onDownload` to confirm it was applied. */
  readonly checkpointHeld?: "more_changes_remain" | "full_resync_required";
  readonly replicaId: string;
  readonly serverGen: number;
  readonly direction: ReplicaSyncDirection;
  /** Downloaded changes. */
  readonly edits: readonly ReplicaLayerChanges[];
  /** The IDs of the uploaded `adds`. A replica does not download its own uploads, so no later sync names them. */
  readonly addResults: readonly ReplicaLayerAddResults[];
  /** Key that the upload was sent with. Absent when the server recognises a repeat by its content. */
  readonly idempotencyKey?: string;
  readonly conflicts: readonly Record<string, unknown>[];
  readonly syncedAt: string;
}

export interface UnregisterReplicaOptions {
  readonly replicaId?: string;
  readonly restBasePath?: string;
  readonly store?: ReplicaStore;
  readonly signal?: AbortSignal;
}

async function postReplicaJson<T extends Record<string, unknown>>(
  client: HonuaClient,
  path: string,
  request: {
    readonly payload: Record<string, unknown>;
    readonly signal?: AbortSignal;
    readonly headers?: Readonly<Record<string, string>>;
  },
): Promise<T> {
  return clientTransport(client).json<T>(path, {
    method: "POST",
    retries: 0,
    headers: { "Content-Type": "application/json", ...request.headers },
    body: JSON.stringify({ ...request.payload, f: "json" }),
    signal: request.signal,
  });
}

function replicaPath(serviceId: string, operation: string, restBasePath = "/rest"): string {
  const cleanService = serviceId.trim();
  if (!cleanService) throw new HonuaValidationError("serviceId must be a non-empty string");
  const encoded = cleanService.split("/").map(encodeURIComponent).join("/");
  const service = `${trimTrailingSlashes(restBasePath)}/services/${encoded}/FeatureServer`;
  return service + operation;
}

/** Register a disconnected replica on Honua Server (`POST .../FeatureServer/createReplica`) and save its checkpoint. */
export async function createReplica(
  client: HonuaClient,
  serviceId: string,
  options: CreateReplicaOptions,
): Promise<CreateReplicaResult> {
  const replicaName = options.replicaName.trim();
  if (!replicaName) throw new HonuaValidationError("replicaName must be a non-empty string");
  const layers = [...options.layers];
  validateLayerIds(layers);
  requireOwnStore(client, options.store);

  const syncModel = options.syncModel ?? "perReplica";
  const body = await postReplicaJson<Record<string, unknown>>(
    client,
    replicaPath(serviceId, "/createReplica", options.restBasePath),
    {
      payload: { replicaName, layers: layers.join(","), syncModel },
      signal: options.signal,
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
    exceededTransferLimit: moreRowsRemain(body),
    createdAt: new Date().toISOString(),
  };
  const result = { ...checkpoint, initialLayers: initialLayers(body, layers) };
  await options.onDownload?.(result);
  options.store?.save(checkpoint);
  return result;
}

/** Keep the generation of the last complete download, and note how far the applied pages reach. */
const unfinishedDownload = (
  { serverGen, layerServerGens }: ReplicaCheckpoint,
  result: SyncReplicaResult,
): Partial<ReplicaCheckpoint> => ({
  serverGen,
  layerServerGens,
  resumeFrom: { serverGen: result.serverGen, layerServerGens: result.layerServerGens },
});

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
    exceededTransferLimit: result.exceededTransferLimit,
    ...(existing && result.exceededTransferLimit ? unfinishedDownload(existing, result) : {}),
    createdAt: existing?.createdAt ?? syncedAt,
    lastSyncedAt: syncedAt,
  };
}

function heldGenerations(options: SyncReplicaOptions, existing?: ReplicaCheckpoint | null) {
  const held = existing?.resumeFrom ?? existing;
  const { layerServerGens = options.replicaServerGen === undefined ? held?.layerServerGens : undefined } = options;
  const replicaServerGen = options.replicaServerGen ?? lowestGeneration(layerServerGens) ?? held?.serverGen;
  return {
    ...(replicaServerGen !== undefined ? { replicaServerGen } : {}),
    ...(layerServerGens?.length ? { layerServerGens: JSON.stringify(layerServerGens) } : {}),
  };
}

function heldReason(result: SyncReplicaResult): SyncReplicaResult["checkpointHeld"] {
  if (result.fullResyncRequired) return "full_resync_required";
  return result.exceededTransferLimit ? "more_changes_remain" : undefined;
}

async function saveDownload(
  result: SyncReplicaResult,
  options: SyncReplicaOptions,
  advanced: ReplicaCheckpoint,
): Promise<SyncReplicaResult> {
  const checkpointHeld = options.onDownload ? undefined : heldReason(result);
  if (checkpointHeld) return { ...result, checkpointHeld };
  await options.onDownload?.(result);
  const pendingUpload = options.store?.get(result.replicaId)?.pendingUpload;
  options.store?.save({ ...advanced, pendingUpload });
  return result;
}

function readSyncReply(
  body: Record<string, unknown>,
  direction: ReplicaSyncDirection,
  existing?: ReplicaCheckpoint | null,
): Omit<SyncReplicaResult, "replicaId" | "direction" | "idempotencyKey"> {
  const model = existing?.syncModel ?? (body.layerServerGens != null ? "perLayer" : "perReplica");
  return {
    ...replicaGenerations(body, model, existing?.layers ?? []),
    edits: direction === "upload" ? [] : readChanges(body.edits),
    addResults: readAddResults(body.editResults),
    conflicts: optionalRecords(body.conflicts, "conflicts"),
    exceededTransferLimit: moreRowsRemain(body),
    fullResyncRequired: body.fullResyncRequired === true,
    syncedAt: new Date().toISOString(),
  };
}

async function exchangeEdits(client: HonuaClient, path: string, options: SyncReplicaOptions) {
  const replicaId = options.replicaId.trim();
  const existing = options.store?.get(replicaId);
  const { upload, headers, payload, confirm } = resolveUpload(options, existing);
  const direction = upload?.direction ?? options.direction ?? "bidirectional";
  const send = () =>
    postReplicaJson<Record<string, unknown>>(client, path, {
      payload: {
        replicaID: replicaId,
        syncDirection: direction,
        ...heldGenerations(options, existing),
        ...payload,
      },
      signal: options.signal,
      headers,
    });
  const reply = await confirm(send, (body) => readSyncReply(body, direction, existing));
  const { idempotencyKey } = upload ?? {};
  return { existing, result: { replicaId, direction, ...(idempotencyKey && { idempotencyKey }), ...reply } };
}

/** Exchange delta edits with Honua Server (`POST .../FeatureServer/synchronizeReplica`) and advance the checkpoint cursor. */
export async function syncReplica(
  client: HonuaClient,
  serviceId: string,
  options: SyncReplicaOptions,
): Promise<SyncReplicaResult> {
  const replicaId = options.replicaId.trim();
  if (!replicaId) throw new HonuaValidationError("replicaId must be a non-empty string");
  requireOwnStore(client, options.store);
  const exchange = () =>
    exchangeEdits(client, replicaPath(serviceId, "/synchronizeReplica", options.restBasePath), options);
  const { existing, result } = await (options.direction === "download"
    ? exchange()
    : withUploadLock(replicaId, exchange));
  // An upload can echo a newer server generation even if a previous download failed locally.
  if (result.direction === "upload") return result;
  return saveDownload(result, options, syncedCheckpoint(serviceId, existing, result));
}

/** Unregister a replica on Honua Server (`POST .../FeatureServer/unRegisterReplica`) and remove its local checkpoint. */
export async function unregisterReplica(
  client: HonuaClient,
  serviceId: string,
  replicaOrOptions: string | (UnregisterReplicaOptions & { readonly replicaId: string }),
): Promise<{ readonly replicaId: string; readonly unregistered: boolean }> {
  const options: UnregisterReplicaOptions = typeof replicaOrOptions === "string" ? {} : replicaOrOptions;
  const cleanId = (typeof replicaOrOptions === "string" ? replicaOrOptions : replicaOrOptions.replicaId).trim();
  if (!cleanId) throw new HonuaValidationError("replicaId must be a non-empty string");
  requireOwnStore(client, options.store);

  const body = await postReplicaJson<Record<string, unknown>>(
    client,
    replicaPath(serviceId, "/unRegisterReplica", options.restBasePath),
    { payload: { replicaID: cleanId }, signal: options.signal },
  );
  if (body.success !== true) throw new HonuaValidationError("unRegisterReplica did not report success=true");
  options.store?.remove(cleanId);
  return { replicaId: cleanId, unregistered: true };
}
