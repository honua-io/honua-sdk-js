import {
  DEFAULT_CHOROPLETH_PALETTE,
  DEFAULT_NULL_COLOR,
  DEFAULT_NULL_COLOR_DARK,
  DEFAULT_OTHER_COLOR,
  HONUA_PALETTES,
  MAX_QUALITATIVE_CATEGORIES,
  MUTED_BASEMAP_PALETTES,
  classifyBreaks,
  computeAreaScaledRadius,
  resolveBasemapStyle,
  resolveMutedBasemapPalette,
  resolvePalette,
  samplePalette,
  unusedColors,
} from "../style.js";
import type { QueryFeature, VisualizationPreset } from "../types.js";
import { type StoredValue, type StoredValueGroup, isUnknownGroup, summarizeGroups } from "./stored-values.js";

export type MapTheme = "light" | "dark";

export interface AutoBreaksOptions {
  readonly buckets?: number;
  readonly method?: "quantile" | "equal-interval" | "jenks" | "manual";
  readonly normalizeBy?: string;
  readonly palette?: readonly string[] | string | boolean;
}

export type CategoryCount = StoredValueGroup & { readonly count: number };

export interface GroupCategoriesOptions {
  /** Counts of the whole Layer and of the rows in scope, when the features are only a part of them. */
  readonly tallies?: { readonly layer: readonly CategoryCount[]; readonly scope: readonly CategoryCount[] };
  readonly scopeFeatures?: readonly QueryFeature[];
  readonly explicitCategories?: Readonly<Record<string, string>>;
  readonly fallbackColors?: Readonly<Record<string, string>>;
  readonly palette?: readonly string[] | string;
  readonly maxCategories?: number;
  readonly otherLabel?: string;
  readonly otherColor?: string;
}

export interface GroupedCategoryResult {
  readonly primaryEntries: readonly (CategoryCount & { readonly color: string })[];
  readonly colorMap: Readonly<Record<string, string>>;
  readonly otherCategories: readonly CategoryCount[];
  readonly otherCount: number;
  readonly otherLabel: string;
  readonly otherColor: string;
  /** The rows in scope that have no value. */
  readonly unknown: CategoryCount | undefined;
}

