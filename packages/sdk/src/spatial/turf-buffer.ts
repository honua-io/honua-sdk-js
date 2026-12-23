import type { Feature, FeatureCollection, Geometry, MultiPolygon, Polygon } from "geojson";
import { HonuaCapabilityNotSupportedError, HonuaValidationError } from "../errors.js";
import { computeGeometryBBox, visitPositions } from "../filter.js";
import { bufferPoint, haversineDistanceMeters } from "../geometry/points.js";
import type { SpatialBufferOptions, TurfModuleLike } from "./types.js";

export function missingTurfCapability(op: string, turfMethod: string): HonuaCapabilityNotSupportedError {
  return new HonuaCapabilityNotSupportedError(
    `spatial.${op} requires @turf/turf (install "@turf/turf" or pass { turf: { ${turfMethod} } } to createSpatialEngine)`,
    "spatial",
    op,
  );
}

function isFeature<G extends Geometry>(value: G | Feature<G>): value is Feature<G> {
  return value.type === "Feature";
}

export function toFeature<G extends Geometry>(value: G | Feature<G>): Feature<G> {
  return isFeature(value) ? value : { type: "Feature", geometry: value, properties: {} };
}

export function isFc(value: unknown): value is FeatureCollection {
  return typeof value === "object" && value !== null && (value as { type?: string }).type === "FeatureCollection";
}

function foldUnionV6(
  fn: (...args: any[]) => any,
  polys: readonly Feature<Polygon | MultiPolygon>[],
): Feature<Polygon | MultiPolygon> | null {
  let acc: Feature<Polygon | MultiPolygon> = polys[0];
  for (let i = 1; i < polys.length; i += 1) {
    const merged = fn(acc, polys[i]);
    if (!merged) return null;
    acc = merged;
  }
  return acc;
}

export function invokeUnionTurfOp(
  fn: (...args: any[]) => any,
  polys: readonly Feature<Polygon | MultiPolygon>[],
): Feature<Polygon | MultiPolygon> | null {
  if (polys.length === 0) return null;
  if (polys.length === 1) return polys[0];
  if (fn.length >= 2) return foldUnionV6(fn, polys);
  const fc: FeatureCollection<Polygon | MultiPolygon> = { type: "FeatureCollection", features: [...polys] };
  if (fn.length === 1) return fn(fc) ?? null;
  try {
    return fn(fc) ?? null;
  } catch {
    return foldUnionV6(fn, polys);
  }
}

/** A buffer is computed in a projection around the middle of the shape, which is true to 1% up to this far from it. */
const MAX_PROJECTED_METERS = 1_500_000;

function requireMeasurable(geometry: Geometry, radiusMeters: number): void {
  const [west, south, east, north] = computeGeometryBBox(geometry) ?? [0, 0, 0, 0];
  const middle = [(west + east) / 2, (south + north) / 2];
  visitPositions(geometry, (position) => {
    if (haversineDistanceMeters(middle, position) + radiusMeters > MAX_PROJECTED_METERS)
      throw new HonuaCapabilityNotSupportedError("buffer of a shape wider than 3000 km", "spatial");
  });
}

export function bufferWithTurf(
  turf: TurfModuleLike | undefined,
  input: Geometry | Feature,
  { radiusMeters, steps }: SpatialBufferOptions,
): Feature<Polygon | MultiPolygon> {
  if (!Number.isFinite(radiusMeters)) throw new HonuaValidationError("`radiusMeters` must be a number");
  const { geometry, properties } = toFeature(input);
  const asFeature = (shape: Polygon | MultiPolygon) =>
    ({ type: "Feature", geometry: shape, properties: { ...properties } }) as const;
  if (geometry.type === "Point") return asFeature(bufferPoint(geometry.coordinates, radiusMeters, steps));
  if (!turf?.buffer) throw missingTurfCapability("buffer", "buffer");
  requireMeasurable(geometry, radiusMeters);

  const stepsOfQuarter = steps === undefined ? {} : { steps: Math.max(2, Math.ceil(steps / 4)) };
  const result: Feature<Polygon | MultiPolygon> | FeatureCollection<Polygon | MultiPolygon> | undefined = turf.buffer(
    toFeature(input),
    radiusMeters / 1000,
    { units: "kilometers", ...stepsOfQuarter },
  );
  if (!result) return asFeature({ type: "Polygon", coordinates: [] });
  if (!isFc(result)) return result;
  if (!turf.union) throw missingTurfCapability("buffer of a collection", "union");
  return asFeature(invokeUnionTurfOp(turf.union, result.features)?.geometry ?? { type: "Polygon", coordinates: [] });
}
