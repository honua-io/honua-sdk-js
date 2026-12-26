import { HonuaValidationError } from "../errors.js";
import type { ReplicaLayerEdits } from "./replica-store.js";

export interface ReplicaConflict {
  readonly layerId: number;
  readonly objectId: string | number;
  readonly globalId?: string;
  readonly reason?: string;
  readonly serverFeature?: Readonly<Record<string, unknown>>;
  readonly clientFeature?: Readonly<Record<string, unknown>>;
  readonly differingFields: readonly string[];
  readonly raw: Readonly<Record<string, unknown>>;
}

export type ReplicaConflictResolution =
  | { readonly strategy: "keepServer" }
  | { readonly strategy: "keepClient" }
  | {
      readonly strategy: "merge";
      readonly attributes: Readonly<Record<string, unknown>>;
      readonly geometry?: unknown;
    };

export interface ResolvedReplicaConflict {
  readonly layerId: number;
  readonly objectId: string | number;
  readonly kept: "server" | "client" | "merged";
  /** Present when the client must upload a winning or merged feature during the next sync. */
  readonly edits?: ReplicaLayerEdits;
  readonly feature?: Readonly<Record<string, unknown>>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const stableValue = (value: unknown): string =>
  JSON.stringify(value, (_key, item) => (typeof item === "bigint" ? `${item}` : item));

function attributesOf(feature: Readonly<Record<string, unknown>> | undefined): Readonly<Record<string, unknown>> {
  if (!feature) return {};
  if (isRecord(feature.attributes)) return feature.attributes;
  if (isRecord(feature.properties)) return feature.properties;
  return {};
}

function differingFieldNames(
  serverFeature: Readonly<Record<string, unknown>> | undefined,
  clientFeature: Readonly<Record<string, unknown>> | undefined,
): string[] {
  const left = attributesOf(serverFeature);
  const right = attributesOf(clientFeature);
  const names = new Set([...Object.keys(left), ...Object.keys(right)]);
  return [...names].filter((name) => stableValue(left[name]) !== stableValue(right[name])).sort();
}

function readObjectId(raw: Record<string, unknown>, feature?: Record<string, unknown>): string | number {
  const attrs = attributesOf(feature);
  const candidate = raw.objectId ?? raw.OBJECTID ?? raw.id ?? attrs.OBJECTID ?? attrs.objectId ?? feature?.id;
  if (typeof candidate === "number" && Number.isFinite(candidate)) return candidate;
  if (typeof candidate === "string" && candidate.trim().length > 0) return candidate;
  throw new HonuaValidationError("Replica conflict entry is missing an objectId");
}

function readLayerId(raw: Record<string, unknown>): number {
  const candidate = raw.layerId ?? raw.layer;
  const parsed =
    typeof candidate === "number"
      ? candidate
      : typeof candidate === "string" && candidate.trim().length > 0
        ? Number(candidate)
        : Number.NaN;
  if (Number.isSafeInteger(parsed) && parsed >= 0) return parsed;
  throw new HonuaValidationError("Replica conflict entry is missing a valid non-negative layerId");
}

/** Normalize raw `syncReplica().conflicts` records into structured review entries with differing field names. */
export function reviewReplicaConflicts(conflicts: readonly Record<string, unknown>[]): readonly ReplicaConflict[] {
  return conflicts.map((raw) => {
    const serverFeature = isRecord(raw.serverFeature)
      ? raw.serverFeature
      : isRecord(raw.server)
        ? raw.server
        : undefined;
    const clientFeature = isRecord(raw.clientFeature)
      ? raw.clientFeature
      : isRecord(raw.client)
        ? raw.client
        : undefined;
    const layerId = readLayerId(raw);
    const objectId = readObjectId(raw, serverFeature ?? clientFeature);
    const globalId = typeof raw.globalId === "string" ? raw.globalId : undefined;
    const reason =
      typeof raw.reason === "string" ? raw.reason : typeof raw.message === "string" ? raw.message : undefined;
    return {
      layerId,
      objectId,
      ...(globalId ? { globalId } : {}),
      ...(reason ? { reason } : {}),
      ...(serverFeature ? { serverFeature } : {}),
      ...(clientFeature ? { clientFeature } : {}),
      differingFields: differingFieldNames(serverFeature, clientFeature),
      raw,
    };
  });
}

function buildMergedFeature(
  conflict: ReplicaConflict,
  resolution: Extract<ReplicaConflictResolution, { readonly strategy: "merge" }>,
): Record<string, unknown> {
  const base = conflict.serverFeature ?? conflict.clientFeature ?? {};
  const usesProperties = isRecord(base.properties) && !isRecord(base.attributes);
  const mergedAttrs = { ...attributesOf(base), ...resolution.attributes };
  const merged: Record<string, unknown> = usesProperties
    ? { ...base, id: base.id ?? conflict.objectId, properties: mergedAttrs }
    : { ...base, attributes: { OBJECTID: conflict.objectId, ...mergedAttrs } };
  if (resolution.geometry !== undefined) merged.geometry = resolution.geometry;
  return merged;
}

/** Turn a caller's manual conflict decision into either no upload (`keepServer`) or ready-to-sync `ReplicaLayerEdits`. */
export function resolveReplicaConflict(
  conflict: ReplicaConflict,
  resolution: ReplicaConflictResolution,
): ResolvedReplicaConflict {
  if (resolution.strategy === "keepServer") {
    return {
      layerId: conflict.layerId,
      objectId: conflict.objectId,
      kept: "server",
      ...(conflict.serverFeature ? { feature: conflict.serverFeature } : {}),
    };
  }
  if (resolution.strategy === "keepClient") {
    if (!conflict.clientFeature) {
      throw new HonuaValidationError("Cannot keepClient on a conflict without a clientFeature");
    }
    return {
      layerId: conflict.layerId,
      objectId: conflict.objectId,
      kept: "client",
      feature: conflict.clientFeature,
      edits: { id: conflict.layerId, updates: [conflict.clientFeature] },
    };
  }
  const merged = buildMergedFeature(conflict, resolution);
  return {
    layerId: conflict.layerId,
    objectId: conflict.objectId,
    kept: "merged",
    feature: merged,
    edits: { id: conflict.layerId, updates: [merged] },
  };
}
