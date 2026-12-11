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

const LIGHT_BM = { bg: "#d7e1e7", land: "#e4e8e5", stroke: "#b3bfc6", dark: false };
export const BASEMAP_PALETTES: Record<
  string,
  { readonly bg: string; readonly land: string; readonly stroke: string; readonly dark: boolean }
> = {
  light: LIGHT_BM,
  daylight: LIGHT_BM,
  dark: { bg: "#121a22", land: "#1b2530", stroke: "#314254", dark: true },
  terrain: { bg: "#cfdbe0", land: "#dfe4d8", stroke: "#a8b4a0", dark: false },
  satellite: { bg: "#101b24", land: "#1b2b25", stroke: "#344e44", dark: true },
};

const CARTO = "https://basemaps.cartocdn.com/gl/";
export const BASEMAP_STYLE_URLS: Readonly<Record<string, string>> = {
  light: `${CARTO}positron-gl-style/style.json`,
  daylight: `${CARTO}positron-gl-style/style.json`,
  dark: `${CARTO}dark-matter-gl-style/style.json`,
  terrain: `${CARTO}voyager-gl-style/style.json`,
};

export function resolveBasemapPalette(basemap?: string | null) {
  return BASEMAP_PALETTES[(basemap ?? "daylight").toLowerCase()] ?? LIGHT_BM;
}

export function buildBlankBasemapStyle(basemap?: string | null): Record<string, unknown> {
  const key = (basemap ?? "daylight").toLowerCase();
  return {
    version: 8,
    name: `honua-${key}`,
    sources: {},
    layers: [{ id: "honua-bg", type: "background", paint: { "background-color": resolveBasemapPalette(key).bg } }],
  };
}

export function resolveBasemapStyleSpec(basemap?: string | null): string | Record<string, unknown> {
  const raw = (basemap ?? "daylight").trim();
  const key = raw.toLowerCase();
  if (!key || key === "none" || key === "blank") return buildBlankBasemapStyle(key);
  if (/^https?:\/\//i.test(raw)) return raw;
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
  return BASEMAP_STYLE_URLS[key] ?? BASEMAP_STYLE_URLS.daylight;
}

export function resolveUiPalette(
  palette: readonly string[] | string | undefined,
  fallback: UiPaletteName = "blues",
): readonly string[] {
  if (typeof palette === "string") {
    const key = palette.trim().toLowerCase();
    return Object.hasOwn(UI_PALETTES, key) ? UI_PALETTES[key as UiPaletteName] : UI_PALETTES[fallback];
  }
  return Array.isArray(palette) && palette.length > 0 ? palette : UI_PALETTES[fallback];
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
  return attr
    ? attr
        .split(",")
        .map((s) => Number(s.trim()))
        .filter(Number.isFinite)
    : [];
}

export function openRing(ring: readonly number[][]): Array<[number, number]> {
  const closed = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1];
  return (closed ? ring.slice(0, -1) : ring).map((p) => [p[0], p[1]]);
}

export function isCategoricalField(features: readonly Feature[], field: string): boolean {
  let hasStr = false;
  for (const f of features) {
    const raw = (f.properties as Record<string, unknown> | null)?.[field];
    if (raw === null || raw === undefined || raw === "") continue;
    if (typeof raw === "number" || (typeof raw === "string" && Number.isFinite(Number(raw)))) return false;
    if (typeof raw === "string") hasStr = true;
  }
  return hasStr;
}

export function extractNumericValue(feature: Feature, field: string, normalizeBy?: string): number | null {
  const props = feature.properties as Record<string, unknown> | null;
  const raw = props?.[field];
  if (raw === null || raw === undefined || raw === "") return null;
  const num = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(num)) return null;
  if (!normalizeBy) return num;
  const dRaw = props?.[normalizeBy];
  if (dRaw === null || dRaw === undefined || dRaw === "") return null;
  const d = typeof dRaw === "number" ? dRaw : Number(dRaw);
  return Number.isFinite(d) && d > 0 ? num / d : null;
}

export function computeNumericMinMax(
  features: readonly Feature[],
  field: string,
  normalizeBy?: string,
): readonly [number, number] {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const f of features) {
    const n = extractNumericValue(f, field, normalizeBy);
    if (n !== null) {
      if (n < min) min = n;
      if (n > max) max = n;
    }
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 100];
  return min === max ? [min, min + 1] : [min, max];
}

