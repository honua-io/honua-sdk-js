import type { Geometry, Polygon, Position } from "geojson";
import {
  computeFeaturesBBox,
  computeGeometryBBox,
  geometryIntersects,
  pointInPolygon,
  visitPositions,
} from "../filter.js";
import { decodeWkb } from "../geoparquet.js";

export { computeFeaturesBBox, computeGeometryBBox, decodeWkb, geometryIntersects, pointInPolygon };

const EARTH_RADIUS_M = 6_371_008.8;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export function haversineDistanceMeters(a: readonly number[], b: readonly number[]): number {
  const dLat = (b[1] - a[1]) * DEG_TO_RAD;
  const dLon = (b[0] - a[0]) * DEG_TO_RAD;
  const lat1 = a[1] * DEG_TO_RAD;
  const lat2 = b[1] * DEG_TO_RAD;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

function destinationPoint(center: readonly number[], radiusMeters: number, bearingRad: number): [number, number] {
  const lat1 = center[1] * DEG_TO_RAD;
  const lon1 = center[0] * DEG_TO_RAD;
  const angDist = radiusMeters / EARTH_RADIUS_M;
  const sinLat1 = Math.sin(lat1);
  const cosLat1 = Math.cos(lat1);
  const sinDist = Math.sin(angDist);
  const cosDist = Math.cos(angDist);
  const lat2 = Math.asin(sinLat1 * cosDist + cosLat1 * sinDist * Math.cos(bearingRad));
  const lon2 = lon1 + Math.atan2(Math.sin(bearingRad) * sinDist * cosLat1, cosDist - sinLat1 * Math.sin(lat2));
  return [lon2 * RAD_TO_DEG, lat2 * RAD_TO_DEG];
}

function convexHull(points: readonly [number, number][]): [number, number][] {
  if (points.length <= 3) return [...points];
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: [number, number], a: [number, number], b: [number, number]) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: [number, number][] = [];
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

/**
 * Create a geodesic circular GeoJSON `Polygon` buffer around a `[lng, lat]` coordinate.
 */
export function bufferPoint(center: readonly number[], radiusMeters: number, steps = 48): Polygon {
  const segments = Math.max(8, Math.floor(steps));
  const r = Math.max(0, radiusMeters);
  const ring: Position[] = [];
  for (let i = 0; i < segments; i += 1) {
    const bearing = (2 * Math.PI * i) / segments;
    ring.push(destinationPoint(center, r, bearing));
  }
  ring.push([...ring[0]]);
  return { type: "Polygon", coordinates: [ring] };
}

/**
 * Create a geodesic GeoJSON `Polygon` buffer around any GeoJSON `Geometry` (`Point`, `LineString`, `Polygon`, `Multi*`).
 */
export function buffer(geometry: Geometry, radiusMeters: number, steps = 48): Polygon {
  if (geometry.type === "Point") {
    return bufferPoint(geometry.coordinates, radiusMeters, steps);
  }
  const r = Math.max(0, radiusMeters);
  const perVertexSteps = Math.max(12, Math.min(24, Math.floor(steps / 2)));
  const cloud: [number, number][] = [];
  visitPositions(geometry, (pos) => {
    for (let i = 0; i < perVertexSteps; i += 1) {
      cloud.push(destinationPoint(pos, r, (2 * Math.PI * i) / perVertexSteps));
    }
  });
  if (cloud.length === 0) {
    return { type: "Polygon", coordinates: [[]] };
  }
  const hull = convexHull(cloud);
  hull.push([...hull[0]]);
  return { type: "Polygon", coordinates: [hull] };
}

function ringAreaSqMeters(ring: readonly (readonly number[])[]): number {
  if (ring.length < 3) return 0;
  let total = 0;
  const n = ring.length;
  for (let i = 0; i < n; i += 1) {
    const p1 = ring[i];
    const p2 = ring[(i + 1) % n];
    const p3 = ring[(i + 2) % n];
    total += (p3[0] - p1[0]) * DEG_TO_RAD * Math.sin(p2[1] * DEG_TO_RAD);
  }
  return Math.abs((total * EARTH_RADIUS_M * EARTH_RADIUS_M) / 2);
}

/**
 * Compute spherical geodesic area in square meters for a GeoJSON `Polygon`, `MultiPolygon`, or `GeometryCollection`.
 */
export function geodesicAreaSqMeters(geometry: Geometry | null | undefined): number {
  if (!geometry) return 0;
  if (geometry.type === "Polygon") {
    if (geometry.coordinates.length === 0) return 0;
    let area = ringAreaSqMeters(geometry.coordinates[0]);
    for (let i = 1; i < geometry.coordinates.length; i += 1) {
      area -= ringAreaSqMeters(geometry.coordinates[i]);
    }
    return Math.max(0, area);
  }
  if (geometry.type === "MultiPolygon") {
    return geometry.coordinates.reduce(
      (sum, poly) => sum + geodesicAreaSqMeters({ type: "Polygon", coordinates: poly }),
      0,
    );
  }
  if (geometry.type === "GeometryCollection") {
    return geometry.geometries.reduce((sum, g) => sum + geodesicAreaSqMeters(g), 0);
  }
  return 0;
}

export async function reprojectPoint(
  point: readonly [number, number],
  fromCrs: string,
  toCrs = "EPSG:4326",
): Promise<[number, number]> {
  if (fromCrs === toCrs) return [point[0], point[1]];
  const proj4Pkg = "proj4";
  const proj4Mod: any = await import(/* @vite-ignore */ proj4Pkg).catch(() => null);
  const proj4 = proj4Mod?.default ?? proj4Mod;
  if (typeof proj4 !== "function") {
    throw new Error('Optional peer "proj4" is required for coordinate reprojection');
  }
  const [x, y] = proj4(fromCrs, toCrs, [point[0], point[1]]);
  return [x, y];
}
