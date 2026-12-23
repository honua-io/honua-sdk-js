/**
 * Spatial operations on features in memory, with `@turf/turf` as an optional engine.
 * @packageDocumentation
 */

export {
  convexHull,
  lineLengthMeters,
  nearestPoint,
  pointsWithinPolygon,
  simplifyGeometry,
  spatialJoinLocal,
} from "./ops.js";
export { createSpatialEngine, loadTurfSpatialEngine } from "./turf.js";
export type {
  CreateSpatialEngineOptions,
  LineInput,
  LoadTurfSpatialEngineOptions,
  NearestPointResult,
  PointInput,
  PolygonInput,
  SpatialBufferOptions,
  SpatialDissolveOptions,
  SpatialEngine,
  SpatialFeatureInput,
  SpatialJoinAggregation,
  SpatialJoinLocalOptions,
  SpatialSimplifyOptions,
  SpatialVoronoiOptions,
  TurfModuleLike,
} from "./types.js";
