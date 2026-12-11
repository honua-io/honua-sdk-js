import { filter } from "@honua/sdk";
import type { FilterExpr, VisualizationPreset } from "@honua/sdk";
import type { BBox, Feature, Geometry, Position } from "geojson";

export const UI_PALETTES = {
  blues: ["#b8d8eb", "#74b3d8", "#3587be", "#125c96", "#083661"],
  "yl-or-rd": ["#fee5c2", "#fdbb74", "#f17942", "#d73827", "#8f0f19"],
  "teal-gold": ["#c8e6df", "#6ec0b5", "#278e8d", "#c78b2a", "#784412"],
  viridis: ["#440154", "#3b528b", "#21918c", "#5ec962", "#fde725"],
  "blue-neutral-rust": ["#1f5a8a", "#6ba3c9", "#e2e5e9", "#d98254", "#a63a1e"],
  "okabe-ito": ["#0072b2", "#e69f00", "#009e73", "#cc79a7", "#d55e00", "#56b4e9", "#8c6d1f"],
} as const satisfies Record<string, readonly string[]>;

export type UiPaletteName = keyof typeof UI_PALETTES;

export const DEFAULT_CHOROPLETH_PALETTE: readonly string[] = UI_PALETTES.blues;
export const DEFAULT_QUALITATIVE_PALETTE: readonly string[] = UI_PALETTES["okabe-ito"];
export const DEFAULT_HEATMAP_PALETTE: readonly string[] = ["#21918c", "#e69f00", "#d55e00"];
export const DEFAULT_NULL_COLOR = "#cbd5e1";
export const DEFAULT_NULL_COLOR_DARK = "#475569";
export const DEFAULT_OTHER_COLOR = "#94a3b8";
export const MAX_QUALITATIVE_CATEGORIES = 7;

export const BASEMAP_PALETTES: Record<
  string,
  { readonly bg: string; readonly land: string; readonly stroke: string; readonly dark: boolean }
> = {
  light: { bg: "#d7e1e7", land: "#e4e8e5", stroke: "#b3bfc6", dark: false },
  daylight: { bg: "#d7e1e7", land: "#e4e8e5", stroke: "#b3bfc6", dark: false },
  dark: { bg: "#121a22", land: "#1b2530", stroke: "#314254", dark: true },
  terrain: { bg: "#cfdbe0", land: "#dfe4d8", stroke: "#a8b4a0", dark: false },
  satellite: { bg: "#101b24", land: "#1b2b25", stroke: "#344e44", dark: true },
};

export const BASEMAP_STYLE_URLS: Readonly<Record<string, string>> = {
  light: "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json",
  daylight: "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json",
  dark: "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json",
  terrain: "https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json",
};

export function resolveBasemapPalette(basemap?: string | null) {
  const key = (basemap ?? "daylight").toLowerCase();
  return BASEMAP_PALETTES[key] ?? BASEMAP_PALETTES.daylight;
}

export function buildBlankBasemapStyle(basemap?: string | null): Record<string, unknown> {
  const key = (basemap ?? "daylight").toLowerCase();
  const pal = resolveBasemapPalette(key);
  return {
    version: 8,
    name: `honua-${key}`,
    sources: {},
    layers: [
      {
        id: "honua-bg",
        type: "background",
        paint: {
          "background-color": pal.bg,
        },
      },
    ],
  };
}

/**
 * Resolves a basemap preset name (`daylight`, `light`, `dark`, `terrain`, `satellite`, `none`)
 * or custom `https://` style URL into a real MapLibre GL style URL or v8 style spec.
 */
export function resolveBasemapStyleSpec(basemap?: string | null): string | Record<string, unknown> {
  const raw = (basemap ?? "daylight").trim();
  const key = raw.toLowerCase();
  if (!key || key === "none" || key === "blank") {
    return buildBlankBasemapStyle(key);
  }
  if (/^https?:\/\//i.test(raw)) {
    return raw;
  }
  if (key === "satellite") {
    return {
      version: 8,
      name: "honua-satellite",
      glyphs: "https://tiles.basemaps.cartocdn.com/fonts/{fontstack}/{range}.pbf",
      sources: {
        "honua-satellite-imagery": {
          type: "raster",
          tiles: [
            "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2021_3857/default/GoogleMapsCompatible/{z}/{y}/{x}.jpg",
          ],
          tileSize: 256,
          maxzoom: 14,
          attribution: "Sentinel-2 cloudless by EOX",
        },
      },
      layers: [
        { id: "honua-bg", type: "background", paint: { "background-color": "#0b1926" } },
        { id: "honua-satellite-imagery", type: "raster", source: "honua-satellite-imagery" },
      ],
    };
  }
  if (Object.hasOwn(BASEMAP_STYLE_URLS, key)) {
    return BASEMAP_STYLE_URLS[key];
  }
  return BASEMAP_STYLE_URLS.daylight;
}

