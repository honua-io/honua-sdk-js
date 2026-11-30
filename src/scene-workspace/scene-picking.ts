/**
 * Normalized 3D scene picking.
 *
 * Maps raw Cesium `scene.pick` outputs (entities, 3D-Tiles features, point-cloud
 * features, glTF models, or empty hits) onto stable renderer-neutral
 * source/feature/primitive identities with explicit unresolvable diagnostics.
 *
 * @experimental Held back from the beta `@honua/app-platform/scene-workspace`
 *   tier while real-Cesium browser picking fixtures are collected.
 * @module
 */

import type { FeatureId, SourceId } from "../contract/types.js";
import type { FeatureSelectionTarget } from "../exploration/index.js";
import type { SceneAnalysisPosition } from "./analysis-widgets.js";
import { type CesiumSceneLike, resolvePickedFeatureAttributes } from "./cesium-adapter.js";
import { readEntityProperties } from "./entity-properties.js";

/** Normalized target kind produced by {@link normalizeCesiumPick}. */
export type ScenePickTargetKind = "entity" | "3d-tiles-feature" | "point-cloud" | "model" | "unresolvable";

/** Diagnostic explaining why a scene pick could not be resolved or was degraded. */
export interface ScenePickDiagnostic {
  readonly code: "pick-empty" | "pick-unresolvable-primitive" | "pick-missing-identity";
  readonly message: string;
  readonly primitiveType?: string;
}

/** Normalized renderer-neutral pick result. */
export type NormalizedScenePickResult =
  | {
      readonly resolved: true;
      readonly kind: Exclude<ScenePickTargetKind, "unresolvable">;
      readonly sourceId?: SourceId;
      readonly featureId?: FeatureId;
      readonly primitiveId?: string;
      readonly position?: SceneAnalysisPosition;
      readonly attributes: Readonly<Record<string, unknown>>;
      readonly selectionTarget?: FeatureSelectionTarget;
    }
  | {
      readonly resolved: false;
      readonly kind: "unresolvable";
      readonly position?: SceneAnalysisPosition;
      readonly diagnostic: ScenePickDiagnostic;
    };

/** Options for {@link normalizeCesiumPick} and {@link pickNormalizedSceneFeature}. */
export interface NormalizeCesiumPickOptions {
  readonly position?: SceneAnalysisPosition;
  /** Canonical source identity for picks that lack it, including projected Cesium entities. */
  readonly defaultSourceId?: SourceId;
  readonly featureIdFields?: readonly string[];
}

const DEFAULT_FEATURE_ID_FIELDS: readonly string[] = ["objectId", "OBJECTID", "id", "featureId", "fid", "gml_id"];
const HONUA_ENTITY_ID_RE = /^honua-[^:]+:(n|s):(.*)$/;

/**
 * Normalize any raw Cesium `scene.pick(...)` result into a stable,
 * renderer-neutral pick outcome with source/feature identity, attributes, and
 * explicit unresolvable diagnostics. Pure.
 */
export function normalizeCesiumPick(
  picked: unknown,
  options: NormalizeCesiumPickOptions = {},
): NormalizedScenePickResult {
  if (picked === null || picked === undefined) {
    return unresolvable("pick-empty", "Scene pick did not intersect any renderable feature.", options);
  }
  if (typeof picked !== "object") {
    return unresolvable("pick-unresolvable-primitive", "Scene pick returned a non-object value.", {
      position: options.position,
      primitiveType: typeof picked,
    });
  }

  const featureAttributes = resolvePickedFeatureAttributes(picked);
  if (featureAttributes !== undefined) {
    return normalizeTilesetOrPointCloudPick(picked as Record<string, unknown>, featureAttributes, options);
  }

  const record = picked as Record<string, unknown>;
  const entityCandidate = record.id;
  if (
    entityCandidate &&
    typeof entityCandidate === "object" &&
    typeof (entityCandidate as { id?: unknown }).id === "string"
  ) {
    return normalizeEntityPick(entityCandidate as Record<string, unknown>, options);
  }

  if (typeof record.id === "string" || (record.primitive && typeof record.primitive === "object")) {
    return normalizeModelPick(record, options);
  }

  return unresolvable(
    "pick-unresolvable-primitive",
    "Picked Cesium object does not expose a Honua entity, model, or 3D-Tiles feature contract.",
    { position: options.position, primitiveType: record.constructor?.name },
  );
}

/**
 * Pick at a screen coordinate on a Cesium scene and return a normalized
 * renderer-neutral {@link NormalizedScenePickResult}.
 */
