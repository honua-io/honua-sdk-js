/**
 * Vertices of WGS84 feature geometry, in GeoJSON (`coordinates`,
 * `geometries`) or GeoServices (`x`/`y`, `points`, `paths`, `rings`) form, and
 * the vertex nearest to a position by great-circle distance. Shared by the
 * locate control's distance ranking and the nearby panel.
 *
 * @module
 */

import { haversineMeters } from "../core/terrain-elevation.js";

/** WGS84 `[longitude, latitude]`. */
export type LngLat = readonly [number, number];

const MAX_LATITUDE = 90;
const COORDINATE_KEYS = ["coordinates", "points", "paths", "rings"] as const;

/** The vertex of `geometry` nearest to `origin`, or `undefined` when it has no usable vertex. */
export function nearestVertex(
  origin: LngLat,
  geometry: unknown,
): { readonly location: LngLat; readonly distanceMeters: number } | undefined {
  let nearest: { location: LngLat; distanceMeters: number } | undefined;
  for (const vertex of geometryVertices(geometry)) {
    const distanceMeters = haversineMeters(origin, vertex);
    if (Number.isFinite(distanceMeters) && (!nearest || distanceMeters < nearest.distanceMeters)) {
      nearest = { location: vertex, distanceMeters };
    }
  }
  return nearest;
}

/** Every finite vertex of a GeoJSON or GeoServices geometry. */
export function* geometryVertices(geometry: unknown): Generator<LngLat> {
  if (!geometry || typeof geometry !== "object") return;
  const candidate = geometry as Record<string, unknown>;
  if (typeof candidate.x === "number" && typeof candidate.y === "number") {
    if (isLngLat([candidate.x, candidate.y])) yield [candidate.x, candidate.y];
    return;
  }
  for (const key of COORDINATE_KEYS) {
    if (Array.isArray(candidate[key])) yield* nestedVertices(candidate[key]);
  }
  if (Array.isArray(candidate.geometries)) {
    for (const member of candidate.geometries) yield* geometryVertices(member);
  }
}

/** Every finite vertex in nested position arrays. */
export function* nestedVertices(value: readonly unknown[]): Generator<LngLat> {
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