export function resolveUiPalette(
  palette: readonly string[] | string | undefined,
  fallback: UiPaletteName = "blues",
): readonly string[] {
  if (typeof palette === "string") {
    const key = palette.trim().toLowerCase();
    if (Object.hasOwn(UI_PALETTES, key)) {
      return UI_PALETTES[key as UiPaletteName];
    }
    return UI_PALETTES[fallback];
  }
  if (Array.isArray(palette) && palette.length > 0) {
    return palette;
  }
  return UI_PALETTES[fallback];
}

export function resolveNullColor(explicit?: string, dark = false): string {
  return explicit ?? (dark ? DEFAULT_NULL_COLOR_DARK : DEFAULT_NULL_COLOR);
}

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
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

export function extractNumericValue(feature: Feature, field: string, normalizeBy?: string): number | null {
  const props = feature.properties as Record<string, unknown> | null;
  const raw = props?.[field];
  if (raw === null || raw === undefined || raw === "") return null;
  const num = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(num)) return null;
  if (normalizeBy) {
    const denomRaw = props?.[normalizeBy];
    if (denomRaw === null || denomRaw === undefined || denomRaw === "") return null;
    const denom = typeof denomRaw === "number" ? denomRaw : Number(denomRaw);
    if (!Number.isFinite(denom) || denom <= 0) return null;
    return num / denom;
  }
  return num;
}

export function computeNumericMinMax(
  features: readonly Feature[],
  field: string,
  normalizeBy?: string,
): readonly [number, number] {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const f of features) {
    const num = extractNumericValue(f, field, normalizeBy);
    if (num === null) continue;
    if (num < min) min = num;
    if (num > max) max = num;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 100];
  if (min === max) return [min, min + 1];
  return [min, max];
}

function niceRound(value: number): number {
  if (!Number.isFinite(value) || value === 0) return 0;
  const abs = Math.abs(value);
  if (abs >= 100) {
    const exp = 10 ** Math.max(0, Math.floor(Math.log10(abs)) - 2);
    return Math.round(value / exp) * exp;
  }
  return Number(value.toPrecision(3));
}

function dedupeBreaks(raw: readonly number[]): number[] {
  const out: number[] = [];
  for (const v of raw) {
    if (!Number.isFinite(v)) continue;
    const r = niceRound(v);
    if (out.length === 0 || r > out[out.length - 1]) out.push(r);
  }
  return out;
}

function computeJenks(sorted: readonly number[], classes: number): number[] {
  const sample =
    sorted.length <= 250
      ? sorted
      : Array.from({ length: 250 }, (_, i) => sorted[Math.floor((i * (sorted.length - 1)) / 249)]);
  const n = sample.length;
  const k = Math.max(2, Math.min(classes, n));
  const lower: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(k + 1).fill(0));
  const variance: number[][] = Array.from({ length: n + 1 }, () =>
    new Array<number>(k + 1).fill(Number.POSITIVE_INFINITY),
  );
  for (let i = 1; i <= k; i += 1) {
    lower[1][i] = 1;
    variance[1][i] = 0;
  }
  for (let l = 2; l <= n; l += 1) {
    let sum = 0;
    let sumSq = 0;
    let w = 0;
    for (let m = 1; m <= l; m += 1) {
      const idx = l - m + 1;
      const val = sample[idx - 1];
      w += 1;
      sum += val;
      sumSq += val * val;
      const v = Math.max(0, sumSq - (sum * sum) / w);
      const prev = idx - 1;
      if (prev !== 0) {
        for (let j = 2; j <= k; j += 1) {
          const cand = v + variance[prev][j - 1];
          if (variance[l][j] >= cand) {
            lower[l][j] = idx;
            variance[l][j] = cand;
          }
        }
      }
    }
    lower[l][1] = 1;
    variance[l][1] = Math.max(0, sumSq - (sum * sum) / w);
  }
  const raw: number[] = [];
  let cursor = n;
  for (let c = k; c >= 2; c -= 1) {
    const startIdx = lower[cursor][c] - 1;
    if (startIdx > 0 && startIdx < n) raw.unshift(sample[startIdx]);
    cursor = Math.max(1, lower[cursor][c] - 1);
  }
  return dedupeBreaks(raw);
}

