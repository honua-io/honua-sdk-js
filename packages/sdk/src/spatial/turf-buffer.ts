import type { BBox, Feature, FeatureCollection, Geometry, MultiPolygon, Polygon } from "geojson";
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

function requireMeasurable(geometry: Geometry, [west, south, east, north]: BBox, radiusMeters: number): void {
  const middle = [(west + east) / 2, (south + north) / 2];
  visitPositions(geometry, (position) => {
    if (haversineDistanceMeters(middle, position) + Math.abs(radiusMeters) > MAX_PROJECTED_METERS)
      throw new HonuaCapabilityNotSupportedError("buffer of a shape wider than 3000 km", "spatial");
  });
}

/** The members that have a position. Turf cannot find the middle of an empty one. */
const filledMembers = (geometry: Geometry): Geometry[] => {
  if (geometry.type === "GeometryCollection") return geometry.geometries.flatMap(filledMembers);
  return computeGeometryBBox(geometry) ? [geometry] : [];
};

export function bufferWithTurf(
  turf: TurfModuleLike | undefined,
  input: Geometry | Feature,
  { radiusMeters, steps = 48 }: SpatialBufferOptions,
): Feature<Polygon | MultiPolygon> {
  if (!Number.isFinite(radiusMeters)) throw new HonuaValidationError("`radiusMeters` must be a number");
  const { geometry, properties } = toFeature(input);
  const asFeature = (shape: Polygon | MultiPolygon) =>
    ({ type: "Feature", geometry: shape, properties: { ...properties } }) as const;
  const nothing = asFeature({ type: "Polygon", coordinates: [] });
  const extent = computeGeometryBBox(geometry);
  if (!extent) return nothing;
  if (geometry.type === "Point")
    return radiusMeters > 0 ? asFeature(bufferPoint(geometry.coordinates, radiusMeters, steps)) : nothing;
  if (!turf?.buffer) throw missingTurfCapability("buffer", "buffer");
  requireMeasurable(geometry, extent, radiusMeters);

  const filled: Geometry =
    geometry.type === "GeometryCollection" ? { ...geometry, geometries: filledMembers(geometry) } : geometry;
  const result: Feature<Polygon | MultiPolygon> | FeatureCollection<Polygon | MultiPolygon> | undefined = turf.buffer(
    { type: "Feature", geometry: filled, properties },
    radiusMeters / 1000,
    { units: "kilometers", steps: Math.max(2, Math.ceil(steps / 4)) },
  );
  if (!result) return nothing;
  if (!isFc(result)) return result;
  if (result.features.length > 1 && !turf.union) throw missingTurfCapability("buffer of a collection", "union");
  const joined = invokeUnionTurfOp(turf.union!, result.features);
  return joined ? asFeature(joined.geometry) : nothing;
}
