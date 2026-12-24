import type { Geometry, Polygon, Position } from "geojson";
import { HonuaCapabilityNotSupportedError } from "../errors.js";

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

/** Weighted positions, added up. */
interface PositionSum {
  weight: number;
  x: number;
  y: number;
}

function addPosition(sum: PositionSum, weight: number, [x, y]: readonly number[]): void {
  sum.weight += weight;
  sum.x += weight * x;
  sum.y += weight * y;
}

function addSegments(sum: PositionSum, line: readonly Position[]): void {
  line.slice(1).forEach((end, index) => {
    const start = line[index];
    const middle = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
    addPosition(sum, Math.hypot(end[0] - start[0], end[1] - start[1]), middle);
  });
}

/** Add the area that a ring encloses. That of a hole counts as negative. */
function addRingArea(sum: PositionSum, ring: readonly Position[], isHole: boolean): void {
  // Measured from the first corner, because the products of long coordinates lose digits.
  const [originX, originY] = ring[0] ?? [0, 0];
  const triangles: PositionSum = { weight: 0, x: 0, y: 0 };
  ring.slice(1).forEach(([endX, endY], index) => {
    const [ax, ay, bx, by] = [ring[index][0] - originX, ring[index][1] - originY, endX - originX, endY - originY];
    addPosition(triangles, (ax * by - bx * ay) / 2, [(ax + bx) / 3, (ay + by) / 3]);
  });
  const { weight, x, y } = triangles;
  if (weight)
    addPosition(sum, isHole ? -Math.abs(weight) : Math.abs(weight), [originX + x / weight, originY + y / weight]);
}

/** Sums for the corners, the lines and the areas of a geometry, in this order. */
type SumsByDimension = readonly [PositionSum, PositionSum, PositionSum];

function addGeometry(sums: SumsByDimension, geometry: Geometry): void {
  const addLine = (line: readonly Position[]) => {
    for (const position of line) addPosition(sums[0], 1, position);
    addSegments(sums[1], line);
  };
  const addPolygon = (rings: readonly Position[][]) => {
    rings.slice(0, 1).forEach(addLine);
    rings.forEach((ring, index) => addRingArea(sums[2], ring, index > 0));
  };
  if (geometry.type === "GeometryCollection") for (const part of geometry.geometries) addGeometry(sums, part);
  else if (geometry.type === "Point") addPosition(sums[0], 1, geometry.coordinates);
  else if (geometry.type === "MultiPoint") for (const point of geometry.coordinates) addPosition(sums[0], 1, point);
  else if (geometry.type === "LineString") addLine(geometry.coordinates);
  else if (geometry.type === "MultiLineString") geometry.coordinates.forEach(addLine);
  else if (geometry.type === "Polygon") addPolygon(geometry.coordinates);
  else geometry.coordinates.forEach(addPolygon);
}

/**
 * The center of the area of a geometry, its holes left out. Without an area it is the center along the lines, and without
 * lines the mean of the points. It can lie outside a curved shape.
 */
export function computeGeometryCentroid(geometry: Geometry | null | undefined): [number, number] | null {
  if (!geometry) return null;
  const sumOf = (): PositionSum => ({ weight: 0, x: 0, y: 0 });
  const sums: SumsByDimension = [sumOf(), sumOf(), sumOf()];
  addGeometry(sums, geometry);
  const sum = [...sums].reverse().find(({ weight }) => weight > 0);
  return sum ? [sum.x / sum.weight, sum.y / sum.weight] : null;
}