export function computeAutoBreaks(
  features: readonly Feature[],
  field: string,
  buckets = 5,
  method: "quantile" | "equal-interval" | "jenks" | "manual" = "quantile",
  normalizeBy?: string,
): readonly number[] {
  const values: number[] = [];
  for (const f of features) {
    const num = extractNumericValue(f, field, normalizeBy);
    if (num !== null) values.push(num);
  }
  if (values.length === 0) return [25, 50, 75, 100];
  values.sort((a, b) => a - b);
  const min = values[0];
  const max = values[values.length - 1];
  if (min === max) return [niceRound(min)];

  const count = Math.max(2, Math.min(buckets, values.length));
  if (method === "equal-interval") {
    const step = (max - min) / count;
    const breaks = dedupeBreaks(Array.from({ length: count - 1 }, (_, i) => min + step * (i + 1)));
    return breaks.length > 0 ? breaks : [niceRound((min + max) / 2)];
  }
  if (method === "jenks") {
    const breaks = computeJenks(values, count);
    if (breaks.length > 0) return breaks;
  }

  const raw: number[] = [];
  for (let i = 1; i < count; i += 1) {
    const idx = Math.min(values.length - 1, Math.floor((values.length * i) / count));
    raw.push(values[idx]);
  }
  const breaks = dedupeBreaks(raw);
  return breaks.length > 0 ? breaks : [niceRound((min + max) / 2)];
}

/**
 * Evenly samples `count` colors spanning from the first to the last stop of `palette`
 * so 3-class and 4-class choropleths always use the full perceptual luminance range.
 */
export function sampleUiPalette(palette: readonly string[], count: number): readonly string[] {
  if (count <= 0 || palette.length === 0) return palette;
  if (count === palette.length) return palette;
  if (count === 1) return [palette[Math.floor(palette.length / 2)]];
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const idx = Math.round((i * (palette.length - 1)) / (count - 1));
    out.push(palette[Math.min(idx, palette.length - 1)]);
  }
  return out;
}

export function resolveChoroplethColor(
  value: unknown,
  breaks: readonly number[],
  palette: readonly string[] = DEFAULT_CHOROPLETH_PALETTE,
  nullColor: string = DEFAULT_NULL_COLOR,
): string {
  if (value === null || value === undefined || value === "") return nullColor;
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return nullColor;
  const sampled = sampleUiPalette(palette, breaks.length + 1);
  let bin = 0;
  for (let i = 0; i < breaks.length; i += 1) {
    if (num >= breaks[i]) bin = i + 1;
  }
  return sampled[Math.min(bin, sampled.length - 1)];
}

/**
 * Honest area-scaled proportional symbol radius (`Math.sqrt` scaling) so symbol area
 * scales linearly with value instead of exaggerating visual differences.
 */
export function resolveProportionalRadius(
  value: unknown,
  minVal: number,
  maxVal: number,
  minRadius = 5,
  maxRadius = 22,
): number {
  if (value === null || value === undefined || value === "") return minRadius;
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num) || maxVal <= minVal) return minRadius;
  const t = Math.max(0, Math.min(1, (num - minVal) / (maxVal - minVal)));
  const minArea = minRadius * minRadius;
  const maxArea = maxRadius * maxRadius;
  return Math.sqrt(minArea + t * (maxArea - minArea));
}

export interface GroupedCategoryResult {
  readonly primaryEntries: readonly { readonly category: string; readonly color: string; readonly count: number }[];
  readonly colorMap: Readonly<Record<string, string>>;
  readonly otherCategories: readonly string[];
  readonly otherCount: number;
  readonly otherLabel: string;
  readonly otherColor: string;
  readonly nullCount: number;
}

/**
 * Groups categorical values into at most `maxCategories` (default 7) distinct colorblind-safe hues,
 * collapsing overflow categories into a neutral `"Other"` group and counting missing/null values separately.
 */
