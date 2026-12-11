import { filter } from "@honua/sdk";
import type { FilterExpr, VisualizationPreset } from "@honua/sdk";
import type { BBox, Feature, Geometry, Position } from "geojson";

export const DEFAULT_CHOROPLETH_PALETTE: readonly string[] = ["#e0f2fe", "#7dd3fc", "#38bdf8", "#0284c7", "#075985"];

export const DEFAULT_HEATMAP_PALETTE: readonly string[] = ["#38bdf8", "#f59e0b", "#dc2626"];

export const BASEMAP_PALETTES: Record<
  string,
  { readonly bg: string; readonly land: string; readonly stroke: string; readonly dark: boolean }
> = {
  light: { bg: "#d8e6f0", land: "#edf2ee", stroke: "#b2c5bb", dark: false },
  daylight: { bg: "#d8e6f0", land: "#edf2ee", stroke: "#b2c5bb", dark: false },
  dark: { bg: "#0b1926", land: "#152536", stroke: "#294159", dark: true },
  terrain: { bg: "#cfe2e8", land: "#e5ebd8", stroke: "#9eb398", dark: false },
  satellite: { bg: "#0b1d2c", land: "#1b3329", stroke: "#315445", dark: true },
};

export function resolveBasemapPalette(basemap?: string | null) {
  const key = (basemap ?? "daylight").toLowerCase();
  return BASEMAP_PALETTES[key] ?? BASEMAP_PALETTES.daylight;
}

export function isTruthyAttr(el: Element, name: string): boolean {
  if (!el.hasAttribute(name)) return false;
  const val = el.getAttribute(name);
  return val !== "false" && val !== "0";
}

export function parseCsvNumbers(attr: string | null): number[] {
  if (!attr) return [];
  return attr
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n));
}

export function computeNumericMinMax(features: readonly Feature[], field: string): readonly [number, number] {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const f of features) {
    const raw = (f.properties as Record<string, unknown> | null)?.[field];
    const num = typeof raw === "number" ? raw : Number(raw);
    if (!Number.isFinite(num)) continue;
    if (num < min) min = num;
    if (num > max) max = num;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 100];
  if (min === max) return [min, min + 1];
  return [min, max];
}

export function computeAutoBreaks(features: readonly Feature[], field: string, buckets = 5): readonly number[] {
  const values: number[] = [];
  for (const f of features) {
    const raw = (f.properties as Record<string, unknown> | null)?.[field];
    const num = typeof raw === "number" ? raw : Number(raw);
    if (Number.isFinite(num)) values.push(num);
  }
  if (values.length === 0) return [25, 50, 75, 100];
  values.sort((a, b) => a - b);
  const breaks: number[] = [];
  const count = Math.max(2, buckets);
  for (let i = 1; i < count; i += 1) {
    const idx = Math.min(values.length - 1, Math.floor((values.length * i) / count));
    const v = values[idx];
    if (breaks.length === 0 || v > breaks[breaks.length - 1]) {
      breaks.push(Number(v.toPrecision(3)));
    }
  }
  if (breaks.length === 0) {
    const [min, max] = computeNumericMinMax(features, field);
    return [min + (max - min) * 0.5];
  }
  return breaks;
}

export function resolveChoroplethColor(
  value: unknown,
  breaks: readonly number[],
  palette: readonly string[] = DEFAULT_CHOROPLETH_PALETTE,
): string {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return palette[0];
  let bin = 0;
  for (let i = 0; i < breaks.length; i += 1) {
    if (num >= breaks[i]) bin = i + 1;
  }
  return palette[Math.min(bin, palette.length - 1)];
}

export function resolveProportionalRadius(
  value: unknown,
  minVal: number,
  maxVal: number,
  minRadius = 5,
  maxRadius = 22,
): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num) || maxVal <= minVal) return minRadius;
  const t = Math.max(0, Math.min(1, (num - minVal) / (maxVal - minVal)));
  return minRadius + t * (maxRadius - minRadius);
}

/**
 * Parses concise declarative filter expressions like:
 * `zone=Watershed`, `risk_score>=70`, `value<500000`, `status!=Closed`, `name~Maui`, or `a=1;b>=2`.
 */