export function pickNormalizedSceneFeature(
  scene: CesiumSceneLike,
  windowPosition: unknown,
  options: NormalizeCesiumPickOptions = {},
): NormalizedScenePickResult {
  if (typeof scene.pick !== "function") {
    return unresolvable("pick-unresolvable-primitive", "Attached Cesium scene does not expose pick().", options);
  }
  return normalizeCesiumPick(scene.pick(windowPosition), options);
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function normalizeTilesetOrPointCloudPick(
  picked: Record<string, unknown>,
  attributes: Record<string, unknown>,
  options: NormalizeCesiumPickOptions,
): NormalizedScenePickResult {
  const isPointCloud =
    picked.constructor?.name?.toLowerCase().includes("pointcloud") === true ||
    typeof picked.pointId === "number" ||
    "classification" in attributes ||
    "Classification" in attributes;
  const kind = isPointCloud ? "point-cloud" : "3d-tiles-feature";
  const primitiveId = readPrimitiveId(picked.tileset) ?? readPrimitiveId(picked.primitive);
  const sourceId = options.defaultSourceId ?? primitiveId;
  const featureId = findFeatureId(attributes, options.featureIdFields ?? DEFAULT_FEATURE_ID_FIELDS);
  const selectionTarget = sourceId !== undefined && featureId !== undefined ? { sourceId, id: featureId } : undefined;
  return {
    resolved: true,
    kind,
    ...(sourceId !== undefined ? { sourceId } : {}),
    ...(featureId !== undefined ? { featureId } : {}),
    ...(primitiveId !== undefined ? { primitiveId } : {}),
    ...(options.position ? { position: options.position } : {}),
    attributes: Object.freeze({ ...attributes }),
    ...(selectionTarget ? { selectionTarget } : {}),
  };
}

function normalizeEntityPick(
  entity: Record<string, unknown>,
  options: NormalizeCesiumPickOptions,
): NormalizedScenePickResult {
  const entityId = entity.id as string;
  const projectedFeatureId = parseProjectedFeatureId(entityId);
  const attributes = readEntityProperties(entity.properties);
  const sourceId = options.defaultSourceId;
  const featureId =
    projectedFeatureId ?? findFeatureId(attributes, options.featureIdFields ?? DEFAULT_FEATURE_ID_FIELDS) ?? entityId;
  const selectionTarget = sourceId !== undefined ? { sourceId, id: featureId } : undefined;
  return {
    resolved: true,
    kind: "entity",
    ...(sourceId !== undefined ? { sourceId } : {}),
    featureId,
    primitiveId: entityId,
    ...(options.position ? { position: options.position } : {}),
    attributes: Object.freeze(attributes),
    ...(selectionTarget ? { selectionTarget } : {}),
  };
}

function normalizeModelPick(
  record: Record<string, unknown>,
  options: NormalizeCesiumPickOptions,
): NormalizedScenePickResult {
  const primitiveId = typeof record.id === "string" ? record.id : readPrimitiveId(record.primitive);
  if (!primitiveId) {
    return unresolvable("pick-missing-identity", "Picked model primitive carries no stable identifier.", {
      position: options.position,
      primitiveType: record.primitive?.constructor?.name,
    });
  }
  const sourceId = options.defaultSourceId;
  const node = record.node && typeof record.node === "object" ? (record.node as Record<string, unknown>) : undefined;
  const attributes: Record<string, unknown> = {
    ...(typeof node?.name === "string" ? { nodeName: node.name } : {}),
    ...(typeof record.mesh === "object" && record.mesh && typeof (record.mesh as { name?: unknown }).name === "string"
      ? { meshName: (record.mesh as { name: string }).name }
      : {}),
  };
  return {
    resolved: true,
    kind: "model",
    ...(sourceId !== undefined ? { sourceId } : {}),
    featureId: primitiveId,
    primitiveId,
    ...(options.position ? { position: options.position } : {}),
    attributes: Object.freeze(attributes),
    ...(sourceId !== undefined ? { selectionTarget: { sourceId, id: primitiveId } } : {}),
  };
}

function parseProjectedFeatureId(id: string): FeatureId | undefined {
  const match = HONUA_ENTITY_ID_RE.exec(id);
  if (!match) return undefined;
  const [, kind, encoded] = match;
  try {
    const decoded = decodeURIComponent(encoded!);
    return kind === "n" && Number.isFinite(Number(decoded)) ? Number(decoded) : decoded;
  } catch {
    return undefined;
  }
}

function readPrimitiveId(candidate: unknown): string | undefined {
  if (!candidate || typeof candidate !== "object") return undefined;
  const record = candidate as Record<string, unknown>;
  if (typeof record.id === "string" && record.id.trim() !== "") return record.id.trim();
  if (typeof record.url === "string" && record.url.trim() !== "") return record.url.trim();
  return undefined;
}

function findFeatureId(
  attributes: Readonly<Record<string, unknown>>,
  fields: readonly string[],
): FeatureId | undefined {
  for (const field of fields) {
    const value = attributes[field];
    if (typeof value === "string" && value.trim() !== "") return value;
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return undefined;
}

function unresolvable(
  code: ScenePickDiagnostic["code"],
  message: string,
  { position, primitiveType }: { position?: SceneAnalysisPosition | undefined; primitiveType?: string | undefined },
): NormalizedScenePickResult {
  return {
    resolved: false,
    kind: "unresolvable",
    ...(position ? { position } : {}),
    diagnostic: { code, message, ...(primitiveType ? { primitiveType } : {}) },
  };
}