export function groupCategoriesWithOverflow(
  allFeatures: readonly Feature[],
  scopeFeatures: readonly Feature[],
  field: string,
  options?: {
    readonly explicitCategories?: Readonly<Record<string, string>>;
    readonly fallbackColors?: Readonly<Record<string, string>>;
    readonly palette?: readonly string[] | string;
    readonly maxCategories?: number;
    readonly otherLabel?: string;
    readonly otherColor?: string;
  },
): GroupedCategoryResult {
  const palette = resolveUiPalette(options?.palette, "okabe-ito");
  const maxCats = Math.max(1, options?.maxCategories ?? MAX_QUALITATIVE_CATEGORIES);
  const otherLabel = options?.otherLabel ?? "Other";
  const otherColor = options?.otherColor ?? DEFAULT_OTHER_COLOR;

  const globalCounts = new Map<string, number>();
  for (const f of allFeatures) {
    const raw = (f.properties as Record<string, unknown> | null)?.[field];
    if (raw === undefined || raw === null || raw === "") continue;
    const key = String(raw);
    globalCounts.set(key, (globalCounts.get(key) ?? 0) + 1);
  }

  const scopeCounts = new Map<string, number>();
  let nullCount = 0;
  for (const f of scopeFeatures) {
    const raw = (f.properties as Record<string, unknown> | null)?.[field];
    if (raw === undefined || raw === null || raw === "") {
      nullCount += 1;
      continue;
    }
    const key = String(raw);
    scopeCounts.set(key, (scopeCounts.get(key) ?? 0) + 1);
  }

  // Build ordered candidate list: explicit categories first, then global categories by descending frequency
  const orderedKeys: string[] = [];
  const seen = new Set<string>();
  if (options?.explicitCategories) {
    for (const k of Object.keys(options.explicitCategories)) {
      if (!seen.has(k)) {
        seen.add(k);
        orderedKeys.push(k);
      }
    }
  }
  const byFreq = [...globalCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  for (const [k] of byFreq) {
    if (!seen.has(k)) {
      seen.add(k);
      orderedKeys.push(k);
    }
  }
  for (const k of scopeCounts.keys()) {
    if (!seen.has(k)) {
      seen.add(k);
      orderedKeys.push(k);
    }
  }

  const primaryKeys = orderedKeys.slice(0, maxCats);
  const otherCategories = orderedKeys.slice(maxCats);
  const colorMap: Record<string, string> = {};
  const primaryEntries: { category: string; color: string; count: number }[] = [];

  for (let i = 0; i < primaryKeys.length; i += 1) {
    const cat = primaryKeys[i];
    const color =
      options?.explicitCategories?.[cat] ??
      (options?.fallbackColors?.[cat] && options.fallbackColors[cat] !== otherColor
        ? options.fallbackColors[cat]
        : palette[i % palette.length]);
    colorMap[cat] = color;
    primaryEntries.push({ category: cat, color, count: scopeCounts.get(cat) ?? 0 });
  }

  let otherCount = 0;
  for (const cat of otherCategories) {
    colorMap[cat] = otherColor;
    otherCount += scopeCounts.get(cat) ?? 0;
  }

  return {
    primaryEntries,
    colorMap,
    otherCategories,
    otherCount,
    otherLabel,
    otherColor,
    nullCount,
  };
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
  classificationAttr?: string | null,
  unitAttr?: string | null,
): VisualizationPreset | null {
  if (!presetKind) return null;
  const kind = presetKind.trim().toLowerCase();
  const trimmedPal = paletteAttr?.trim();
  const palette: readonly string[] | undefined = trimmedPal
    ? Object.hasOwn(UI_PALETTES, trimmedPal.toLowerCase())
      ? UI_PALETTES[trimmedPal.toLowerCase() as UiPaletteName]
      : trimmedPal
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
    : undefined;
  const unit = unitAttr?.trim() || undefined;

  if (kind === "choropleth") {
    const f = field ?? "value";
    const explicitBreaks = parseCsvNumbers(breaksAttr ?? null);
    const method =
      classificationAttr === "equal-interval" ||
      classificationAttr === "jenks" ||
      classificationAttr === "manual" ||
      classificationAttr === "quantile"
        ? classificationAttr
        : "quantile";
    const breaks =
      explicitBreaks.length > 0 ? explicitBreaks : computeAutoBreaks(features, f, palette?.length ?? 5, method);
    return {
      kind: "choropleth",
      field: f,
      breaks,
      classification: explicitBreaks.length > 0 ? "manual" : method,
      ...(palette ? { palette } : {}),
      ...(unit ? { unit } : {}),
    };
  }
  if (kind === "categorical") {
    const f = field ?? "category";
    return {
      kind: "categorical",
      field: f,
      ...(categoryColors ? { categories: categoryColors } : {}),
      ...(palette ? { palette } : {}),
      ...(unit ? { unit } : {}),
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
      ...(unit ? { unit } : {}),
    };
  }
  if (kind === "heatmap") {
    return {
      kind: "heatmap",
      ...(field ? { weightField: field } : {}),
      ...(palette ? { palette } : {}),
      ...(unit ? { unit } : {}),
    };
  }
  if (kind === "cluster") {
    return {
      kind: "cluster",
      ...(palette?.[0] ? { color: palette[0] } : {}),
      ...(palette ? { palette } : {}),
      ...(unit ? { unit } : {}),
    };
  }
  return null;
}