export function parseDeclarativeFilter(raw: string | null | undefined): FilterExpr | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toLowerCase() === "none" || trimmed.toLowerCase() === "clear") return null;

  const parts = trimmed
    .split(";")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const exprs: FilterExpr[] = [];

  for (const part of parts) {
    const m = part.match(/^([A-Za-z_][A-Za-z0-9_.-]*)\s*(>=|<=|!=|<>|=|>|<|~)\s*(.+)$/);
    if (!m) continue;
    const field = m[1];
    const op = m[2];
    const rawVal = m[3].trim().replace(/^["']|["']$/g, "");
    const numVal = Number(rawVal);
    const parsedVal: string | number | boolean =
      rawVal === "true"
        ? true
        : rawVal === "false"
          ? false
          : rawVal !== "" && Number.isFinite(numVal)
            ? numVal
            : rawVal;

    if (op === ">=") exprs.push(filter.gte(field, typeof parsedVal === "boolean" ? rawVal : parsedVal));
    else if (op === "<=") exprs.push(filter.lte(field, typeof parsedVal === "boolean" ? rawVal : parsedVal));
    else if (op === ">") exprs.push(filter.gt(field, typeof parsedVal === "boolean" ? rawVal : parsedVal));
    else if (op === "<") exprs.push(filter.lt(field, typeof parsedVal === "boolean" ? rawVal : parsedVal));
    else if (op === "!=" || op === "<>") exprs.push(filter.neq(field, parsedVal));
    else if (op === "~") exprs.push(filter.like(field, `%${rawVal}%`));
    else exprs.push(filter.eq(field, parsedVal));
  }

  if (exprs.length === 0) return null;
  return exprs.length === 1 ? exprs[0] : filter.and(...exprs);
}

/**
 * Estimates a geographic BBox for a center + zoom level (used by SVG fallback & headless environments).
 */
export function bboxFromCenterZoom(center: readonly [number, number], zoom: number, aspect = 800 / 520): BBox {
  const latDeg = 180 / 2 ** Math.max(0, zoom);
  const cosLat = Math.max(0.2, Math.cos((center[1] * Math.PI) / 180));
  const lngDeg = (latDeg * aspect) / cosLat;
  return [center[0] - lngDeg / 2, center[1] - latDeg / 2, center[0] + lngDeg / 2, center[1] + latDeg / 2];
}

function clipRingByHalfPlane(ring: readonly Position[], splitLng: number, side: "left" | "right"): Position[] {
  if (ring.length < 3) return [];
  const inside = (p: Position) => (side === "left" ? p[0] <= splitLng : p[0] >= splitLng);
  const intersect = (a: Position, b: Position): Position => {
    const dx = b[0] - a[0];
    if (Math.abs(dx) < 1e-12) return [splitLng, a[1]];
    const t = (splitLng - a[0]) / dx;
    return [splitLng, a[1] + t * (b[1] - a[1])];
  };

  const out: Position[] = [];
  for (let i = 0; i < ring.length; i += 1) {
    const curr = ring[i];
    const prev = ring[(i + ring.length - 1) % ring.length];
    const currIn = inside(curr);
    const prevIn = inside(prev);
    if (currIn) {
      if (!prevIn) out.push(intersect(prev, curr));
      out.push(curr);
    } else if (prevIn) {
      out.push(intersect(prev, curr));
    }
  }
  if (out.length < 3) return [];
  const first = out[0];
  const last = out[out.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    out.push([first[0], first[1]]);
  }
  return out;
}

function clipGeometryByLng(geometry: Geometry, splitLng: number, side: "left" | "right"): Geometry | null {
  if (geometry.type === "Point") {
    const ok = side === "left" ? geometry.coordinates[0] <= splitLng : geometry.coordinates[0] >= splitLng;
    return ok ? geometry : null;
  }
  if (geometry.type === "Polygon") {
    const rings = geometry.coordinates
      .map((ring) => clipRingByHalfPlane(ring, splitLng, side))
      .filter((r) => r.length >= 4);
    return rings.length > 0 ? { type: "Polygon", coordinates: rings } : null;
  }
  if (geometry.type === "MultiPolygon") {
    const polys = geometry.coordinates
      .map((poly) => poly.map((ring) => clipRingByHalfPlane(ring, splitLng, side)).filter((r) => r.length >= 4))
      .filter((p) => p.length > 0);
    return polys.length > 0 ? { type: "MultiPolygon", coordinates: polys } : null;
  }
  if (geometry.type === "LineString") {
    const pts = geometry.coordinates.filter((p) => (side === "left" ? p[0] <= splitLng : p[0] >= splitLng));
    return pts.length >= 2 ? { type: "LineString", coordinates: pts } : null;
  }
  return geometry;
}

/**
 * Half-plane spatial clipping at `splitLng` for razor-sharp single-canvas MapLibre `<honua-swipe>` comparison.
 */
export function clipFeaturesByLng(features: readonly Feature[], splitLng: number, side: "left" | "right"): Feature[] {
  const out: Feature[] = [];
  for (const f of features) {
    if (!f.geometry) continue;
    const clipped = clipGeometryByLng(f.geometry, splitLng, side);
    if (clipped) {
      out.push({ ...f, geometry: clipped });
    }
  }
  return out;
}

export function buildPresetFromAttributes(
  presetKind: string | null,
  field: string | null,
  features: readonly Feature[],
  breaksAttr?: string | null,
  paletteAttr?: string | null,
  categoryColors?: Readonly<Record<string, string>>,
): VisualizationPreset | null {
  if (!presetKind) return null;
  const kind = presetKind.trim().toLowerCase();
  const palette = paletteAttr
    ? paletteAttr
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : undefined;

  if (kind === "choropleth") {
    const f = field ?? "value";
    const explicitBreaks = parseCsvNumbers(breaksAttr ?? null);
    const breaks = explicitBreaks.length > 0 ? explicitBreaks : computeAutoBreaks(features, f);
    return { kind: "choropleth", field: f, breaks, ...(palette ? { palette } : {}) };
  }
  if (kind === "categorical") {
    const f = field ?? "category";
    return {
      kind: "categorical",
      field: f,
      ...(categoryColors ? { categories: categoryColors } : {}),
      ...(palette ? { palette } : {}),
    };
  }
  if (kind === "proportional-symbol") {
    const f = field ?? "value";
    const [minValue, maxValue] = computeNumericMinMax(features, f);
    return {
      kind: "proportional-symbol",
      field: f,
      minValue,
      maxValue,
      ...(palette?.[0] ? { color: palette[0] } : {}),
    };
  }
  if (kind === "heatmap") {
    return {
      kind: "heatmap",
      ...(field ? { weightField: field } : {}),
      ...(palette ? { palette } : {}),
    };
  }
  if (kind === "cluster") {
    return {
      kind: "cluster",
      ...(palette?.[0] ? { color: palette[0] } : {}),
      ...(palette ? { palette } : {}),
    };
  }
  return null;
}