const niceRound = (v: number): number => {
  if (!Number.isFinite(v) || v === 0) return 0;
  const a = Math.abs(v);
  if (a >= 100) {
    const e = 10 ** Math.max(0, Math.floor(Math.log10(a)) - 2);
    return Math.round(v / e) * e;
  }
  return Number(v.toPrecision(3));
};

const dedupeBreaks = (raw: readonly number[]): number[] => {
  const out: number[] = [];
  for (const v of raw) {
    if (!Number.isFinite(v)) continue;
    const r = niceRound(v);
    if (out.length === 0 || r > out[out.length - 1]) out.push(r);
  }
  return out;
};

function computeJenks(sorted: readonly number[], classes: number): number[] {
  const s =
    sorted.length <= 250
      ? sorted
      : Array.from({ length: 250 }, (_, i) => sorted[Math.floor((i * (sorted.length - 1)) / 249)]);
  const n = s.length;
  const k = Math.max(2, Math.min(classes, n));
  const lo = Array.from({ length: n + 1 }, () => new Array<number>(k + 1).fill(0));
  const va = Array.from({ length: n + 1 }, () => new Array<number>(k + 1).fill(Number.POSITIVE_INFINITY));
  for (let i = 1; i <= k; i += 1) {
    lo[1][i] = 1;
    va[1][i] = 0;
  }
  for (let l = 2; l <= n; l += 1) {
    let sum = 0;
    let sumSq = 0;
    let w = 0;
    for (let m = 1; m <= l; m += 1) {
      const idx = l - m + 1;
      const val = s[idx - 1];
      w += 1;
      sum += val;
      sumSq += val * val;
      const v = Math.max(0, sumSq - (sum * sum) / w);
      const prev = idx - 1;
      if (prev !== 0) {
        for (let j = 2; j <= k; j += 1) {
          const c = v + va[prev][j - 1];
          if (va[l][j] >= c) {
            lo[l][j] = idx;
            va[l][j] = c;
          }
        }
      }
    }
    lo[l][1] = 1;
    va[l][1] = Math.max(0, sumSq - (sum * sum) / w);
  }
  const raw: number[] = [];
  let cur = n;
  for (let c = k; c >= 2; c -= 1) {
    const si = lo[cur][c] - 1;
    if (si > 0 && si < n) raw.unshift(s[si]);
    cur = Math.max(1, lo[cur][c] - 1);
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
  const vals = features
    .map((f) => extractNumericValue(f, field, normalizeBy))
    .filter((n): n is number => n !== null)
    .sort((a, b) => a - b);
  if (vals.length === 0) return [25, 50, 75, 100];
  const [min, max] = [vals[0], vals[vals.length - 1]];
  if (min === max) return [niceRound(min)];
  const count = Math.max(2, Math.min(buckets, vals.length));
  const raw =
    method === "equal-interval"
      ? Array.from({ length: count - 1 }, (_, i) => min + ((max - min) / count) * (i + 1))
      : method === "jenks"
        ? computeJenks(vals, count)
        : Array.from(
            { length: count - 1 },
            (_, i) => vals[Math.min(vals.length - 1, Math.floor((vals.length * (i + 1)) / count))],
          );
  const breaks = method === "jenks" ? raw : dedupeBreaks(raw);
  return breaks.length > 0 ? breaks : [niceRound((min + max) / 2)];
}

export function sampleUiPalette(palette: readonly string[], count: number): readonly string[] {
  if (count <= 0 || palette.length === 0 || count === palette.length) return palette;
  if (count === 1) return [palette[Math.floor(palette.length / 2)]];
  return Array.from(
    { length: count },
    (_, i) => palette[Math.min(Math.round((i * (palette.length - 1)) / (count - 1)), palette.length - 1)],
  );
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
  for (let i = 0; i < breaks.length; i += 1) if (num >= breaks[i]) bin = i + 1;
  return sampled[Math.min(bin, sampled.length - 1)];
}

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
  return Math.sqrt(minRadius * minRadius + t * (maxRadius * maxRadius - minRadius * minRadius));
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

  const tally = (list: readonly Feature[]) => {
    const counts = new Map<string, number>();
    let nulls = 0;
    for (const f of list) {
      const raw = (f.properties as Record<string, unknown> | null)?.[field];
      if (raw === undefined || raw === null || raw === "") nulls += 1;
      else counts.set(String(raw), (counts.get(String(raw)) ?? 0) + 1);
    }
    return { counts, nulls };
  };
  const globalCounts = tally(allFeatures).counts;
  const { counts: scopeCounts, nulls: nullCount } = tally(scopeFeatures);

  const ordered = new Set<string>([
    ...Object.keys(options?.explicitCategories ?? {}),
    ...[...globalCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k]) => k),
    ...scopeCounts.keys(),
  ]);
  const keys = [...ordered];
  const primaryKeys = keys.slice(0, maxCats);
  const otherCategories = keys.slice(maxCats);
  const colorMap: Record<string, string> = {};
  const primaryEntries = primaryKeys.map((cat, i) => {
    const fb = options?.fallbackColors?.[cat];
    const color = options?.explicitCategories?.[cat] ?? (fb && fb !== otherColor ? fb : palette[i % palette.length]);
    colorMap[cat] = color;
    return { category: cat, color, count: scopeCounts.get(cat) ?? 0 };
  });
  let otherCount = 0;
  for (const cat of otherCategories) {
    colorMap[cat] = otherColor;
    otherCount += scopeCounts.get(cat) ?? 0;
  }
  return { primaryEntries, colorMap, otherCategories, otherCount, otherLabel, otherColor, nullCount };
}

