import type {
  Feature,
  FeatureCollection,
  GeoJsonProperties,
  Geometry,
  MultiPolygon,
  Point,
  Polygon,
  Position,
} from "geojson";
import { visitPositions } from "../filter.js";
import {
  computeGeometryBBox,
  computeGeometryCentroid,
  haversineDistanceMeters,
  pointInPolygon,
} from "../geometry/index.js";
import { spatialJoinLocal } from "./join.js";
import type { NearestPointResult, PointInput, PolygonInput, SpatialFeatureInput } from "./types.js";

export { spatialJoinLocal };

function isFeatureCollection<G extends Geometry, P extends GeoJsonProperties>(
  input: readonly Feature<G, P>[] | FeatureCollection<G, P>,
): input is FeatureCollection<G, P> {
  return !Array.isArray(input);
}

function isSpatialFc(input: SpatialFeatureInput): input is FeatureCollection {
  return !Array.isArray(input);
}

function pathLengthMeters(coords: readonly Position[]): number {
  let total = 0;
  for (let i = 1; i < coords.length; i += 1) {
    total += haversineDistanceMeters(coords[i - 1], coords[i]);
  }
  return total;
}

function ringPerimeterMeters(ring: readonly Position[]): number {
  if (ring.length < 2) return 0;
  let total = pathLengthMeters(ring);
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (ring.length >= 3 && (first[0] !== last[0] || first[1] !== last[1])) {
    total += haversineDistanceMeters(last, first);
  }
  return total;
}

/**
 * Compute spherical geodesic length in meters for a `LineString`, `MultiLineString`,
 * `Polygon` (outer + hole perimeters), `MultiPolygon`, or `GeometryCollection`.
 */
export function lineLengthMeters(geometry: Geometry | null | undefined): number {
  if (!geometry) return 0;
  switch (geometry.type) {
    case "LineString":
      return pathLengthMeters(geometry.coordinates);
    case "MultiLineString":
      return geometry.coordinates.reduce((sum, line) => sum + pathLengthMeters(line), 0);
    case "Polygon":
      return geometry.coordinates.reduce((sum, ring) => sum + ringPerimeterMeters(ring), 0);
    case "MultiPolygon":
      return geometry.coordinates.reduce(
        (sum, poly) => sum + poly.reduce((acc, ring) => acc + ringPerimeterMeters(ring), 0),
        0,
      );
    case "GeometryCollection":
      return geometry.geometries.reduce((sum, child) => sum + lineLengthMeters(child), 0);
    default:
      return 0;
  }
}

function collectInputPoints(input: SpatialFeatureInput): [number, number][] {
  const raw: [number, number][] = [];
  const pushGeom = (geom: Geometry | null | undefined) => {
    if (!geom) return;
    visitPositions(geom, (pos) => {
      if (Number.isFinite(pos[0]) && Number.isFinite(pos[1])) raw.push([pos[0], pos[1]]);
    });
  };
  if (isSpatialFc(input)) {
    for (const f of input.features) pushGeom(f.geometry);
    return raw;
  }
  for (const item of input) {
    if (!item) continue;
    pushGeom("geometry" in item ? item.geometry : item);
  }
  return raw;
}

function dedupeSortedPoints(points: [number, number][]): [number, number][] {
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const unique: [number, number][] = [];
  for (const p of points) {
    const prev = unique[unique.length - 1];
    if (!prev || prev[0] !== p[0] || prev[1] !== p[1]) unique.push(p);
  }
  return unique;
}

function cross2d(o: readonly number[], a: readonly number[], b: readonly number[]): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

/**
 * Compute a 2D convex hull using Andrew's monotone-chain algorithm.
 * Returns a closed GeoJSON `Polygon`, or `null` if fewer than 3 non-collinear points exist.
 */
