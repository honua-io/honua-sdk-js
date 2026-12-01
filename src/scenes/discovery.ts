/**
 * HTTP scene discovery for `@honua/sdk-js/scenes` (decoupled from `@honua/app-platform/scene-workspace`).
 *
 * @module
 */

import {
  asRecord,
  isUsableSceneResourceUrl,
  normalizeScene,
  normalizeSceneMetadata,
  normalizeSceneResolution,
  normalizeSceneSummary,
  resolveSceneTilesetUrl,
} from "./discovery-parse.js";
import type { HonuaScene, HonuaSceneResolution, SceneDiscoveryRequestExecutor } from "./discovery-types.js";

export {
  isUsableSceneResourceUrl,
  normalizeScene,
  normalizeSceneMetadata,
  normalizeSceneResolution,
  normalizeSceneSummary,
  resolveSceneTilesetUrl,
};
export type {
  HonuaScene,
  HonuaSceneAuth,
  HonuaSceneEndpoint,
  HonuaSceneLink,
  HonuaSceneResolution,
  SceneDiscoveryRequestExecutor,
  SceneExtent3D,
  SceneSemanticContentKind,
  SceneServingFormat,
  SceneViewpoint,
} from "./discovery-types.js";

const SCENES_BASE_PATH = "/api/scenes";

/** List the catalog of available 3D scenes from `GET /api/scenes`. */
export async function listScenes(execute: SceneDiscoveryRequestExecutor, signal?: AbortSignal): Promise<HonuaScene[]> {
  const raw = await execute<unknown>("GET", SCENES_BASE_PATH, undefined, signal);
  const record = asRecord(raw, "Scene list response must be a JSON object.");
  if (!Array.isArray(record.scenes)) {
    throw new Error("Scene list response must contain a scenes array.");
  }
  return record.scenes.map((item) => normalizeSceneSummary(item));
}

/** Fetch a single scene's metadata from `GET /api/scenes/{sceneId}`. */
export async function getScene(
  execute: SceneDiscoveryRequestExecutor,
  sceneId: string,
  signal?: AbortSignal,
): Promise<HonuaScene> {
  if (typeof sceneId !== "string" || sceneId.trim() === "") {
    throw new Error("getScene requires a non-empty sceneId.");
  }
  const raw = await execute<unknown>(
    "GET",
    `${SCENES_BASE_PATH}/${encodeURIComponent(sceneId.trim())}`,
    undefined,
    signal,
  );
  return normalizeSceneMetadata(raw);
}

/** Resolve a scene's runtime endpoints from `GET /api/scenes/{sceneId}/resolve`. */
export async function resolveScene(
  execute: SceneDiscoveryRequestExecutor,
  sceneId: string,
  signal?: AbortSignal,
): Promise<HonuaSceneResolution> {
  if (typeof sceneId !== "string" || sceneId.trim() === "") {
    throw new Error("resolveScene requires a non-empty sceneId.");
  }
  const raw = await execute<unknown>(
    "GET",
    `${SCENES_BASE_PATH}/${encodeURIComponent(sceneId.trim())}/resolve`,
    undefined,
    signal,
  );
  return normalizeSceneResolution(raw);
}
