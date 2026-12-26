import type { Geometry, Polygon, Position } from "geojson";
import { HonuaCapabilityNotSupportedError, HonuaValidationError } from "../errors.js";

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
  if (!Number.isFinite(center[0]) || !Number.isFinite(center[1])) {
    throw new HonuaValidationError("bufferPoint center coordinates must be finite numbers");
  }
  if (!Number.isFinite(radiusMeters) || !Number.isFinite(steps)) {
    throw new HonuaValidationError("bufferPoint radiusMeters and steps must be finite numbers");
  }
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

const weighted = (weight: number, [x, y]: readonly number[]): PositionSum => ({ weight, x: weight * x, y: weight * y });

const NOTHING: PositionSum = { weight: 0, x: 0, y: 0 };

const addedUp = (sums: readonly PositionSum[]): PositionSum =>
  sums.reduce(
    (total, { weight, x, y }) => ({ weight: total.weight + weight, x: total.x + x, y: total.y + y }),
    NOTHING,
  );

const segmentsOf = (line: readonly Position[]): PositionSum =>
  addedUp(
    line.slice(1).map((end, index) => {
      const start = line[index];
      const middle = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
      return weighted(Math.hypot(end[0] - start[0], end[1] - start[1]), middle);
    }),
  );

/** The area that a ring encloses, whichever way its corners turn. */
function enclosedBy(ring: readonly Position[]): PositionSum {
  // Measured from the first corner, because the products of long coordinates lose digits.
  const [originX, originY] = ring[0] ?? [0, 0];
  const triangles = ring.slice(1).map(([endX, endY], index) => {
    const [ax, ay, bx, by] = [ring[index][0] - originX, ring[index][1] - originY, endX - originX, endY - originY];
    return weighted((ax * by - bx * ay) / 2, [(ax + bx) / 3, (ay + by) / 3]);
  });
  const { weight, x, y } = addedUp(triangles);
  return weight ? weighted(Math.abs(weight), [originX + x / weight, originY + y / weight]) : NOTHING;
}

const leftOut = ({ weight, x, y }: PositionSum): PositionSum => ({ weight: -weight, x: -x, y: -y });

const areaOf = ([outline, ...holes]: readonly Position[][]): PositionSum =>
  addedUp([enclosedBy(outline ?? []), ...holes.map((hole) => leftOut(enclosedBy(hole)))]);

/** The points, lines and polygons that a geometry consists of. */
interface Shapes {
  readonly points: readonly Position[];
  readonly lines: readonly Position[][];
  readonly polygons: readonly Position[][][];
}

function shapesOf(geometry: Geometry): Shapes {
  const none: Shapes = { points: [], lines: [], polygons: [] };
  if (geometry.type === "Point") return { ...none, points: [geometry.coordinates] };
  if (geometry.type === "MultiPoint") return { ...none, points: geometry.coordinates };
  if (geometry.type === "LineString") return { ...none, lines: [geometry.coordinates] };
  if (geometry.type === "MultiLineString") return { ...none, lines: geometry.coordinates };
  if (geometry.type === "Polygon") return { ...none, polygons: [geometry.coordinates] };
  if (geometry.type === "MultiPolygon") return { ...none, polygons: geometry.coordinates };
  const parts = geometry.geometries.map(shapesOf);
  return {
    points: parts.flatMap(({ points }) => points),
    lines: parts.flatMap(({ lines }) => lines),
    polygons: parts.flatMap(({ polygons }) => polygons),
  };
}

/**
 * The center of the area of a geometry, its holes left out. Without an area it is the center along the lines, and without
 * lines the mean of the points. It can lie outside a curved shape.
 */
export function computeGeometryCentroid(geometry: Geometry | null | undefined): [number, number] | null {
  if (!geometry) return null;
  const { points, lines, polygons } = shapesOf(geometry);
  const outlines = [...lines, ...polygons.flatMap((rings) => rings.slice(0, 1))];
  const areas = addedUp(polygons.map(areaOf));
  const segments = addedUp(outlines.map(segmentsOf));
  const corners = addedUp([...points, ...outlines.flat()].map((position) => weighted(1, position)));
  const sum = [areas, segments, corners].find(({ weight }) => weight > 0);
  return sum ? [sum.x / sum.weight, sum.y / sum.weight] : null;
}
