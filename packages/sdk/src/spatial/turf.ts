import type {
  Feature,
  FeatureCollection,
  Geometry,
  LineString,
  MultiLineString,
  MultiPolygon,
  Point,
  Polygon,
} from "geojson";
import { findLibrary, loadLibrary } from "../optional-peer.js";
import {
  lineLengthMeters,
  nearestPoint,
  convexHull as pureConvexHull,
  pointsWithinPolygon as purePointsWithinPolygon,
  simplifyGeometry,
  spatialJoinLocal,
} from "./ops.js";
import { bufferWithTurf, invokeUnionTurfOp, isFc, missingTurfCapability, toFeature } from "./turf-buffer.js";
import type {
  CreateSpatialEngineOptions,
  LineInput,
  LoadTurfSpatialEngineOptions,
  PointInput,
  PolygonInput,
  SpatialDissolveOptions,
  SpatialEngine,
  SpatialFeatureInput,
  SpatialSimplifyOptions,
  SpatialVoronoiOptions,
  TurfModuleLike,
} from "./types.js";

function toPolygonFeatures(
  input: readonly PolygonInput[] | FeatureCollection<Polygon | MultiPolygon>,
): Feature<Polygon | MultiPolygon>[] {
  const list: readonly PolygonInput[] = isFc(input) ? input.features : input;
  return list.map((item) => toFeature<Polygon | MultiPolygon>(item));
}

function toPointFeature(input: PointInput): Feature<Point> {
  if (Array.isArray(input)) {
    return { type: "Feature", geometry: { type: "Point", coordinates: [...input] }, properties: {} };
  }
  return toFeature<Point>(input as Point | Feature<Point>);
}

function toFeatureCollection(input: SpatialFeatureInput): FeatureCollection {
  if (isFc(input)) return input;
  return {
    type: "FeatureCollection",
    features: input.map((item) =>
      item.type === "Feature" ? item : { type: "Feature", geometry: item, properties: {} },
    ),
  };
}

function invokeBinaryTurfOp(
  fn: (...args: any[]) => any,
  a: Feature<Polygon | MultiPolygon>,
  b: Feature<Polygon | MultiPolygon>,
): Feature<Polygon | MultiPolygon> | null {
  const fc: FeatureCollection<Polygon | MultiPolygon> = { type: "FeatureCollection", features: [a, b] };
  if (fn.length >= 2) return fn(a, b) ?? null;
  if (fn.length === 1) return fn(fc) ?? null;
  try {
    return fn(fc) ?? null;
  } catch {
    return fn(a, b) ?? null;
  }
}

function runSimplify<G extends Geometry>(
  turf: TurfModuleLike | undefined,
  geometry: G,
  options: SpatialSimplifyOptions,
): G {
  if (turf?.simplify) {
    const res = turf.simplify(
      { type: "Feature", geometry, properties: {} },
      { tolerance: options.tolerance, highQuality: options.highQuality ?? false },
    );
    return (res?.type === "Feature" ? res.geometry : res) as G;
  }
  return simplifyGeometry(geometry, options.tolerance);
}

function runDissolve(
  turf: TurfModuleLike | undefined,
  features: readonly (Feature<Polygon> | Polygon)[] | FeatureCollection<Polygon>,
  options?: SpatialDissolveOptions,
): FeatureCollection<Polygon> {
  if (!turf?.dissolve) throw missingTurfCapability("dissolve", "dissolve");
  const list: readonly (Feature<Polygon> | Polygon)[] = isFc(features) ? features.features : features;
  const fc: FeatureCollection<Polygon> = {
    type: "FeatureCollection",
    features: list.map((item) => toFeature<Polygon>(item)),
  };
  return turf.dissolve(fc, options);
}

function runVoronoi(
  turf: TurfModuleLike | undefined,
  points: readonly (Feature<Point> | Point)[] | FeatureCollection<Point>,
  options?: SpatialVoronoiOptions,
): FeatureCollection<Polygon> {
  if (!turf?.voronoi) throw missingTurfCapability("voronoi", "voronoi");
  const list: readonly (Feature<Point> | Point)[] = isFc(points) ? points.features : points;
  const fc: FeatureCollection<Point> = {
    type: "FeatureCollection",
    features: list.map((item) => toFeature<Point>(item)),
  };
  return turf.voronoi(fc, options);
}

