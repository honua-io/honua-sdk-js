import { HonuaValidationError } from "../errors.js";
import { firstCount } from "../page-signals.js";
import type { EditItemResult } from "../types.js";

export type ReplicaSyncModel = "perReplica" | "perLayer";

export interface ReplicaLayerGeneration {
  readonly id: number;
  readonly serverGen: number;
}

export interface ReplicaLayerSnapshot {
  readonly id: number;
  readonly serverGen?: number;
  readonly features: readonly Record<string, unknown>[];
}

/** What the server or another device changed in one layer since the last download. */
export interface ReplicaLayerChanges {
  readonly id: number;
  /** Features as the server sends them. */
  readonly adds: readonly Record<string, unknown>[];
  readonly updates: readonly Record<string, unknown>[];
  /** Object IDs. */
  readonly deletes: readonly (string | number)[];
  readonly spatialReference?: Readonly<Record<string, unknown>>;
}

export interface ReplicaAddResult extends EditItemResult {
  /** The Global ID that the server gave to the row, which can differ from the uploaded one. */
  readonly globalId?: string;
}

/** The answer to the uploaded `adds` of one layer, in their order. */
export interface ReplicaLayerAddResults {
  readonly id: number;
  readonly adds: readonly ReplicaAddResult[];
}

type ResponseBody = Record<string, unknown>;

function generation(input: unknown): number {
  const value = typeof input === "string" && /^\d+$/.test(input) ? Number(input) : input;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new HonuaValidationError("Replica response requires a non-negative integer serverGen");
  }
  return value;
}

export function validateLayerIds(layers: readonly number[]): void {
  if (
    !layers.length ||
    layers.some((id) => !Number.isSafeInteger(id) || id < 0) ||
    new Set(layers).size !== layers.length
  ) {
    throw new HonuaValidationError("Replica layers must contain distinct non-negative integer IDs");
  }
}

function records(value: unknown, field: string): ResponseBody[] {
  if (!Array.isArray(value) || value.some((row) => !row || typeof row !== "object" || Array.isArray(row))) {
    throw new HonuaValidationError(`Invalid replica ${field}`);
  }
  return value;
}

export function optionalRecords(value: unknown, field: string): ResponseBody[] {
  return value == null ? [] : records(value, field);
}

function readLayers(rows: ResponseBody[], layers: readonly number[]) {
  const expected = new Set(layers);
  const seen = new Set<number>();
  return rows.map((row) => {
    const id = row.id;
    if (
      typeof id !== "number" ||
      !Number.isSafeInteger(id) ||
      id < 0 ||
      seen.has(id) ||
      (expected.size && !expected.has(id))
    ) {
      throw new HonuaValidationError("Replica response contains a duplicate or unexpected layer ID");
    }
    seen.add(id);
    return { id, row };
  });
}

function layerGenerations(value: unknown, layers: readonly number[]): ReplicaLayerGeneration[] {
  const rows = readLayers(records(value, "layerServerGens"), layers);
  if (!rows.length || (layers.length && rows.length !== layers.length)) {
    throw new HonuaValidationError("Incomplete replica layerServerGens");
  }
  return rows.map(({ id, row }) => ({ id, serverGen: generation(row.serverGen) }));
}

/** Where a reply holds each kind of change: a list of its own, and one with the standard name under `features`. */
const CHANGE_LISTS = {
  adds: ["addFeatures", "adds"],
  updates: ["updateFeatures", "updates"],
  deletes: ["deleteIds", "deleteIds"],
} as const;

const incompleteReply = (reason: string): HonuaValidationError =>
  new HonuaValidationError(
    `The replica reply is incomplete: ${reason}. The checkpoint did not move; synchronize again.`,
    { code: "honua.replica.incomplete_reply" },
  );

/** The changes of one kind, or undefined when the layer says nothing about them. */
function changesOf(layer: ResponseBody, kind: keyof typeof CHANGE_LISTS): any[] | undefined {
  const [ownName, standardName] = CHANGE_LISTS[kind];
  const own = layer[ownName];
  const rows = (layer.features as ResponseBody | null | undefined)?.[standardName] ?? own;
  if (Array.isArray(rows) && Array.isArray(own) && rows.length !== own.length)
    throw incompleteReply(`layer ${layer.id} has two lists of ${kind} that differ`);
  const announced = firstCount(layer[kind]);
  if (!Array.isArray(rows) && announced === undefined) return undefined;
  const changes = Array.isArray(rows) ? rows : [];
  if (changes.length >= (announced ?? 0)) return changes;
  throw incompleteReply(`layer ${layer.id} has fewer than ${announced} ${kind}`);
}

/** Changes of each layer, from either form of the reply. The server counts them, so a list that lost some is noticed. */
export function readChanges(value: unknown): ReplicaLayerChanges[] {
  if (value == null) throw incompleteReply("it has no edits");
  return readLayers(records(value, "edits"), []).map(({ id, row }) => {
    const [adds, updates, deletes] = [changesOf(row, "adds"), changesOf(row, "updates"), changesOf(row, "deletes")];
    if (!adds && !updates && !deletes) throw incompleteReply(`layer ${id} has no changes in a known form`);
    const spatialReference = row.spatialReference as ResponseBody | null | undefined;
    return {
      id,
      ...(spatialReference && { spatialReference }),
      adds: adds ?? [],
      updates: updates ?? [],
      deletes: deletes ?? [],
    };
  });
}

/** The IDs that the server gave to uploaded rows. */
export function readAddResults(value: unknown): ReplicaLayerAddResults[] {
  return readLayers(optionalRecords(value, "editResults"), []).map(({ id, row }) => ({
    id,
    adds: optionalRecords(row.addResults, "addResults").map(({ objectId, globalId, success, error }) => ({
      ...(objectId != null ? { id: objectId as number } : {}),
      ...(typeof globalId === "string" ? { globalId } : {}),
      success: success === true,
      ...(error ? { error: String((error as ResponseBody).description ?? "Edit failed") } : {}),
    })),
  }));
}

/** Honua takes a single replicaServerGen acknowledgment even in perLayer mode. */
export const lowestGeneration = (layers?: readonly ReplicaLayerGeneration[]): number | undefined =>
  layers?.length ? Math.min(...layers.map((layer) => layer.serverGen)) : undefined;

export function replicaGenerations(body: ResponseBody, model: ReplicaSyncModel, layers: readonly number[]) {
  if (model === "perReplica") {
    return { serverGen: generation(body.serverGen ?? body.replicaServerGen), layerServerGens: undefined };
  }
  const layerServerGens = layerGenerations(body.layerServerGens, layers);
  return { serverGen: lowestGeneration(layerServerGens) ?? 0, layerServerGens };
}

export function initialLayers(body: ResponseBody, layers: readonly number[]): ReplicaLayerSnapshot[] {
  return readLayers(optionalRecords(body.layers, "layers"), layers).map(({ id, row }) => ({
    id,
    ...(row.serverGen !== undefined ? { serverGen: generation(row.serverGen) } : {}),
    features: records(row.features, "features"),
  }));
}
