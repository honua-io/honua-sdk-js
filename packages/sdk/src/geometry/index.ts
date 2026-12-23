/**
 * Distances, areas, buffers, intersections, centroids and bounding boxes without a dependency.
 * @packageDocumentation
 */

import type { BBox, Feature, Geometry, Polygon, Position } from "geojson";
import {
  computeFeaturesBBox,
  computeGeometryBBox,
  geometryIntersects,
  hasGeometry,
  pointInPolygon,
  visitPositions,
} from "../filter.js";
import { loadLibrary } from "../optional-peer.js";
import { decodeWkb } from "../wkb.js";

export { computeFeaturesBBox, computeGeometryBBox, decodeWkb, geometryIntersects, hasGeometry, pointInPolygon };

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
  const hull = computeConvexHullRing(cloud);
  if (hull.length === 0) {
    return { type: "Polygon", coordinates: [[]] };
  }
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

type Reproject = (from: string, to: string, position: [number, number]) => [number, number];

export async function reprojectPoint(
  point: readonly [number, number],
  fromCrs: string,
  toCrs = "EPSG:4326",
): Promise<[number, number]> {
  if (fromCrs === toCrs) return [point[0], point[1]];
  const library = await loadLibrary<Reproject & { readonly default?: Reproject }>("proj4", {
    protocol: "geometry",
    id: `${fromCrs} to ${toCrs}`,
  });
  const proj4 = library.default ?? library;
  const [x, y] = proj4(fromCrs, toCrs, [point[0], point[1]]);
  return [x, y];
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

export function bboxFromCenterZoom(center: readonly [number, number], zoom: number, aspect = 800 / 520): BBox {
  const latDeg = 180 / 2 ** Math.max(0, zoom);
  const lngDeg = (latDeg * aspect) / Math.max(0.2, Math.cos((center[1] * Math.PI) / 180));
  return [center[0] - lngDeg / 2, center[1] - latDeg / 2, center[0] + lngDeg / 2, center[1] + latDeg / 2];
}

function clipRingByHalfPlane(ring: readonly Position[], splitLng: number, side: "left" | "right"): Position[] {
  if (ring.length < 3) return [];
  const inside = (p: Position) => (side === "left" ? p[0] <= splitLng : p[0] >= splitLng);
  const hit = (a: Position, b: Position): Position => {
    const dx = b[0] - a[0];
    return Math.abs(dx) < 1e-12 ? [splitLng, a[1]] : [splitLng, a[1] + ((splitLng - a[0]) / dx) * (b[1] - a[1])];
  };
  const out: Position[] = [];
  for (let i = 0; i < ring.length; i += 1) {
    const curr = ring[i];
    const prev = ring[(i + ring.length - 1) % ring.length];
    const ci = inside(curr);
    const pi = inside(prev);
    if (ci) {
      if (!pi) out.push(hit(prev, curr));
      out.push(curr);
    } else if (pi) out.push(hit(prev, curr));
  }
  if (out.length < 3) return [];
  if (out[0][0] !== out[out.length - 1][0] || out[0][1] !== out[out.length - 1][1]) out.push([out[0][0], out[0][1]]);
  return out;
}

export function clipFeaturesByLng(features: readonly Feature[], splitLng: number, side: "left" | "right"): Feature[] {
  const okLng = (x: number) => (side === "left" ? x <= splitLng : x >= splitLng);
  const clipPoly = (rings: readonly Position[][]) =>
    rings.map((r) => clipRingByHalfPlane(r, splitLng, side)).filter((r) => r.length >= 4);
  const out: Feature[] = [];
  for (const f of features) {
    const g = f.geometry;
    if (!g) continue;
    let clipped: Geometry | null = g;
    if (g.type === "Point") clipped = okLng(g.coordinates[0]) ? g : null;
    else if (g.type === "Polygon") {
      const r = clipPoly(g.coordinates);
      clipped = r.length ? { type: "Polygon", coordinates: r } : null;
    } else if (g.type === "MultiPolygon") {
      const p = g.coordinates.map(clipPoly).filter((x) => x.length > 0);
      clipped = p.length ? { type: "MultiPolygon", coordinates: p } : null;
    } else if (g.type === "LineString") {
      const pts = g.coordinates.filter((p) => okLng(p[0]));
      clipped = pts.length >= 2 ? { type: "LineString", coordinates: pts } : null;
    }
    if (clipped) out.push({ ...f, geometry: clipped });
  }
  return out;
}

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