export function buildBlankBasemapStyle(basemap?: string | null): Record<string, unknown> {
  const key = (basemap ?? "daylight").toLowerCase();
  return {
    version: 8,
    name: `honua-${key}`,
    sources: {},
    layers: [{ id: "honua-bg", type: "background", paint: { "background-color": resolveMutedBasemapPalette(key).bg } }],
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

export function resolveNullColor(explicit?: string, theme: MapTheme = "light"): string {
  return explicit ?? (theme === "dark" ? DEFAULT_NULL_COLOR_DARK : DEFAULT_NULL_COLOR);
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

export function isCategoricalField(features: readonly QueryFeature[], field: string): boolean {
  let hasStr = false;
  for (const f of features) {
    const raw = (f.properties as Record<string, unknown> | null)?.[field];
    if (raw === null || raw === undefined || (typeof raw === "string" && raw.trim() === "")) continue;
    if (typeof raw === "number" || (typeof raw === "string" && Number.isFinite(Number(raw)))) return false;
    if (typeof raw === "string") hasStr = true;
  }
  return hasStr;
}

export function extractNumericValue(feature: QueryFeature, field: string, normalizeBy?: string): number | null {
  const p = feature.properties as Record<string, unknown> | null;
  const toN = (v: unknown) => {
    if (v === null || v === undefined || typeof v === "boolean" || (typeof v === "string" && v.trim() === "")) {
      return null;
    }
    const n = typeof v === "number" ? v : Number(v);
    return Number.isFinite(n) ? n : null;
  };
  const num = toN(p?.[field]);
  if (num === null || !normalizeBy) return num;
  const d = toN(p?.[normalizeBy]);
  return d !== null && d > 0 ? num / d : null;
}

export function computeNumericMinMax(
  features: readonly QueryFeature[],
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
    const div: readonly string[] = HONUA_PALETTES["blue-neutral-rust"];
    return palette.length === div.length && palette.every((c, i) => c === div[i]);
  }
  return false;
}

export function isExtrusionCategorical(
  viz: VisualizationPreset | null | undefined,
  allFeatures: readonly QueryFeature[],
): boolean {
  return Boolean(
    viz?.kind === "extrusion" && viz.colorField && (viz.categories || isCategoricalField(allFeatures, viz.colorField)),
  );
}

export function computeAutoBreaks(
  features: readonly QueryFeature[],
  field: string,
  options?: number | AutoBreaksOptions,
): readonly number[] {
  const opts: AutoBreaksOptions = typeof options === "number" ? { buckets: options } : (options ?? {});
  const buckets = opts.buckets ?? 5;
  const method = opts.method ?? "quantile";
  const vals = features
    .map((f) => extractNumericValue(f, field, opts.normalizeBy))
    .filter((n): n is number => n !== null);
  return classifyBreaks(vals, method === "manual" ? "quantile" : method, buckets, opts.palette);
}

export function resolveChoroplethBreaks(
  viz: Extract<VisualizationPreset, { kind: "choropleth" | "extrusion" }>,
  allFeatures: readonly QueryFeature[],
  palLen: number,
): readonly number[] {
  if (viz.breaks?.length) return viz.breaks;
  if (viz.values?.length) return classifyBreaks(viz.values, viz.classification, viz.classes ?? palLen, viz.palette);
  const f = viz.kind === "choropleth" ? viz.field : (viz.colorField ?? viz.heightField);
  const normalizeBy = viz.kind === "choropleth" ? viz.normalizeBy : undefined;
  return computeAutoBreaks(allFeatures, f, {
    buckets: viz.classes ?? palLen,
    method: viz.classification ?? "quantile",
    normalizeBy,
    palette: viz.palette,
  });
}

type SymbolPreset = Extract<VisualizationPreset, { kind: "proportional-symbol" }>;

/** The values of the smallest and the largest symbol. */
export function resolveValueRange(viz: SymbolPreset, rows: readonly QueryFeature[]): readonly [number, number] {
  const { minValue, maxValue } = viz;
  if (minValue !== undefined && maxValue !== undefined) return [minValue, maxValue];
  const [min, max] = computeNumericMinMax(rows, viz.field, viz.normalizeBy);
  return [minValue ?? min, maxValue ?? max];
}

/** Complete a style with the classes or sizes that these rows give, so that they are worked out once for all rows. */
export function fitPresetToRows<Preset extends VisualizationPreset | null | undefined>(
  viz: Preset,
  rows: readonly QueryFeature[],
): Preset {
  if (!rows.length) return viz;
  if (viz?.kind === "proportional-symbol") {
    const [minValue, maxValue] = resolveValueRange(viz, rows);
    return { ...viz, minValue, maxValue };
  }
  if (viz?.kind !== "choropleth" && viz?.kind !== "extrusion") return viz;
  return { ...viz, breaks: resolveChoroplethBreaks(viz, rows, resolvePalette(viz.palette, "blues").length) };
}

export function resolveChoroplethColor(
  value: unknown,
  breaks: readonly number[],
  options?: { readonly palette?: readonly string[]; readonly nullColor?: string },
): string {
  const nullColor = options?.nullColor ?? DEFAULT_NULL_COLOR;
  if (value === null || value === undefined || value === "") return nullColor;
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return nullColor;
  const sampled = samplePalette(options?.palette ?? DEFAULT_CHOROPLETH_PALETTE, breaks.length + 1);
  let bin = 0;
  for (let i = 0; i < breaks.length; i += 1) if (num >= breaks[i]) bin = i + 1;
  return sampled[Math.min(bin, sampled.length - 1)];
}

export function resolveProportionalRadius(
  value: unknown,
  valueRange: readonly [number, number],
  radiusRange: readonly [number, number] = [5, 22],
): number {
  if (value === null || value === undefined || value === "") return radiusRange[0];
  const num = typeof value === "number" ? value : Number(value);
  return computeAreaScaledRadius(num, valueRange[0], valueRange[1], radiusRange[0], radiusRange[1]);
}

/** A configured category is a text. Its stored value has the type that the other values of the field have. */
function configuredValue(key: string, [other]: readonly CategoryCount[]): StoredValue {
  const type = typeof other?.storedValues[0];
  if (type === "boolean" && (key === "true" || key === "false")) return key === "true";
  return type === "number" && Number.isFinite(Number(key)) ? Number(key) : key;
}

/** The categories that a map has a color for, in the order of the legend, with the rows in scope of each. */
function listCategories(
  explicit: readonly string[],
  layer: readonly CategoryCount[],
  scope: readonly CategoryCount[],
): Map<string, CategoryCount> {
  const listed = new Map<string, CategoryCount>(
    explicit.map((key) => [key, { category: key, storedValues: [configuredValue(key, layer)], count: 0 }]),
  );
  const counted = new Set<string>();
  /** The category of each stored text, as a palette and the features call it. One instant can have many texts. */
  const keys = new Map(explicit.map((key) => [key, key]));
  const uncounted = layer.map((group) => ({ ...group, count: 0 }));
  for (const { category, storedValues, count } of [...uncounted, ...scope]) {
    const texts = storedValues.map(String);
    const key = keys.get(texts.find((text) => keys.has(text)) ?? "") ?? texts[0];
    for (const text of texts) keys.set(text, key);
    const earlier = counted.has(key) ? listed.get(key) : undefined;
    counted.add(key);
    listed.set(key, {
      category,
      storedValues: [...new Set([...(earlier?.storedValues ?? []), ...storedValues])],
      count: (earlier?.count ?? 0) + count,
    });
  }
  return listed;
}

export function groupCategoriesWithOverflow(
  allFeatures: readonly QueryFeature[],
  field: string,
  options: GroupCategoriesOptions = {},
): GroupedCategoryResult {
  const { explicitCategories = {}, fallbackColors, scopeFeatures = allFeatures, tallies } = options;
  const { otherLabel = "Other", otherColor = DEFAULT_OTHER_COLOR } = options;
  const palette = resolvePalette(options.palette, "okabe-ito");
  const maxCats = Math.max(1, options.maxCategories ?? MAX_QUALITATIVE_CATEGORIES);
  const tally = (rows: readonly QueryFeature[]) => summarizeGroups(rows, { field, stat: "count" });
  const { layer, scope } = tallies ?? { layer: tally(allFeatures), scope: tally(scopeFeatures) };
  const isKnown = (group: CategoryCount) => !isUnknownGroup(group);
  const listed = [...listCategories(Object.keys(explicitCategories), layer.filter(isKnown), scope.filter(isKnown))];
  const colorMap: Record<string, string> = Object.create(null);
  const givenColors = listed.slice(0, maxCats).map(([key]) => {
    const fallback = fallbackColors && Object.hasOwn(fallbackColors, key) ? fallbackColors[key] : undefined;
    const explicit = Object.hasOwn(explicitCategories, key) ? explicitCategories[key] : undefined;
    return explicit || (fallback === otherColor ? undefined : fallback);
  });
  const unused = unusedColors(palette, givenColors);
  const colored = listed.map(([, group], i) => ({
    ...group,
    color: i < maxCats ? givenColors[i] || unused.shift() : undefined,
  }));
  const primaryEntries = colored.filter((entry): entry is CategoryCount & { color: string } => Boolean(entry.color));
  for (const { storedValues, color } of primaryEntries) for (const value of storedValues) colorMap[`${value}`] = color;
  const otherCategories = colored.filter(({ color }) => !color).map(({ color: _none, ...group }) => group);
  for (const value of otherCategories.flatMap(({ storedValues }) => storedValues)) colorMap[`${value}`] = otherColor;
  const otherCount = otherCategories.reduce((sum, { count }) => sum + count, 0);
  const unknown = scope.find(isUnknownGroup);
  return { primaryEntries, colorMap, otherCategories, otherCount, otherLabel, otherColor, unknown };
}

export function resolveFeatureCategoryMap(
  allFeatures: readonly QueryFeature[],
  features: readonly QueryFeature[],
  options: {
    readonly viz: VisualizationPreset | null;
    readonly fallbackField: string | null;
    readonly categoryColors: Readonly<Record<string, string>>;
  },
): Readonly<Record<string, string>> | null {
  const { viz, fallbackField, categoryColors } = options;
  const ec = isExtrusionCategorical(viz, allFeatures);
  const isCat = viz?.kind === "categorical";
  const field = (isCat ? viz.field : ec && viz?.kind === "extrusion" ? viz.colorField : null) ?? fallbackField;
  if (!field || (viz && !isCat && !ec)) return null;
  return groupCategoriesWithOverflow(allFeatures, field, {
    scopeFeatures: features,
    explicitCategories: isCat || (ec && viz?.kind === "extrusion") ? viz.categories : undefined,
    fallbackColors: categoryColors,
    palette: isCat || (ec && viz?.kind === "extrusion") ? viz.palette : undefined,
    maxCategories: isCat ? viz.maxCategories : undefined,
    otherLabel: isCat ? viz.otherLabel : undefined,
    otherColor: isCat ? viz.otherColor : undefined,
  }).colorMap;
}

export interface FeatureFillColorOptions {
  readonly viz: VisualizationPreset | null;
  readonly theme?: MapTheme;
  readonly colorField?: string | null;
  readonly catMap?: Readonly<Record<string, string>> | null;
  readonly getCategoryColor?: (category: string) => string;
}

function resolveProportionalFill(
  feature: QueryFeature,
  allFeatures: readonly QueryFeature[],
  ctx: { readonly viz: SymbolPreset; readonly theme: MapTheme },
): string {
  const { viz, theme } = ctx;
  const val = extractNumericValue(feature, viz.field, viz.normalizeBy);
  if (val === null) return resolveNullColor(viz.nullColor, theme);
  if (!viz.palette) return viz.color ?? "#0072b2";
  const pal = resolvePalette(viz.palette, "blues");
  const [minV, maxV] = resolveValueRange(viz, allFeatures);
  const t = maxV > minV ? Math.max(0, Math.min(1, (val - minV) / (maxV - minV))) : 0.5;
  return pal[Math.min(pal.length - 1, Math.round(t * (pal.length - 1)))] ?? viz.color ?? "#0072b2";
}

function lookupCategoryColor(
  key: string,
  options: FeatureFillColorOptions,
  explicit?: Readonly<Record<string, string>>,
): string | undefined {
  if (options.catMap && Object.hasOwn(options.catMap, key)) return options.catMap[key];
  if (explicit && Object.hasOwn(explicit, key)) return explicit[key];
  return options.getCategoryColor?.(key);
}

function resolveChoroplethOrExtrusionFill(
  feature: QueryFeature,
  allFeatures: readonly QueryFeature[],
  ctx: { readonly viz: Extract<VisualizationPreset, { kind: "choropleth" | "extrusion" }>; readonly theme: MapTheme },
): string {
  const { viz, theme } = ctx;
  const f = viz.kind === "choropleth" ? viz.field : (viz.colorField ?? viz.heightField);
  const norm = viz.kind === "choropleth" ? viz.normalizeBy : undefined;
  const palette = resolvePalette(viz.palette, "blues");
  return resolveChoroplethColor(
    extractNumericValue(feature, f, norm),
    viz.breaks ?? resolveChoroplethBreaks(viz, allFeatures, palette.length),
    {
      palette,
      nullColor: resolveNullColor(viz.nullColor, theme),
    },
  );
}

export function resolveFeatureFillColor(
  feature: QueryFeature,
  allFeatures: readonly QueryFeature[],
  options: FeatureFillColorOptions,
): string {
  const { viz } = options;
  const theme = options.theme ?? "light";
  const props = (feature.properties as Record<string, unknown> | null) ?? {};
  const ec = isExtrusionCategorical(viz, allFeatures);
  if (viz?.kind === "categorical" || (ec && viz?.kind === "extrusion")) {
    const raw = props[viz.kind === "categorical" ? viz.field : (viz.colorField ?? viz.heightField)];
    if (raw == null || raw === "") return resolveNullColor(viz.nullColor, theme);
    return (
      lookupCategoryColor(String(raw), options, viz.categories) ??
      (viz.kind === "categorical" ? viz.fallbackColor : undefined) ??
      "#94a3b8"
    );
  }
  if (viz?.kind === "choropleth" || (viz?.kind === "extrusion" && (viz.colorField || viz.palette))) {
    return resolveChoroplethOrExtrusionFill(feature, allFeatures, { viz, theme });
  }
  if (viz?.kind === "extrusion") return viz.color ?? "#3587be";
  if (viz?.kind === "proportional-symbol") return resolveProportionalFill(feature, allFeatures, { viz, theme });
  if (viz?.kind === "cluster") return viz.color ?? "#0072b2";
  const cf = options.colorField;
  if (!cf) return "#0072b2";
  const v = props[cf];
  return v == null || v === ""
    ? resolveNullColor(undefined, theme)
    : (lookupCategoryColor(String(v), options) ?? "#0072b2");
}

export function resolveFeatureSymbolRadius(
  feature: QueryFeature,
  allFeatures: readonly QueryFeature[],
  viz: VisualizationPreset | null,
): number {
  if (viz?.kind !== "proportional-symbol") return 6.5;
  return resolveProportionalRadius(
    extractNumericValue(feature, viz.field, viz.normalizeBy),
    resolveValueRange(viz, allFeatures),
    [viz.minRadius ?? 5, viz.maxRadius ?? 22],
  );
}
