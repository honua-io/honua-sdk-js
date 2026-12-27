import type { Feature, Geometry, Position } from "geojson";
import { requireGeometryDepth } from "../geometry-depth.js";

const isFinitePos = (p: Position): boolean => p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]);

/** Where the straight line between two positions crosses a longitude. */
function crossing([startLng, startLat]: Position, [endLng, endLat]: Position, lng: number): Position {
  const width = endLng - startLng;
  if (!Number.isFinite(width) || Math.abs(width) < 1e-12) return [lng, startLat];
  const lat = startLat + ((lng - startLng) / width) * (endLat - startLat);
  return [lng, Number.isFinite(lat) ? lat : startLat];
}

function clipRingByHalfPlane(ring: readonly Position[], splitLng: number, side: "left" | "right"): Position[] {
  const clean = ring.filter(isFinitePos);
  if (clean.length < 3) return [];
  const inside = (p: Position) => (side === "left" ? p[0] <= splitLng : p[0] >= splitLng);
  const out: Position[] = [];
  for (let i = 0; i < clean.length; i += 1) {
    const curr = clean[i];
    const prev = clean[(i + clean.length - 1) % clean.length];
    const ci = inside(curr);
    const pi = inside(prev);
    if (ci) {
      if (!pi) out.push(crossing(prev, curr, splitLng));
      out.push(curr);
    } else if (pi) out.push(crossing(prev, curr, splitLng));
  }
  const hasArea =
    out.length >= 3 &&
    out.some(([lng]) => Math.abs(lng - splitLng) > 1e-12) &&
    out.reduce((s, [x, y], i) => {
      const [nx, ny] = out[(i + 1) % out.length];
      return s + (x - splitLng) * (ny - out[0][1]) - (nx - splitLng) * (y - out[0][1]);
    }, 0) !== 0;
  if (!hasArea) return [];
  if (out[0][0] !== out[out.length - 1][0] || out[0][1] !== out[out.length - 1][1]) out.push([out[0][0], out[0][1]]);
  return out;
}

export type Side = "left" | "right";

/** The parts of a line on one side, cut where the line crosses the split. */
function clipLine(line: readonly Position[], splitLng: number, side: Side): Position[][] {
  const clean = line.filter(isFinitePos);
  const isInside = ([lng]: Position) => (side === "left" ? lng <= splitLng : lng >= splitLng);
  const parts: Position[][] = [];
  let part: Position[] = [];
  clean.forEach((position, index) => {
    const previous = clean[index - 1];
    if (previous && isInside(previous) !== isInside(position)) part.push(crossing(previous, position, splitLng));
    if (isInside(position)) part.push(position);
    else {
      parts.push(part);
      part = [];
    }
  });
  // A line that only touches the split has no part there, and one along the split belongs to the left side.
  const isPart = (one: Position[]) =>
    one.some(([lng, lat]) => lng !== splitLng || (side === "left" && lat !== one[0][1]));
  return [...parts, part].filter((one) => one.length > 1 && isPart(one));
}

interface ClipContext {
  readonly splitLng: number;
  readonly side: Side;
  readonly depth: number;
}

function clipAtDepth(geometry: Geometry, ctx: ClipContext): Geometry | null {
  const { splitLng, side, depth } = ctx;
  requireGeometryDepth(depth);
  if (!Number.isFinite(splitLng)) return null;
  const isInside = (p: Position) => isFinitePos(p) && (side === "left" ? p[0] <= splitLng : p[0] > splitLng);
  const clipPolygon = (rings: readonly Position[][]) =>
    rings.map((ring) => clipRingByHalfPlane(ring, splitLng, side)).filter((ring) => ring.length >= 4);
  switch (geometry.type) {
    case "Point":
      return isInside(geometry.coordinates) ? geometry : null;
    case "MultiPoint": {
      const coordinates = geometry.coordinates.filter(isInside);
      return coordinates.length ? { type: "MultiPoint", coordinates } : null;
    }
    case "LineString":
    case "MultiLineString": {
      const lines = geometry.type === "LineString" ? [geometry.coordinates] : geometry.coordinates;
      const coordinates = lines.flatMap((line) => clipLine(line, splitLng, side));
      if (coordinates.length === 1) return { type: "LineString", coordinates: coordinates[0] };
      return coordinates.length ? { type: "MultiLineString", coordinates } : null;
    }
    case "Polygon": {
      const coordinates = clipPolygon(geometry.coordinates);
      return coordinates.length ? { type: "Polygon", coordinates } : null;
    }
    case "MultiPolygon": {
      const coordinates = geometry.coordinates.map(clipPolygon).filter((rings) => rings.length > 0);
      return coordinates.length ? { type: "MultiPolygon", coordinates } : null;
    }
    case "GeometryCollection": {
      const nextCtx = { splitLng, side, depth: depth + 1 };
      const parts = geometry.geometries.flatMap((part) => clipAtDepth(part, nextCtx) ?? []);
      return parts.length ? { type: "GeometryCollection", geometries: parts } : null;
    }
  }
}

/** The part of a shape on one side of a longitude, or null when it has none. */
export function clipGeometry(geometry: Geometry, splitLng: number, side: Side): Geometry | null {
  return clipAtDepth(geometry, { splitLng, side, depth: 1 });
}

/** The part of every feature on one side of a longitude. */
export const clipFeaturesByLng = (features: readonly Feature[], splitLng: number, side: Side): Feature[] =>
  features.flatMap((feature) => {
    const geometry = feature.geometry && clipGeometry(feature.geometry, splitLng, side);
    return geometry ? [{ ...feature, geometry }] : [];
  });
