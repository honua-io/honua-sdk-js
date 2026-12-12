import { filter } from "@honua/sdk";
import type { FilterExpr, VisualizationPreset } from "@honua/sdk";
import {
  DEFAULT_CATEGORICAL_PALETTE,
  DEFAULT_CHOROPLETH_PALETTE,
  DEFAULT_HEATMAP_PALETTE,
  DEFAULT_NULL_COLOR,
  DEFAULT_NULL_COLOR_DARK,
  DEFAULT_OTHER_COLOR,
  HONUA_PALETTES,
  type HonuaPaletteName,
  MAX_QUALITATIVE_CATEGORIES,
  MUTED_BASEMAP_PALETTES,
  classifyBreaks,
  computeAreaScaledRadius,
  resolveBasemapStyle,
  resolveMutedBasemapPalette,
  resolvePalette,
  samplePalette,
} from "@honua/sdk/carto";
import { bboxFromCenterZoom, clipFeaturesByLng } from "@honua/sdk/geometry";
import type { Feature } from "geojson";

export {
  DEFAULT_CHOROPLETH_PALETTE,
  DEFAULT_HEATMAP_PALETTE,
  DEFAULT_NULL_COLOR,
  DEFAULT_NULL_COLOR_DARK,
  DEFAULT_OTHER_COLOR,
  MAX_QUALITATIVE_CATEGORIES,
  bboxFromCenterZoom,
  clipFeaturesByLng,
};

export const UI_PALETTES = HONUA_PALETTES;
export type UiPaletteName = HonuaPaletteName;
export const DEFAULT_QUALITATIVE_PALETTE: readonly string[] = DEFAULT_CATEGORICAL_PALETTE;
export const BASEMAP_PALETTES = MUTED_BASEMAP_PALETTES;
export const resolveBasemapPalette = resolveMutedBasemapPalette;
export const resolveUiPalette = resolvePalette;
export const sampleUiPalette = samplePalette;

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
  if (key === "satellite" || key === "paper" || Object.hasOwn(MUTED_BASEMAP_PALETTES, key)) {
    return resolveBasemapStyle(key);
  }
  return resolveBasemapStyle("daylight");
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
  const p = feature.properties as Record<string, unknown> | null;
  const toN = (v: unknown) => {
    if (v === null || v === undefined || v === "") return null;
    const n = typeof v === "number" ? v : Number(v);
    return Number.isFinite(n) ? n : null;
  };
  const num = toN(p?.[field]);
  if (num === null || !normalizeBy) return num;
  const d = toN(p?.[normalizeBy]);
  return d !== null && d > 0 ? num / d : null;
}

