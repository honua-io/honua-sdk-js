import type { BBox, Feature, FeatureCollection, Geometry, MultiPolygon, Polygon, Position } from "geojson";
import { HonuaCapabilityNotSupportedError, HonuaValidationError } from "../errors.js";
import { computeGeometryBBox, visitPositions } from "../filter.js";
import { aroundPole, bufferPoint, haversineDistanceMeters } from "../geometry/points.js";
import { requireValidShape } from "../geometry/valid-shape.js";
import { withoutCrossings } from "./self-crossing.js";
import type { SpatialBufferOptions, TurfModuleLike } from "./types.js";

export function missingTurfCapability(op: string, turfMethod: string): HonuaCapabilityNotSupportedError {
  return new HonuaCapabilityNotSupportedError(
    `spatial.${op} requires @turf/turf (install "@turf/turf" or pass { turf: { ${turfMethod} } } to createSpatialEngine)`,
    "spatial",
    op,
  );
}

function isFeature<G extends Geometry>(value: G | Feature<G>): value is Feature<G> {
  return value?.type === "Feature";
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
const HALF_TURN = 180;

function requireMeasurable(geometry: Geometry, [west, south, east, north]: BBox, radiusMeters: number): void {
  if (east - west > HALF_TURN)
    throw new HonuaCapabilityNotSupportedError("buffer of a shape with longitudes on both sides of 180°", "spatial");
  const middle = [(west + east) / 2, (south + north) / 2];
  visitPositions(geometry, (position) => {
    if (haversineDistanceMeters(middle, position) + Math.abs(radiusMeters) > MAX_PROJECTED_METERS)
      throw new HonuaCapabilityNotSupportedError("buffer of a shape wider than 3000 km", "spatial");
  });
}

type Coordinates = Position | readonly Coordinates[];

const isPosition = (coordinates: Coordinates): coordinates is Position => typeof coordinates[0] === "number";
const hasPosition = (coordinates: Coordinates): boolean =>
  isPosition(coordinates) || coordinates.some((part) => hasPosition(part as Coordinates));

function moveCoordinates(coordinates: Coordinates, degrees: number): Coordinates {
  if (isPosition(coordinates)) return [coordinates[0] + degrees, ...coordinates.slice(1)];
  return (coordinates as readonly Coordinates[]).filter(hasPosition).map((part) => moveCoordinates(part, degrees));
}

/** The shape at other longitudes, without its empty parts. Turf cannot find the middle of an empty one. */
function moveEast<G extends Geometry>(geometry: G, degrees: number): G {
  if (geometry.type !== "GeometryCollection")
    return { ...geometry, coordinates: moveCoordinates(geometry.coordinates, degrees) };
  const members = geometry.geometries.filter(computeGeometryBBox);
  return { ...geometry, geometries: members.map((member) => moveEast(member, degrees)) };
}

function requireFlatOutline(shape: Polygon | MultiPolygon): void {
  const rings = shape.type === "Polygon" ? shape.coordinates : shape.coordinates.flat();
  if (rings.some((ring) => ring.some(([longitude], n) => n > 0 && Math.abs(longitude - ring[n - 1][0]) > HALF_TURN)))
    throw aroundPole();
}

function joinParts(turf: TurfModuleLike, result: ReturnType<NonNullable<TurfModuleLike["buffer"]>>) {
  if (!result) return result;
  const parts = isFc(result) ? result.features : [result];
  for (const part of parts) requireFlatOutline(part.geometry as Polygon | MultiPolygon);
  if (!isFc(result)) return result;
  if (result.features.length > 1 && !turf.union) throw missingTurfCapability("buffer of a collection", "union");
  return invokeUnionTurfOp(turf.union!, result.features as Feature<Polygon | MultiPolygon>[]);
}

/** Turf drops the parts of a polygon that its line goes around in the other direction, so they become areas first. */
const untangled = (turf: TurfModuleLike, geometry: Geometry): Geometry =>
  withoutCrossings(geometry, (parts) => {
    if (!turf.union) throw missingTurfCapability("buffer of a polygon that crosses itself", "union");
    return invokeUnionTurfOp(turf.union, parts);
  });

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
  const isFeatureWithoutShape = Boolean(input) && !geometry;
  if (isFeatureWithoutShape) return nothing;
  requireValidShape(geometry);
  const extent = computeGeometryBBox(geometry);
  if (!extent) return nothing;
  if (geometry.type === "Point")
    return radiusMeters > 0 ? asFeature(bufferPoint(geometry.coordinates, radiusMeters, steps)) : nothing;
  if (!turf?.buffer) throw missingTurfCapability("buffer", "buffer");
  requireMeasurable(geometry, extent, radiusMeters);

  // Turf keeps longitudes within 180° of zero, so the shape is measured there and an outline can pass 180° unbroken.
  const middle = (extent[0] + extent[2]) / 2;
  const measured = turf.buffer(
    { type: "Feature", geometry: untangled(turf, moveEast(geometry, -middle)), properties },
    radiusMeters / 1000,
    { units: "kilometers", steps: Math.max(2, Math.ceil(steps / 4)) },
  );
  const joined = joinParts(turf, measured);
  if (!joined) return nothing;
  const outline = moveEast(joined.geometry, middle);
  return isFc(measured) ? asFeature(outline) : { ...joined, geometry: outline };
}
