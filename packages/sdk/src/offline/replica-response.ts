import { HonuaValidationError } from "../errors.js";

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

type ResponseBody = Record<string, unknown>;

function generation(value: unknown): number {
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

function layerId(row: ResponseBody, remaining: Set<number>): number {
  const id = row.id;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 0 || !remaining.delete(id)) {
    throw new HonuaValidationError("Replica response contains a duplicate or unexpected layer ID");
  }
  return id;
}

function layerGenerations(value: unknown, layers: readonly number[]): ReplicaLayerGeneration[] {
  const rows = records(value, "layerServerGens");
  const remaining = new Set(layers.length ? layers : rows.map((row) => row.id as number));
  const result = rows.map((row) => ({ id: layerId(row, remaining), serverGen: generation(row.serverGen) }));
  if (!result.length || remaining.size) throw new HonuaValidationError("Incomplete replica layerServerGens");
  return result;
}

export function replicaGenerations(body: ResponseBody, model: ReplicaSyncModel, layers: readonly number[]) {
  if (model === "perReplica") return { serverGen: generation(body.serverGen), layerServerGens: undefined };
  const layerServerGens = layerGenerations(body.layerServerGens, layers);
  // Honua takes a single replicaServerGen acknowledgment even in perLayer mode.
  const serverGen = Math.min(...layerServerGens.map((layer) => layer.serverGen));
  return { serverGen, layerServerGens };
}

export function initialLayers(body: ResponseBody, layers: readonly number[]): ReplicaLayerSnapshot[] {
  const remaining = new Set(layers);
  return optionalRecords(body.layers, "layers").map((row) => ({
    id: layerId(row, remaining),
    ...(row.serverGen !== undefined ? { serverGen: generation(row.serverGen) } : {}),
    features: records(row.features, "features"),
  }));
}