function runNearestPointOnLine(
  turf: TurfModuleLike | undefined,
  line: LineInput,
  point: PointInput,
): Feature<Point, Record<string, unknown>> {
  if (!turf?.nearestPointOnLine) throw missingTurfCapability("nearestPointOnLine", "nearestPointOnLine");
  return turf.nearestPointOnLine(toFeature<LineString | MultiLineString>(line), toPointFeature(point), {
    units: "kilometers",
  });
}

function runPointsWithinPolygon<P extends Record<string, unknown>>(
  turf: TurfModuleLike | undefined,
  points: readonly Feature<Point, P>[] | FeatureCollection<Point, P>,
  mask: PolygonInput,
): Feature<Point, P>[] {
  if (turf?.pointsWithinPolygon) {
    const ptList: readonly Feature<Point, P>[] = isFc(points) ? (points.features as Feature<Point, P>[]) : points;
    const ptFc: FeatureCollection<Point, P> = { type: "FeatureCollection", features: [...ptList] };
    const maskFc: FeatureCollection<Polygon | MultiPolygon> = {
      type: "FeatureCollection",
      features: [toFeature<Polygon | MultiPolygon>(mask)],
    };
    return turf.pointsWithinPolygon(ptFc, maskFc).features as Feature<Point, P>[];
  }
  return purePointsWithinPolygon(points, mask);
}

/**
 * Create a synchronous spatial engine backed by zero-dependency pure-TS operations,
 * optionally enhanced with `@turf/turf` (v6 or v7) or a modular `@turf/*` kit.
 */
export function createSpatialEngine(options: CreateSpatialEngineOptions = {}): SpatialEngine {
  const turf = options.turf;
  return {
    buffer: (input, opts) => bufferWithTurf(turf, input, opts),
    union: (features) => {
      if (!turf?.union) throw missingTurfCapability("union", "union");
      return invokeUnionTurfOp(turf.union, toPolygonFeatures(features));
    },
    intersection: (a, b) => {
      if (!turf?.intersect) throw missingTurfCapability("intersection", "intersect");
      return invokeBinaryTurfOp(turf.intersect, toFeature(a), toFeature(b));
    },
    difference: (a, b) => {
      if (!turf?.difference) throw missingTurfCapability("difference", "difference");
      return invokeBinaryTurfOp(turf.difference, toFeature(a), toFeature(b));
    },
    dissolve: (features, opts) => runDissolve(turf, features, opts),
    voronoi: (points, opts) => runVoronoi(turf, points, opts),
    nearestPointOnLine: (line, point) => runNearestPointOnLine(turf, line, point),
    simplify: (geometry, opts) => runSimplify(turf, geometry, opts),
    convexHull: (input) =>
      turf?.convex ? (turf.convex(toFeatureCollection(input))?.geometry ?? null) : pureConvexHull(input),
    pointsWithinPolygon: (points, mask) => runPointsWithinPolygon(turf, points, mask),
    spatialJoin: (targets, joinFeatures, opts) => spatialJoinLocal(targets, joinFeatures, opts),
    lineLengthMeters,
    nearestPoint,
  };
}

/**
 * Asynchronously create a Turf-backed spatial engine using an injected `turf` kit
 * or dynamically importing the optional `@turf/turf` peer dependency.
 */
export async function loadTurfSpatialEngine(options: LoadTurfSpatialEngineOptions = {}): Promise<SpatialEngine> {
  if (options.turf) return createSpatialEngine({ turf: options.turf });
  if (options.fallback && !(await findLibrary("@turf/turf"))) return createSpatialEngine();
  const library = await loadLibrary<TurfModuleLike & { readonly default?: TurfModuleLike }>("@turf/turf", {
    protocol: "spatial",
  });
  return createSpatialEngine({ turf: library.default ?? library });
}
