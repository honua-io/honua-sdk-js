/**
 * Position helpers behind `<honua-locate-control>`: ranking features by
 * great-circle distance from a located position, and the accuracy ring drawn
 * around it. Pure functions over WGS84 longitude/latitude; no DOM.
 *
 * @module
 */

import { haversineMeters } from "../core/terrain-elevation.js";

/** A located position in WGS84 longitude/latitude. */
export interface HonuaLocatePosition {
  readonly longitude: number;
  readonly latitude: number;
  /** Horizontal accuracy radius in metres, when the position source reports one. */
  readonly accuracy?: number;
  /** When the position was determined, in epoch milliseconds. */
  readonly timestamp?: number;
}

/** Why a geolocation request failed, from the browser's error code. */
export type HonuaLocateFailureReason = "denied" | "unavailable" | "timeout";

/** Detail of the `honua-locate-position` event, fired for every position fix. */
export interface HonuaLocatePositionDetail {
  readonly position: HonuaLocatePosition;
  /** Whether the fix came from a running position watch. */
  readonly tracking: boolean;
}

/** Mean Earth radius in metres, matching {@link haversineMeters}. */
const EARTH_RADIUS_METERS = 6_371_000;
const ACCURACY_RING_SEGMENTS = 64;
const MAX_LATITUDE = 90;
const DEGREES_PER_HALF_TURN = 180;

type LngLat = readonly [number, number];

/** A feature paired with its distance from the position, in metres. */
export interface HonuaDistanceRankedFeature<F> {
  readonly feature: F;
  /** Distance to the nearest vertex; `undefined` when the feature has no usable geometry. */
  readonly distanceMeters: number | undefined;
}

/**
 * Sorts features nearest first by great-circle distance from `position`.
 *
 * Accepts GeoJSON geometries (`coordinates`, `geometries`) and GeoServices
 * geometries (`x`/`y`, `points`, `paths`, `rings`) in WGS84 longitude/latitude.
 * Points measure exactly; lines and polygons measure to their nearest vertex.
 * Features without usable geometry keep their input order after every located
 * feature, and ties keep input order.
 */
export function sortFeaturesByDistance<F extends { readonly geometry?: unknown }>(
  features: readonly F[],
  position: Pick<HonuaLocatePosition, "longitude" | "latitude">,
): HonuaDistanceRankedFeature<F>[] {
  const origin: LngLat = [position.longitude, position.latitude];
  return features
    .map((feature, index) => ({ feature, index, distanceMeters: nearestVertexMeters(origin, feature.geometry) }))
    .sort((left, right) => {
      if (left.distanceMeters === undefined) return right.distanceMeters === undefined ? left.index - right.index : 1;
      if (right.distanceMeters === undefined) return -1;
      return left.distanceMeters - right.distanceMeters || left.index - right.index;
    })
    .map(({ feature, distanceMeters }) => ({ feature, distanceMeters }));
}

/**
 * The closed ring, `[longitude, latitude]` pairs, of a circle of `radiusMeters`
 * around the position, for drawing an accuracy ring.
 */
export function accuracyRingCoordinates(
  position: Pick<HonuaLocatePosition, "longitude" | "latitude">,
  radiusMeters: number,
  segments = ACCURACY_RING_SEGMENTS,
): [number, number][] {
  const latitude = toRadians(position.latitude);
  const longitude = toRadians(position.longitude);
  const angular = radiusMeters / EARTH_RADIUS_METERS;
  const ring: [number, number][] = [];
  for (let index = 0; index < segments; index += 1) {
    const bearing = (2 * Math.PI * index) / segments;
    const pointLatitude = Math.asin(
      Math.sin(latitude) * Math.cos(angular) + Math.cos(latitude) * Math.sin(angular) * Math.cos(bearing),
    );
    const pointLongitude =
      longitude +
      Math.atan2(
        Math.sin(bearing) * Math.sin(angular) * Math.cos(latitude),
        Math.cos(angular) - Math.sin(latitude) * Math.sin(pointLatitude),
      );
    ring.push([toDegrees(pointLongitude), toDegrees(pointLatitude)]);
  }
  const first = ring[0];
  if (first) ring.push([first[0], first[1]]);
  return ring;
}

function nearestVertexMeters(origin: LngLat, geometry: unknown): number | undefined {
  let nearest: number | undefined;
  for (const vertex of geometryVertices(geometry)) {
    const distance = haversineMeters(origin, vertex);
    if (Number.isFinite(distance) && (nearest === undefined || distance < nearest)) nearest = distance;
  }
  return nearest;
}

function* geometryVertices(geometry: unknown): Generator<LngLat> {
  if (!geometry || typeof geometry !== "object") return;
  const candidate = geometry as Record<string, unknown>;
  if (typeof candidate.x === "number" && typeof candidate.y === "number") {
    if (isLngLat([candidate.x, candidate.y])) yield [candidate.x, candidate.y];
    return;
  }
  for (const key of ["coordinates", "points", "paths", "rings"] as const) {
    if (Array.isArray(candidate[key])) yield* nestedVertices(candidate[key]);
  }
  if (Array.isArray(candidate.geometries)) {
    for (const member of candidate.geometries) yield* geometryVertices(member);
  }
}

function* nestedVertices(value: readonly unknown[]): Generator<LngLat> {
  if (typeof value[0] === "number" && typeof value[1] === "number") {
    const vertex: LngLat = [value[0], value[1]];
    if (isLngLat(vertex)) yield vertex;
    return;
  }
  for (const member of value) {
    if (Array.isArray(member)) yield* nestedVertices(member);
  }
}

function isLngLat([longitude, latitude]: LngLat): boolean {
  return Number.isFinite(longitude) && Number.isFinite(latitude) && Math.abs(latitude) <= MAX_LATITUDE;
}

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / DEGREES_PER_HALF_TURN;
}

function toDegrees(radians: number): number {
  return (radians * DEGREES_PER_HALF_TURN) / Math.PI;
}