export function parseDeclarativeFilter(raw: string | null | undefined): FilterExpr | null {
  const trimmed = raw?.trim();
  if (!trimmed || /^(?:none|clear)$/i.test(trimmed)) return null;
  const coerce = (t: string): string | number | boolean => {
    const s = t.trim().replace(/^["']|["']$/g, "");
    if (s === "true") return true;
    if (s === "false") return false;
    const n = Number(s);
    return s !== "" && Number.isFinite(n) ? n : s;
  };
  const exprs: FilterExpr[] = [];
  for (const part of trimmed.split(";")) {
    const m = part.trim().match(/^([A-Za-z_][A-Za-z0-9_.-]*)\s*(>=|<=|!=|<>|=|>|<|~)\s*(.+)$/);
    if (!m) continue;
    const [, field, op, rawVal0] = m;
    const rawVal = rawVal0.trim().replace(/^["']|["']$/g, "");
    if ((op === "=" || op === "!=" || op === "<>") && rawVal.includes("|")) {
      const vals = rawVal
        .split("|")
        .map((s) => s.trim())
        .filter(Boolean)
        .map(coerce);
      if (vals.length > 0) {
        const e = filter.in(field, vals);
        exprs.push(op === "=" ? e : filter.not(e));
        continue;
      }
    }
    const v = coerce(rawVal);
    const nv = typeof v === "boolean" ? rawVal : v;
    exprs.push(
      op === ">="
        ? filter.gte(field, nv)
        : op === "<="
          ? filter.lte(field, nv)
          : op === ">"
            ? filter.gt(field, nv)
            : op === "<"
              ? filter.lt(field, nv)
              : op === "!=" || op === "<>"
                ? filter.neq(field, v)
                : op === "~"
                  ? filter.like(field, `%${rawVal}%`)
                  : filter.eq(field, v),
    );
  }
  return exprs.length === 0 ? null : exprs.length === 1 ? exprs[0] : filter.and(...exprs);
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

export function buildPresetFromAttributes(
  presetKind: string | null,
  field: string | null,
  features: readonly Feature[],
  breaksAttr?: string | null,
  paletteAttr?: string | null,
  categoryColors?: Readonly<Record<string, string>>,
  classificationAttr?: string | null,
  unitAttr?: string | null,
  normalizeByAttr?: string | null,
  colorFieldAttr?: string | null,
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
  const normalizeBy = normalizeByAttr?.trim() || undefined;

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
      explicitBreaks.length > 0
        ? explicitBreaks
        : computeAutoBreaks(features, f, palette?.length ?? 5, method, normalizeBy);
    return {
      kind: "choropleth",
      field: f,
      breaks,
      classification: explicitBreaks.length > 0 ? "manual" : method,
      ...(normalizeBy ? { normalizeBy } : {}),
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
    const [minValue, maxValue] = computeNumericMinMax(features, f, normalizeBy);
    return {
      kind: "proportional-symbol",
      field: f,
      minValue,
      maxValue,
      ...(normalizeBy ? { normalizeBy } : {}),
      ...(palette?.[0] ? { color: palette[0] } : {}),
      ...(unit ? { unit } : {}),
    };
  }
  if (kind === "extrusion") {
    const f = field ?? "height";
    const cf = colorFieldAttr?.trim() || undefined;
    const explicitBreaks = parseCsvNumbers(breaksAttr ?? null);
    return {
      kind: "extrusion",
      heightField: f,
      ...(cf ? { colorField: cf } : {}),
      ...(explicitBreaks.length > 0 ? { breaks: explicitBreaks } : {}),
      ...(palette ? { palette } : {}),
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
