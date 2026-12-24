/**
 * Distances, areas, buffers, intersections, centroids and bounding boxes. Only the buffer of a line or an area needs
 * `@turf/turf`.
 * @packageDocumentation
 */

import type { BBox, Feature, Geometry, MultiPolygon, Polygon, Position } from "geojson";
import { bboxesIntersect } from "../bbox-geometry.js";
import {
  computeFeaturesBBox,
  computeGeometryBBox,
  geometryIntersects,
  hasGeometry,
  pointInPolygon,
} from "../filter.js";
import { bufferWithTurf } from "../spatial/turf-buffer.js";
import type { TurfModuleLike } from "../spatial/types.js";
import { decodeWkb } from "../wkb.js";
import {
  DEG_TO_RAD,
  EARTH_RADIUS_M,
  bufferPoint,
  computeConvexHullRing,
  computeGeometryCentroid,
  haversineDistanceMeters,
} from "./points.js";

export {
  bboxesIntersect,
  bufferPoint,
  computeConvexHullRing,
  computeFeaturesBBox,
  computeGeometryBBox,
  computeGeometryCentroid,
  decodeWkb,
  geometryIntersects,
  hasGeometry,
  haversineDistanceMeters,
  pointInPolygon,
};

/**
 * Every place within a distance of a geometry. A geometry other than a point needs the optional `@turf/turf` package.
 * A buffer around a pole has no outline on a flat map and is refused.
 */