export function convexHull(input: SpatialFeatureInput): Polygon | null {
  const unique = dedupeSortedPoints(collectInputPoints(input));
  if (unique.length < 3) return null;
  const lower: [number, number][] = [];
  for (const p of unique) {
    while (lower.length >= 2 && cross2d(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: [number, number][] = [];
  for (let i = unique.length - 1; i >= 0; i -= 1) {
    const p = unique[i];
    while (upper.length >= 2 && cross2d(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  const hull = [...lower, ...upper];
  if (hull.length < 3) return null;
  hull.push([hull[0][0], hull[0][1]]);
  return { type: "Polygon", coordinates: [hull] };
}

function sqSegDistance(p: Position, a: Position, b: Position): number {
  let x = a[0];
  let y = a[1];
  let dx = b[0] - x;
  let dy = b[1] - y;
  if (dx !== 0 || dy !== 0) {
    const t = ((p[0] - x) * dx + (p[1] - y) * dy) / (dx * dx + dy * dy);
    if (t > 1) {
      x = b[0];
      y = b[1];
    } else if (t > 0) {
      x += dx * t;
      y += dy * t;
    }
  }
  dx = p[0] - x;
  dy = p[1] - y;
  return dx * dx + dy * dy;
}

function douglasPeucker(points: readonly Position[], sqTolerance: number): Position[] {
  const n = points.length;
  if (n <= 2) return [...points];
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack: number[] = [0, n - 1];
  while (stack.length > 0) {
    const last = stack.pop()!;
    const first = stack.pop()!;
    let maxSq = 0;
    let index = -1;
    for (let i = first + 1; i < last; i += 1) {
      const sq = sqSegDistance(points[i], points[first], points[last]);
      if (sq > maxSq) {
        maxSq = sq;
        index = i;
      }
    }
    if (maxSq > sqTolerance && index > 0) {
      keep[index] = 1;
      stack.push(first, index, index, last);
    }
  }
  return points.filter((_, i) => keep[i] === 1);
}

function simplifyRing(ring: readonly Position[], sqTolerance: number): Position[] {
  if (ring.length <= 4) return [...ring];
  const simplified = douglasPeucker(ring, sqTolerance);
  const first = simplified[0];
  const last = simplified[simplified.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    simplified.push([...first]);
  }
  return simplified.length >= 4 ? simplified : [...ring];
}

/**
 * Simplify a GeoJSON geometry using Douglas-Peucker with tolerance in coordinate degrees.
 * Polygon rings are guaranteed to remain closed with at least 4 vertices.
 */
export function simplifyGeometry<G extends Geometry>(geometry: G, toleranceDeg: number): G {
  if (!Number.isFinite(toleranceDeg) || toleranceDeg <= 0) return geometry;
  const sqTol = toleranceDeg * toleranceDeg;
  switch (geometry.type) {
    case "LineString":
      return { type: "LineString", coordinates: douglasPeucker(geometry.coordinates, sqTol) } as G;
    case "MultiLineString":
      return {
        type: "MultiLineString",
        coordinates: geometry.coordinates.map((line) => douglasPeucker(line, sqTol)),
      } as G;
    case "Polygon":
      return { type: "Polygon", coordinates: geometry.coordinates.map((ring) => simplifyRing(ring, sqTol)) } as G;
    case "MultiPolygon":
      return {
        type: "MultiPolygon",
        coordinates: geometry.coordinates.map((poly) => poly.map((ring) => simplifyRing(ring, sqTol))),
      } as G;
    case "GeometryCollection":
      return {
        type: "GeometryCollection",
        geometries: geometry.geometries.map((child) => simplifyGeometry(child, toleranceDeg)),
      } as G;
    default:
      return geometry;
  }
}

function extractPointPosition(input: PointInput): Position | null {
  if (Array.isArray(input)) {
    return input.length >= 2 ? input : null;
  }
  if ("type" in input && input.type === "Feature") {
    return input.geometry?.coordinates ?? null;
  }
  return "coordinates" in input ? input.coordinates : null;
}

function featurePoint(feature: Feature): Position | null {
  const geom = feature.geometry;
  if (!geom) return null;
  return geom.type === "Point" ? geom.coordinates : computeGeometryCentroid(geom);
}

/**
 * Find the nearest candidate feature (by Point coordinates or geometry centroid) using geodesic distance.
 */
export function nearestPoint<P extends Record<string, unknown> = Record<string, unknown>>(
  target: PointInput,
  candidates: readonly Feature<Geometry, P>[] | FeatureCollection<Geometry, P>,
): NearestPointResult<P> | null {
  const origin = extractPointPosition(target);
  if (!origin) return null;
  const list = isFeatureCollection(candidates) ? candidates.features : candidates;
  let best: NearestPointResult<P> | null = null;
  for (let i = 0; i < list.length; i += 1) {
    const pos = featurePoint(list[i]);
    if (!pos) continue;
    const distanceMeters = haversineDistanceMeters(origin, pos);
    if (!best || distanceMeters < best.distanceMeters) {
      best = { feature: list[i], index: i, distanceMeters };
    }
  }
  return best;
}

function pointInsideMask(pt: Position, mask: Polygon | MultiPolygon): boolean {
  if (mask.type === "Polygon") {
    return pointInPolygon(pt, mask.coordinates);
  }
  return mask.coordinates.some((poly) => pointInPolygon(pt, poly));
}

/**
 * Filter point features located inside a `Polygon` or `MultiPolygon` mask (bbox-pruned).
 */
export function pointsWithinPolygon<P extends Record<string, unknown> = Record<string, unknown>>(
  points: readonly Feature<Point, P>[] | FeatureCollection<Point, P>,
  mask: PolygonInput,
): Feature<Point, P>[] {
  const maskGeom: Polygon | MultiPolygon = mask.type === "Feature" ? mask.geometry : mask;
  const maskBBox = computeGeometryBBox(maskGeom);
  if (!maskBBox) return [];
  const list = isFeatureCollection(points) ? points.features : points;
  const out: Feature<Point, P>[] = [];
  for (const feat of list) {
    const pt = feat.geometry?.coordinates;
    if (!pt || pt[0] < maskBBox[0] || pt[0] > maskBBox[2] || pt[1] < maskBBox[1] || pt[1] > maskBBox[3]) continue;
    if (pointInsideMask(pt, maskGeom)) out.push(feat);
  }
  return out;
}
