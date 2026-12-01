/**
 * `@honua/sdk-js/scenes` — lean, zero-UI Honua 3D scene discovery and
 * protected-scene asset session client.
 *
 * Wraps Honua Server's `/api/scenes` discovery/resolution routes and scoped
 * protected-asset sessions directly over `HonuaClient`, without pulling Cesium,
 * MapLibre, web components, or UI frameworks.
 *
 * @experimental This entrypoint is not yet covered by the SDK's semver contract
 *   — the surface may change in any minor release prior to `1.0.0`.
 * @module
 */

export {
  createProtectedSceneAssetSession,
  createSceneClient,
  getScene,
  HonuaSceneClient,
  listScenes,
  openScene,
  resolveScene,
  toSceneRequestExecutor,
} from "./client.js";
export type {
  CreateSceneAssetSessionOptions,
  HonuaOpenedScene,
  HonuaSceneClientOptions,
  OpenSceneOptions,
  SceneClientInput,
  SceneHonuaClient,
} from "./client.js";
export {
  normalizeScene,
  normalizeSceneMetadata,
  normalizeSceneResolution,
  normalizeSceneSummary,
  resolveSceneTilesetUrl,
} from "./discovery.js";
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
} from "./discovery.js";
export { HonuaSceneAccessSessionError } from "./access-session.js";
export type {
  CesiumResourceDescriptor,
  CreateProtectedSceneAssetSessionOptions,
  SceneAccessAffordance,
  SceneAccessCredentialTransport,
  SceneAccessEnvelopePayload,
  SceneAccessScope,
  SceneAccessSessionErrorCode,
  SceneAccessSessionSnapshot,
  SceneAccessSessionStatus,
  SceneAssetResourceRequest,
  SceneProtectedAssetSession,
} from "./access-session.js";
export type { SceneCameraState } from "./camera-types.js";
