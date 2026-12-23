import { HonuaValidationError } from "../errors.js";
import { firstCount } from "../page-signals.js";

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

const CHANGE_LISTS = [
  ["adds", "addFeatures"],
  ["updates", "updateFeatures"],
  ["deletes", "deleteIds"],
] as const;

/** Changes of each layer. The server counts them, so a list that lost some of them is noticed. */
export function readEdits(value: unknown): ResponseBody[] {
  const edits = optionalRecords(value, "edits");
  for (const layer of edits) {
    for (const [count, list] of CHANGE_LISTS) {
      const announced = firstCount(layer[count]) ?? 0;
      const rows = layer[list];
      if (announced <= (Array.isArray(rows) ? rows.length : 0)) continue;
      throw new HonuaValidationError(
        `The replica reply is incomplete: ${list} of layer ${layer.id} has fewer than ${announced} entries. The checkpoint did not move; synchronize again.`,
        { code: "honua.replica.incomplete_reply" },
      );
    }
  }
  return edits;
}

/** Honua takes a single replicaServerGen acknowledgment even in perLayer mode. */
export const lowestGeneration = (layers?: readonly ReplicaLayerGeneration[]): number | undefined =>
  layers?.length ? Math.min(...layers.map((layer) => layer.serverGen)) : undefined;

export function replicaGenerations(body: ResponseBody, model: ReplicaSyncModel, layers: readonly number[]) {
  if (model === "perReplica") return { serverGen: generation(body.serverGen), layerServerGens: undefined };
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
