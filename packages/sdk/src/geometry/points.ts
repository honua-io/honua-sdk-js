import type { Geometry, Polygon, Position } from "geojson";
import { HonuaCapabilityNotSupportedError } from "../errors.js";
import { visitPositions } from "../filter.js";

export const EARTH_RADIUS_M = 6_371_008.8;
export const DEG_TO_RAD = Math.PI / 180;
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

function cross2d(o: readonly number[], a: readonly number[], b: readonly number[]): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

function dedupeSortedPoints(points: readonly [number, number][]): [number, number][] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const unique: [number, number][] = [];
  for (const p of sorted) {
    const prev = unique[unique.length - 1];
    if (!prev || prev[0] !== p[0] || prev[1] !== p[1]) unique.push(p);
  }
  return unique;
}

export function computeConvexHullRing(points: readonly [number, number][]): [number, number][] {
  const unique = dedupeSortedPoints(points);
  if (unique.length < 3) return unique;
  const lower: [number, number][] = [];
  for (const p of unique) {
    while (lower.length >= 2 && cross2d(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: [number, number][] = [];
  for (let i = unique.length - 1; i >= 0; i -= 1) {
    const p = unique[i];
    while (upper.length >= 2 && cross2d(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

const NORTH_POLE_LATITUDE = 90;

/** An outline around a pole has no inside on a flat map. */
export const aroundPole = () => new HonuaCapabilityNotSupportedError("buffer around a pole", "spatial");

/**
 * Create a geodesic circular GeoJSON `Polygon` buffer around a `[lng, lat]` coordinate. A circle around a pole is refused.
 */
export function bufferPoint(center: readonly number[], radiusMeters: number, steps = 48): Polygon {
  const segments = Math.max(8, Math.floor(steps));
  const r = Math.max(0, radiusMeters);
  const metersToPole = (NORTH_POLE_LATITUDE - Math.abs(center[1])) * DEG_TO_RAD * EARTH_RADIUS_M;
  if (r > 0 && r >= metersToPole) throw aroundPole();
  const ring: Position[] = [];
  for (let i = 0; i < segments; i += 1) {
    const bearing = (2 * Math.PI * i) / segments;
    ring.push(destinationPoint(center, r, bearing));
  }
  ring.push([...ring[0]]);
  return { type: "Polygon", coordinates: [ring] };
}

export function computeGeometryCentroid(geometry: Geometry | null | undefined): [number, number] | null {
  if (!geometry) return null;
  if (geometry.type === "Point") return [geometry.coordinates[0], geometry.coordinates[1]];
  let sx = 0;
  let sy = 0;
  let count = 0;
  visitPositions(geometry, (pt) => {
    sx += pt[0];
    sy += pt[1];
    count += 1;
  });
  return count > 0 ? [sx / count, sy / count] : null;
}