export function computeNumericMinMax(
  features: readonly Feature[],
  field: string,
  normalizeBy?: string,
): readonly [number, number] {
  let [min, max] = [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
  for (const f of features) {
    const n = extractNumericValue(f, field, normalizeBy);
    if (n !== null) {
      if (n < min) min = n;
      if (n > max) max = n;
    }
  }
  return !Number.isFinite(min) ? [0, 100] : min === max ? [min, min + 1] : [min, max];
}

export function isDivergingPalette(palette?: readonly string[] | string | boolean): boolean {
  if (palette === true) return true;
  if (typeof palette === "string") return palette.trim().toLowerCase() === "blue-neutral-rust";
  if (Array.isArray(palette)) {
    const div: readonly string[] = UI_PALETTES["blue-neutral-rust"];
    return palette.length === div.length && palette.every((c, i) => c === div[i]);
  }
  return false;
}

export function resolveThreeStops(
  palette: readonly string[] | string | undefined,
  fallback: readonly string[],
  defaultName: UiPaletteName = "blues",
): readonly [string, string, string] {
  const r = palette ? resolveUiPalette(palette, defaultName) : fallback;
  return [
    r[0] ?? fallback[0],
    r[Math.floor(r.length / 2)] ?? fallback[1] ?? fallback[0],
    r[r.length - 1] ?? fallback[2] ?? fallback[0],
  ];
}

export function isExtrusionCategorical(
  viz: VisualizationPreset | null | undefined,
  allFeatures: readonly Feature[],
): boolean {
  return Boolean(
    viz?.kind === "extrusion" && viz.colorField && (viz.categories || isCategoricalField(allFeatures, viz.colorField)),
  );
}

export function computeAutoBreaks(
  features: readonly Feature[],
  field: string,
  buckets = 5,
  method: "quantile" | "equal-interval" | "jenks" | "manual" = "quantile",
  normalizeBy?: string,
  palette?: readonly string[] | string | boolean,
): readonly number[] {
  const vals = features.map((f) => extractNumericValue(f, field, normalizeBy)).filter((n): n is number => n !== null);
  return classifyBreaks(vals, method === "manual" ? "quantile" : method, buckets, palette);
}

export function resolveChoroplethBreaks(
  viz: Extract<VisualizationPreset, { kind: "choropleth" | "extrusion" }>,
  allFeatures: readonly Feature[],
  palLen: number,
): readonly number[] {
  if (viz.breaks?.length) return viz.breaks;
  const f = viz.kind === "choropleth" ? viz.field : (viz.colorField ?? viz.heightField);
  const norm = viz.kind === "choropleth" ? viz.normalizeBy : undefined;
  return computeAutoBreaks(allFeatures, f, viz.classes ?? palLen, viz.classification ?? "quantile", norm, viz.palette);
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
  return computeAreaScaledRadius(num, minVal, maxVal, minRadius, maxRadius);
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
  const keys = [
    ...new Set<string>([
      ...Object.keys(options?.explicitCategories ?? {}),
      ...[...globalCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k]) => k),
      ...scopeCounts.keys(),
    ]),
  ];
  const colorMap: Record<string, string> = {};
  const primaryEntries = keys.slice(0, maxCats).map((cat, i) => {
    const fb = options?.fallbackColors?.[cat];
    const color = options?.explicitCategories?.[cat] || (fb && fb !== otherColor ? fb : palette[i % palette.length]);
    colorMap[cat] = color;
    return { category: cat, color, count: scopeCounts.get(cat) ?? 0 };
  });
  const otherCategories = keys.slice(maxCats);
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
    if (s === "true" || s === "false") return s === "true";
    const n = Number(s);
    return s !== "" && Number.isFinite(n) ? n : s;
  };
  const ops: Record<string, (f: string, v: any, r: string) => FilterExpr> = {
    ">=": (f, v) => filter.gte(f, v),
    "<=": (f, v) => filter.lte(f, v),
    ">": (f, v) => filter.gt(f, v),
    "<": (f, v) => filter.lt(f, v),
    "!=": (f, v) => filter.neq(f, v),
    "<>": (f, v) => filter.neq(f, v),
    "~": (f, _v, r) => filter.like(f, `%${r}%`),
    "=": (f, v) => filter.eq(f, v),
  };
  const exprs: FilterExpr[] = [];
  for (const part of trimmed.split(";")) {
    const clause = part.trim();
    if (!clause || !/[A-Za-z_]/.test(clause[0])) continue;
    let cursor = 1;
    while (cursor < clause.length && /[A-Za-z0-9_.-]/.test(clause[cursor])) cursor += 1;
    const field = clause.slice(0, cursor);
    while (cursor < clause.length && clause[cursor] <= " ") cursor += 1;
    const op = [">=", "<=", "!=", "<>", "=", ">", "<", "~"].find((candidate) => clause.startsWith(candidate, cursor));
    if (!op) continue;
    const rawVal0 = clause.slice(cursor + op.length).trim();
    if (!rawVal0) continue;
    const rawVal = rawVal0.replace(/^["']|["']$/g, "");
    if ((op === "=" || op === "!=" || op === "<>") && rawVal.includes("|")) {
      const vals = rawVal
        .split("|")
        .map((s) => s.trim())
        .filter(Boolean)
        .map(coerce);
      if (vals.length) {
        const e = filter.in(field, vals);
        exprs.push(op === "=" ? e : filter.not(e));
        continue;
      }
    }
    const v = coerce(rawVal);
    exprs.push(ops[op](field, typeof v === "boolean" && op !== "=" && op !== "!=" && op !== "<>" ? rawVal : v, rawVal));
  }
  return !exprs.length ? null : exprs.length === 1 ? exprs[0] : filter.and(...exprs);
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
  const tp = paletteAttr?.trim();
  const palette: readonly string[] | undefined = tp
    ? Object.hasOwn(UI_PALETTES, tp.toLowerCase())
      ? UI_PALETTES[tp.toLowerCase() as UiPaletteName]
      : tp
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
    : undefined;
  const unit = unitAttr?.trim() || undefined;
  const normalizeBy = normalizeByAttr?.trim() || undefined;
  const common = { ...(palette ? { palette } : {}), ...(unit ? { unit } : {}) };
  const normObj = normalizeBy ? { normalizeBy } : {};
  const explicitBreaks = parseCsvNumbers(breaksAttr ?? null);

  if (kind === "choropleth") {
    const f = field ?? "value";
    const method = (["equal-interval", "jenks", "manual", "quantile"] as const).includes(classificationAttr as never)
      ? (classificationAttr as "equal-interval" | "jenks" | "manual" | "quantile")
      : "quantile";
    return {
      kind,
      field: f,
      breaks: explicitBreaks.length
        ? explicitBreaks
        : computeAutoBreaks(features, f, palette?.length ?? 5, method, normalizeBy, palette),
      classification: explicitBreaks.length ? "manual" : method,
      ...normObj,
      ...common,
    };
  }
  if (kind === "categorical")
    return { kind, field: field ?? "category", ...(categoryColors ? { categories: categoryColors } : {}), ...common };
  if (kind === "proportional-symbol") {
    const f = field ?? "value";
    const [minValue, maxValue] = computeNumericMinMax(features, f, normalizeBy);
    return {
      kind,
      field: f,
      minValue,
      maxValue,
      ...normObj,
      ...(palette?.length === 1 ? { color: palette[0] } : palette ? { palette } : {}),
      ...(unit ? { unit } : {}),
    };
  }
  if (kind === "extrusion") {
    const cf = colorFieldAttr?.trim() || undefined;
    return {
      kind,
      heightField: field ?? "height",
      ...(cf ? { colorField: cf } : {}),
      ...(explicitBreaks.length ? { breaks: explicitBreaks } : {}),
      ...common,
    };
  }
  if (kind === "heatmap") return { kind, ...(field ? { weightField: field } : {}), ...common };
  if (kind === "cluster") return { kind, ...(palette?.[0] ? { color: palette[0] } : {}), ...common };
  return null;
}
