import type { Position } from "geojson";
import { computeFeaturesBBox, computeGeometryBBox, geometryIntersects, pointInPolygon } from "../filter.js";
import { decodeWkb } from "../geoparquet.js";

export { computeFeaturesBBox, computeGeometryBBox, decodeWkb, geometryIntersects, pointInPolygon };

const EARTH_RADIUS_M = 6_371_008.8;

export function haversineDistanceMeters(a: Position, b: Position): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b[1] - a[1]);
  const dLon = toRad(b[0] - a[0]);
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export async function reprojectPoint(
  point: readonly [number, number],
  fromCrs: string,
  toCrs = "EPSG:4326",
): Promise<[number, number]> {
  if (fromCrs === toCrs) return [point[0], point[1]];
  const proj4Mod = await import("proj4").catch(() => null);
  const proj4 = (proj4Mod as any)?.default ?? proj4Mod;
  if (typeof proj4 !== "function") {
    throw new Error('Optional peer "proj4" is required for coordinate reprojection');
  }
  const [x, y] = proj4(fromCrs, toCrs, [point[0], point[1]]);
  return [x, y];
}