export async function buffer(geometry: Geometry, radiusMeters: number, steps = 48): Promise<Polygon | MultiPolygon> {
  const options = { radiusMeters, steps };
  if (geometry?.type === "Point") return bufferWithTurf(undefined, geometry, options).geometry;
  const { loadLibrary } = await import("../optional-peer.js");
  const library = await loadLibrary<TurfModuleLike & { readonly default?: TurfModuleLike }>("@turf/turf", {
    protocol: "geometry",
  });
  return bufferWithTurf(library.default ?? library, geometry, options).geometry;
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

type Reproject = (from: string, to: string, position: [number, number]) => [number, number];

export async function reprojectPoint(
  point: readonly [number, number],
  fromCrs: string,
  toCrs = "EPSG:4326",
): Promise<[number, number]> {
  if (fromCrs === toCrs) return [point[0], point[1]];
  const { loadLibrary } = await import("../optional-peer.js");
  const library = await loadLibrary<Reproject & { readonly default?: Reproject }>("proj4", {
    protocol: "geometry",
    id: `${fromCrs} to ${toCrs}`,
  });
  const proj4 = library.default ?? library;
  const [x, y] = proj4(fromCrs, toCrs, [point[0], point[1]]);
  return [x, y];
}

export function bboxFromCenterZoom(center: readonly [number, number], zoom: number, aspect = 800 / 520): BBox {
  const latDeg = 180 / 2 ** Math.max(0, zoom);
  const lngDeg = (latDeg * aspect) / Math.max(0.2, Math.cos((center[1] * Math.PI) / 180));
  return [center[0] - lngDeg / 2, center[1] - latDeg / 2, center[0] + lngDeg / 2, center[1] + latDeg / 2];
}

/** Where the straight line between two positions crosses a longitude. */
function crossing([startLng, startLat]: Position, [endLng, endLat]: Position, lng: number): Position {
  const width = endLng - startLng;
  return Math.abs(width) < 1e-12 ? [lng, startLat] : [lng, startLat + ((lng - startLng) / width) * (endLat - startLat)];
}

function clipRingByHalfPlane(ring: readonly Position[], splitLng: number, side: "left" | "right"): Position[] {
  if (ring.length < 3) return [];
  const inside = (p: Position) => (side === "left" ? p[0] <= splitLng : p[0] >= splitLng);
  const out: Position[] = [];
  for (let i = 0; i < ring.length; i += 1) {
    const curr = ring[i];
    const prev = ring[(i + ring.length - 1) % ring.length];
    const ci = inside(curr);
    const pi = inside(prev);
    if (ci) {
      if (!pi) out.push(crossing(prev, curr, splitLng));
      out.push(curr);
    } else if (pi) out.push(crossing(prev, curr, splitLng));
  }
  if (out.length < 3) return [];
  if (out[0][0] !== out[out.length - 1][0] || out[0][1] !== out[out.length - 1][1]) out.push([out[0][0], out[0][1]]);
  return out;
}

type Side = "left" | "right";

/** The parts of a line on one side, cut where the line crosses the split. */
function clipLine(line: readonly Position[], splitLng: number, side: Side): Position[][] {
  const isInside = ([lng]: Position) => (side === "left" ? lng <= splitLng : lng >= splitLng);
  const parts: Position[][] = [];
  let part: Position[] = [];
  line.forEach((position, index) => {
    const previous = line[index - 1];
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

function clipGeometry(geometry: Geometry, splitLng: number, side: Side): Geometry | null {
  const isInside = ([lng]: Position) => (side === "left" ? lng <= splitLng : lng > splitLng);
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
      const parts = geometry.geometries.flatMap((part) => clipGeometry(part, splitLng, side) ?? []);
      return parts.length ? { type: "GeometryCollection", geometries: parts } : null;
    }
  }
}

/** The part of every feature on one side of a longitude. */
export const clipFeaturesByLng = (features: readonly Feature[], splitLng: number, side: Side): Feature[] =>
  features.flatMap((feature) => {
    const geometry = feature.geometry && clipGeometry(feature.geometry, splitLng, side);
    return geometry ? [{ ...feature, geometry }] : [];
  });

export interface OverlayRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface SafeOverlayPlacement extends OverlayRect {
  readonly overlapArea: number;
}

export interface SafePaddingOptions {
  readonly base?: number;
  readonly gap?: number;
}

export interface SafeOverlayOptions {
  readonly obstacles: readonly OverlayRect[];
  readonly anchor?: readonly [number, number] | { readonly x: number; readonly y: number } | null;
  readonly margin?: number;
}

export function computeSafePadding(
  vp: { readonly width: number; readonly height: number },
  obstacles: readonly OverlayRect[],
  options?: number | SafePaddingOptions,
): { top: number; right: number; bottom: number; left: number } {
  const base = typeof options === "number" ? options : (options?.base ?? 40);
  const gap = typeof options === "number" ? 16 : (options?.gap ?? 16);
  const { width: vw, height: vh } = vp;
  let [top, right, bottom, left] = [base, base, base, base];
  for (const o of obstacles) {
    if (o.width <= 0 || o.height <= 0) continue;
    const [r, b] = [o.left + o.width, o.top + o.height];
    if (o.height < vh * 0.3 && (o.width > vw * 0.4 || (o.left > vw * 0.15 && r < vw * 0.85))) {
      if (o.top <= vh * 0.2) top = Math.max(top, b + gap);
      else if (b >= vh * 0.8) bottom = Math.max(bottom, vh - o.top + gap);
    } else if (o.width < vw * 0.45) {
      if (o.left <= vw * 0.2) left = Math.max(left, r + gap);
      else if (r >= vw * 0.8) right = Math.max(right, vw - o.left + gap);
    }
  }
  const [mx, my] = [vw * 0.45, vh * 0.45];
  return {
    top: Math.round(Math.min(top, my)),
    right: Math.round(Math.min(right, mx)),
    bottom: Math.round(Math.min(bottom, my)),
    left: Math.round(Math.min(left, mx)),
  };
}

function calcOverlapArea(rect: OverlayRect, obstacles: readonly OverlayRect[]): number {
  let ov = 0;
  for (const o of obstacles) {
    if (o.width <= 0 || o.height <= 0) continue;
    const ox = Math.min(rect.left + rect.width, o.left + o.width) - Math.max(rect.left, o.left);
    const oy = Math.min(rect.top + rect.height, o.top + o.height) - Math.max(rect.top, o.top);
    if (ox > 0 && oy > 0) ov += ox * oy;
  }
  return ov;
}

function collectOverlayCandidates(
  bounds: {
    readonly sL: number;
    readonly sR: number;
    readonly sT: number;
    readonly sB: number;
    readonly m: number;
    readonly maxX: number;
    readonly maxY: number;
  },
  box: { readonly width: number; readonly height: number },
  opts: { readonly obstacles: readonly OverlayRect[]; readonly anchor: readonly [number, number] | null },
): Array<readonly [number, number]> {
  const pts: Array<readonly [number, number]> = [];
  if (opts.anchor) {
    const [ax, ay] = opts.anchor;
    for (const dx of [16, -box.width - 16]) {
      for (const dy of [-box.height - 16, 16, -box.height / 2]) pts.push([ax + dx, ay + dy]);
    }
    for (const o of opts.obstacles) {
      if (o.width <= 0 || o.height <= 0) continue;
      pts.push(
        [o.left + o.width + bounds.m, ay - box.height / 2],
        [o.left - box.width - bounds.m, ay - box.height / 2],
        [ax - box.width / 2, o.top - box.height - bounds.m],
        [ax - box.width / 2, o.top + o.height + bounds.m],
      );
    }
  }
  for (const x of [bounds.sL, bounds.sR, bounds.m, bounds.maxX]) {
    for (const y of [bounds.sT, bounds.sB]) pts.push([x, y]);
  }
  pts.push([(bounds.sL + bounds.sR) / 2, (bounds.sT + bounds.sB) / 2]);
  return pts;
}

function scoreCandidateRect(
  rect: OverlayRect,
  obstacles: readonly OverlayRect[],
  anchor: readonly [number, number] | null,
): { readonly placement: SafeOverlayPlacement; readonly score: number } {
  const ov = calcOverlapArea(rect, obstacles);
  const cov =
    anchor !== null &&
    anchor[0] >= rect.left - 4 &&
    anchor[0] <= rect.left + rect.width + 4 &&
    anchor[1] >= rect.top - 4 &&
    anchor[1] <= rect.top + rect.height + 4;
  const d = anchor
    ? Math.hypot(rect.left + rect.width / 2 - anchor[0], rect.top + rect.height / 2 - anchor[1]) + (cov ? 1e3 : 0)
    : 0;
  return { placement: { ...rect, overlapArea: ov }, score: ov * 1e6 + d };
}

function normalizeOverlayAnchor(raw: SafeOverlayOptions["anchor"]): readonly [number, number] | null {
  if (!raw) return null;
  return Array.isArray(raw) ? [raw[0], raw[1]] : [(raw as { x: number }).x, (raw as { y: number }).y];
}

export function findSafeOverlayRect(
  vp: { readonly width: number; readonly height: number },
  box: { readonly width: number; readonly height: number },
  options: readonly OverlayRect[] | SafeOverlayOptions,
): SafeOverlayPlacement {
  const isOpts = !Array.isArray(options);
  const obstacles = isOpts ? (options as SafeOverlayOptions).obstacles : options;
  const anchor = normalizeOverlayAnchor(isOpts ? (options as SafeOverlayOptions).anchor : null);
  const m = isOpts ? ((options as SafeOverlayOptions).margin ?? 12) : 12;
  const [maxX, maxY] = [Math.max(m, vp.width - box.width - m), Math.max(m, vp.height - box.height - m)];
  const p = computeSafePadding(vp, obstacles, { base: m, gap: m });
  const bounds = {
    sL: p.left,
    sR: Math.max(m, vp.width - p.right - box.width),
    sT: p.top,
    sB: Math.max(m, vp.height - p.bottom - box.height),
    m,
    maxX,
    maxY,
  };

  let best: SafeOverlayPlacement = { left: m, top: m, width: box.width, height: box.height, overlapArea: 1e12 };
  let bestScore = 1e18;
  for (const [rx, ry] of collectOverlayCandidates(bounds, box, { obstacles, anchor })) {
    const rect = {
      left: Math.max(m, Math.min(maxX, rx)),
      top: Math.max(m, Math.min(maxY, ry)),
      width: box.width,
      height: box.height,
    };
    const { placement, score } = scoreCandidateRect(rect, obstacles, anchor);
    if (score < bestScore - 0.5) {
      bestScore = score;
      best = placement;
    }
  }
  return best;
}
