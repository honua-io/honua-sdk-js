/**
 * Workspace-primitive projections over `@honua/sdk-js/scenes` discovery.
 *
 * @experimental
 * @module
 */

import { type HonuaScene, isUsableSceneResourceUrl, resolveSceneTilesetUrl } from "../scenes/discovery.js";
import type { SceneCameraPrimitive, SceneElevationSourcePrimitive, SceneModelLayerPrimitive } from "./primitives.js";
import type { SceneBookmark, SceneLayerState } from "./types.js";

export {
  getScene,
  listScenes,
  normalizeScene,
  normalizeSceneMetadata,
  normalizeSceneResolution,
  normalizeSceneSummary,
  resolveScene,
  resolveSceneTilesetUrl,
  type HonuaScene,
  type HonuaSceneAuth,
  type HonuaSceneEndpoint,
  type HonuaSceneLink,
  type HonuaSceneResolution,
  type SceneDiscoveryRequestExecutor,
  type SceneExtent3D,
  type SceneSemanticContentKind,
  type SceneServingFormat,
  type SceneViewpoint,
} from "../scenes/discovery.js";

/** Build the camera primitive for a scene's suggested initial view, or `undefined` when absent. */
export function sceneCameraPrimitive(scene: HonuaScene): SceneCameraPrimitive | undefined {
  if (!scene.initialCamera) return undefined;
  return { kind: "camera", id: `${scene.sceneId}:camera`, camera: scene.initialCamera, mode: "global" };
}

/** Build the 3D-Tiles model-layer primitive for a scene's root tileset, or `undefined` when absent. */
export function sceneTilesetPrimitive(scene: HonuaScene): SceneModelLayerPrimitive | undefined {
  const uri = resolveSceneTilesetUrl(scene);
  if (!uri) return undefined;
  return {
    kind: "model-layer",
    id: `${scene.sceneId}:tileset`,
    uri,
    format: "3d-tiles",
    ...(scene.title !== undefined ? { title: scene.title } : {}),
  };
}

/** Build the terrain elevation-source primitive for a scene's terrain provider, or `undefined` when absent. */
export function sceneTerrainPrimitive(scene: HonuaScene): SceneElevationSourcePrimitive | undefined {
  if (!isUsableSceneResourceUrl(scene.terrainUrl)) return undefined;
  return {
    kind: "elevation-source",
    id: `${scene.sceneId}:terrain`,
    sourceId: `${scene.sceneId}:terrain`,
    protocol: "quantized-mesh",
    url: scene.terrainUrl.trim(),
  };
}

/** Map a discovered scene onto renderer-neutral runtime primitives. */
export function sceneToRuntimePrimitives(
  scene: HonuaScene,
): Array<SceneCameraPrimitive | SceneElevationSourcePrimitive | SceneModelLayerPrimitive> {
  const primitives: Array<SceneCameraPrimitive | SceneElevationSourcePrimitive | SceneModelLayerPrimitive> = [];
  const camera = sceneCameraPrimitive(scene);
  if (camera) primitives.push(camera);
  const terrain = sceneTerrainPrimitive(scene);
  if (terrain) primitives.push(terrain);
  const tileset = sceneTilesetPrimitive(scene);
  if (tileset) primitives.push(tileset);
  return primitives;
}

/** Build the workspace layer states for a discovered scene. */
export function sceneLayerStates(scene: HonuaScene): SceneLayerState[] {
  const layers: SceneLayerState[] = [];
  if (sceneTilesetPrimitive(scene)) {
    layers.push({ id: `${scene.sceneId}:tileset`, title: scene.title ?? scene.sceneId, visible: true, kind: "tiles" });
  }
  if (sceneTerrainPrimitive(scene)) {
    layers.push({ id: `${scene.sceneId}:terrain`, title: "Terrain", visible: true, kind: "scene" });
  }
  return layers;
}

/** Convert a scene's named viewpoints into workspace {@link SceneBookmark}s. */
export function sceneViewpointBookmarks(scene: HonuaScene): SceneBookmark[] {
  return scene.viewpoints.map((viewpoint) => ({ id: viewpoint.id, label: viewpoint.title, camera: viewpoint.camera }));
}
