import type { Feature } from "geojson";
import { filter } from "../filter.js";
import {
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
} from "../style.js";
import type { FilterExpr, VisualizationPreset } from "../types.js";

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

export function resolveNullColor(explicit?: string, dark = false): string {
  return explicit ?? (dark ? DEFAULT_NULL_COLOR_DARK : DEFAULT_NULL_COLOR);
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
    const div: readonly string[] = HONUA_PALETTES["blue-neutral-rust"];
    return palette.length === div.length && palette.every((c, i) => c === div[i]);
  }
  return false;
}

export function resolveThreeStops(
  palette: readonly string[] | string | undefined,
  fallback: readonly string[],
  defaultName: HonuaPaletteName = "blues",
): readonly [string, string, string] {
  const r = palette ? resolvePalette(palette, defaultName) : fallback;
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
  const sampled = samplePalette(palette, breaks.length + 1);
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
  const palette = resolvePalette(options?.palette, "okabe-ito");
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
    const m = /^([A-Za-z_][A-Za-z0-9_.-]*)\s*(>=|<=|!=|<>|=|>|<|~)\s*(.+)$/.exec(part.trim());
    if (!m) continue;
    const [, field, op, raw0] = m;
    const rawVal = raw0.trim().replace(/^["']|["']$/g, "");
    if (!rawVal) continue;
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
    ? Object.hasOwn(HONUA_PALETTES, tp.toLowerCase())
      ? HONUA_PALETTES[tp.toLowerCase() as HonuaPaletteName]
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

const POLY_FILTER = ["==", ["geometry-type"], "Polygon"];
const LINE_FILTER = ["in", ["geometry-type"], ["literal", ["Polygon", "LineString", "MultiLineString"]]];
const PT_FILTER = ["==", ["geometry-type"], "Point"];
const IS_GHOST = ["==", ["get", "__honuaGhost"], 1];
const IS_SEL = ["==", ["get", "__honuaSelected"], 1];
const IS_ALERT = ["==", ["get", "__honuaAlert"], 1];
const GET_COL = ["get", "__honuaColor"];
const GET_RAD = ["get", "__honuaRadius"];

export function findFirstLabelLayerId(map: {
  getStyle?: () => { layers?: readonly Record<string, unknown>[] } | undefined;
}): string | undefined {
  const layers = map.getStyle?.()?.layers;
  if (!Array.isArray(layers)) return undefined;
  let afterIdx = -1;
  for (let i = 0; i < layers.length; i += 1) {
    const l = layers[i];
    if (!l || typeof l.id !== "string" || l.id.startsWith("honua-")) continue;
    const sl = typeof l["source-layer"] === "string" ? l["source-layer"] : "";
    if (
      l.type === "fill-extrusion" ||
      ((l.type === "fill" || l.type === "line") && /building/i.test(`${l.id} ${sl}`))
    ) {
      afterIdx = i;
    }
  }
  for (let i = afterIdx + 1; i < layers.length; i += 1) {
    const x = layers[i];
    if (
      x &&
      typeof x.id === "string" &&
      (x.id === "honua-satellite-labels" ||
        (x.type === "symbol" && x.layout && "text-field" in (x.layout as Record<string, unknown>)))
    ) {
      return x.id;
    }
  }
  return undefined;
}

export function buildPrimaryLayerSpecs(
  sourceId: string,
  viz: VisualizationPreset | null,
  isDark: boolean,
): Record<string, unknown>[] {
  const L = (
    sfx: string,
    type: string,
    flt: unknown,
    paint: Record<string, unknown>,
    layout?: Record<string, unknown>,
  ) => ({
    id: `${sourceId}-${sfx}`,
    type,
    source: sourceId,
    ...(flt ? { filter: flt } : {}),
    paint,
    ...(layout ? { layout } : {}),
  });
  const cG = (a: unknown, b: unknown) => ["case", IS_GHOST, a, b];
  const cS = (a: unknown, b: unknown) => ["case", IS_SEL, a, b];
  const cGS = (g: unknown, s: unknown, n: unknown) => ["case", IS_GHOST, g, IS_SEL, s, n];

  if (viz?.kind === "cluster") {
    const [c0, c1, c2] = resolveThreeStops(viz.palette, [viz.color ?? "#0072b2", "#125c96", "#083661"]);
    const hasCount = ["has", "point_count"];
    return [
      L("clusters", "circle", hasCount, {
        "circle-color": ["step", ["get", "point_count"], c0, 15, c1, 50, c2],
        "circle-radius": ["step", ["get", "point_count"], 16, 15, 22, 50, 28],
        "circle-stroke-color": "#fff",
        "circle-stroke-width": 2,
      }),
      L(
        "cluster-count",
        "symbol",
        hasCount,
        { "text-color": "#fff" },
        {
          "text-field": ["get", "point_count_abbreviated"],
          "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
          "text-size": 12,
        },
      ),
      L("point", "circle", ["!", hasCount], {
        "circle-radius": cS(9, 6.5),
        "circle-color": GET_COL,
        "circle-stroke-color": "#fff",
        "circle-stroke-width": 2,
      }),
    ];
  }

  if (viz?.kind === "heatmap") {
    const wf = viz.weightField ?? viz.field;
    const [h0, h1, h2] = resolveThreeStops(viz.palette, DEFAULT_HEATMAP_PALETTE, "viridis");
    return [
      L("heatmap", "heatmap", null, {
        "heatmap-radius": viz.radius ?? 26,
        "heatmap-intensity": viz.intensity ?? 1.1,
        ...(wf ? { "heatmap-weight": ["coalesce", ["to-number", ["get", wf]], 1] } : {}),
        "heatmap-color": [
          "interpolate",
          ["linear"],
          ["heatmap-density"],
          0,
          "rgba(33,145,140,0)",
          0.3,
          h0,
          0.65,
          h1,
          1,
          h2,
        ],
      }),
      L("point", "circle", PT_FILTER, {
        "circle-radius": cS(8, 4),
        "circle-color": GET_COL,
        "circle-opacity": cS(0.95, 0.35),
        "circle-stroke-color": "#fff",
        "circle-stroke-width": cS(2, 0.5),
      }),
    ];
  }

  if (viz?.kind === "extrusion") {
    return [
      L("extrusion", "fill-extrusion", POLY_FILTER, {
        "fill-extrusion-color": GET_COL,
        "fill-extrusion-height": cG(0, [
          "*",
          ["coalesce", ["to-number", ["get", viz.heightField]], 0],
          viz.heightScale ?? 1,
        ]),
        "fill-extrusion-base": viz.baseField ? ["coalesce", ["to-number", ["get", viz.baseField]], 0] : 0,
        "fill-extrusion-opacity": viz.opacity ?? 0.86,
      }),
      L("selected-halo", "line", ["all", POLY_FILTER, IS_SEL], {
        "line-color": isDark ? "#fff" : "#0b1117",
        "line-width": 3,
      }),
    ];
  }

  const isProp = viz?.kind === "proportional-symbol";
  const ghostCol = isDark ? "#475569" : "#94a3b8";
  const zL = (a: unknown, b: unknown, c: unknown) => ["interpolate", ["linear"], ["zoom"], 3, a, 10, b, 16, c];
  const alC = ["case", IS_ALERT, "#f2555a", GET_COL];
  const baseOp = viz && "opacity" in viz && viz.opacity !== undefined ? viz.opacity : isProp ? 0.36 : 0.76;
  const hR = (m: number, s: number, n: number) => ["+", m === 1 ? GET_RAD : ["*", GET_RAD, m], cS(s, n)];
  const pR = (m: number, g: number, s: number) =>
    m === 1 ? cGS(g, ["+", GET_RAD, s], GET_RAD) : ["*", cGS(g, ["+", GET_RAD, s], GET_RAD), m];
  return [
    L("fill", "fill", POLY_FILTER, { "fill-color": GET_COL, "fill-opacity": cGS(0.16, 0.92, baseOp) }),
    L("selected-halo", "line", ["all", LINE_FILTER, IS_SEL], {
      "line-color": isDark ? "rgba(255,255,255,0.45)" : "rgba(15,27,38,0.28)",
      "line-width": 6,
      "line-blur": 1.5,
    }),
    L("outline", "line", LINE_FILTER, {
      "line-color": cGS(ghostCol, isDark ? "#fff" : "#0b1117", isDark ? "#1e293b" : "#fff"),
      "line-opacity": cG(0.32, 0.92),
      "line-width": zL(cGS(0.4, 2, 0.55), cGS(0.8, 3.2, 1.2), cGS(1.2, 4.2, 2.2)),
    }),
    L("point-halo", "circle", ["all", PT_FILTER, ["!=", ["get", "__honuaGhost"], 1]], {
      "circle-radius": isProp
        ? zL(hR(0.65, 4, 2.5), hR(1, 5.5, 3.5), hR(1.25, 7, 4.5))
        : zL(
            ["case", IS_ALERT, 10, IS_SEL, 9.5, 6.5],
            ["case", IS_ALERT, 16, IS_SEL, 15, 10.5],
            ["case", IS_ALERT, 22, IS_SEL, 20, 14.5],
          ),
      "circle-color": alC,
      "circle-opacity": ["case", IS_ALERT, 0.34, IS_SEL, 0.34, 0.2],
    }),
    L("point", "circle", PT_FILTER, {
      "circle-radius": isProp
        ? zL(pR(0.65, 3.5, 2), pR(1, 4.5, 2.5), pR(1.25, 5.5, 3))
        : zL(cGS(2.8, 6, 3.8), cGS(4.5, 8.5, 6.5), cGS(6, 12, 9.5)),
      "circle-color": alC,
      "circle-opacity": cG(0.16, 0.94),
      "circle-stroke-color": cG(ghostCol, isDark ? "#0f172a" : "#fff"),
      "circle-stroke-opacity": cG(0.28, 1),
      "circle-stroke-width": zL(cGS(0.6, 1.6, 1), cGS(1, 2.5, 1.8), cGS(1.4, 3.2, 2.4)),
    }),
  ];
}

export interface LegendInteractiveItem {
  readonly key: string;
  readonly label: string;
  readonly color: string;
  readonly count: number;
  readonly active: boolean;
  readonly expr: FilterExpr;
  readonly filterLabel: string;
  readonly kind?: "normal" | "other" | "nodata";
  readonly title?: string;
}

export interface LegendModel {
  subtitle: string;
  items: LegendInteractiveItem[];
  dots?: { d: number; c: string; lbl: string }[];
  dotsNoData?: { color: string; count: number };
  dotsMeta?: string;
  ramp?: { stops: readonly string[]; labels: readonly [string, string, string] };
  overlays: { label: string; color: string; count: number }[];
}

export interface LegendModelInput {
  readonly visualization: VisualizationPreset | null;
  readonly basemap: string;
  readonly allFeatures: readonly Feature[];
  readonly colorField: string | null;
  readonly categoryColors: Readonly<Record<string, string>>;
  readonly layers: readonly {
    readonly label: string;
    readonly kind?: string;
    readonly color?: string;
    readonly showInLegend?: boolean;
    readonly features?: readonly Feature[];
  }[];
}

export function buildLegendModel(
  snapshot: LegendModelInput,
  scopeFeatures: readonly Feature[],
  opts: {
    readonly field?: string | null;
    readonly unit?: string | null;
    readonly activeClause?: { readonly label?: string; readonly expr: FilterExpr };
    readonly formatLabel: (k: string) => string;
    readonly formatCompact: (v: number) => string;
  },
): LegendModel {
  const viz = snapshot.visualization;
  const dark = resolveMutedBasemapPalette(snapshot.basemap).dark;
  const unit = (viz && "unit" in viz ? viz.unit : undefined) ?? opts.unit ?? undefined;
  const uSfx = unit ? (unit === "%" ? "%" : ` ${unit}`) : "";
  const ac = opts.activeClause;
  const items: LegendInteractiveItem[] = [];
  let subtitle = "";
  let dots: LegendModel["dots"];
  let dotsNoData: LegendModel["dotsNoData"];
  let dotsMeta: string | undefined;
  let ramp: LegendModel["ramp"];
  const { formatLabel, formatCompact: fc } = opts;
  const fb = (v: number) => `${fc(v)}${uSfx}`;
  const fs = (f: string) => {
    const l = formatLabel(f);
    return !unit || (unit === "%" && l.includes("%")) || l.toLowerCase().endsWith(unit.toLowerCase())
      ? l
      : `${l} (${unit})`;
  };
  const add = (
    key: string,
    label: string,
    color: string,
    count: number,
    expr: FilterExpr,
    filterLabel: string,
    active = ac?.label === filterLabel,
    kind?: LegendInteractiveItem["kind"],
    title?: string,
  ) => items.push({ key, label, color, count, active, expr, filterLabel, kind, title });
  const addNull = (fl: string, c: string, n: number, f: string) =>
    n && add("nodata", "No data", c, n, filter.isNull(f), `${fl}: No data`, undefined, "nodata");

  if (viz?.kind === "choropleth") {
    const { field, normalizeBy: nb } = viz;
    subtitle = `${fs(field)}${viz.classification && viz.classification !== "manual" ? ` · ${formatLabel(viz.classification)}` : ""}`;
    const pal = resolvePalette(viz.palette, "blues");
    const br = resolveChoroplethBreaks(viz, snapshot.allFeatures, pal.length);
    const n = br.length + 1;
    const sp = samplePalette(pal, n);
    const counts = new Array<number>(n).fill(0);
    let nulls = 0;
    for (const f of scopeFeatures) {
      const v = extractNumericValue(f, field, nb);
      if (v === null) nulls += 1;
      else {
        let b = 0;
        while (b < br.length && v >= br[b]) b += 1;
        counts[b] += 1;
      }
    }
    const fl = formatLabel(field);
    for (let i = 0; i < n; i += 1) {
      const [lo, hi] = [i ? br[i - 1] : null, i < br.length ? br[i] : null];
      const [lbl, expr] =
        lo === null && hi !== null
          ? ([`< ${fb(hi)}`, filter.lt(field, hi)] as const)
          : lo !== null && hi !== null
            ? ([`${fc(lo)} – ${fb(hi)}`, filter.and(filter.gte(field, lo), filter.lt(field, hi))] as const)
            : ([`≥ ${fb(lo ?? 0)}`, filter.gte(field, lo ?? 0)] as const);
      add(`bin:${i}`, lbl, sp[i] ?? sp[sp.length - 1], counts[i], expr, `${fl}: ${lbl}`);
    }
    addNull(fl, resolveNullColor(viz.nullColor, dark), nulls, field);
  } else if (viz?.kind === "proportional-symbol") {
    const { field, normalizeBy: nb } = viz;
    subtitle = `${fs(field)} · Area-scaled`;
    const [aMin, aMax] = computeNumericMinMax(snapshot.allFeatures, field, nb);
    const [minV, maxV, color] = [viz.minValue ?? aMin, viz.maxValue ?? aMax, viz.color ?? "#0072b2"];
    const pal = viz.palette ? resolveThreeStops(viz.palette, [color]) : null;
    const nulls = scopeFeatures.filter((f) => extractNumericValue(f, field, nb) === null).length;
    if (nulls) dotsNoData = { color: resolveNullColor(viz.nullColor, dark), count: nulls };
    dots = [minV, (minV + maxV) / 2, maxV].map((v, i) => ({
      d: Number((resolveProportionalRadius(v, minV, maxV, 4, 11) * 2).toFixed(1)),
      c: pal ? pal[i] : color,
      lbl: fb(v),
    }));
    dotsMeta = `${scopeFeatures.length} features`;
  } else if (
    viz?.kind === "heatmap" ||
    (viz?.kind === "extrusion" && !isExtrusionCategorical(viz, snapshot.allFeatures))
  ) {
    const isH = viz.kind === "heatmap";
    const wf = isH ? (viz.weightField ?? viz.field) : viz.heightField;
    subtitle = wf ? `${fs(wf)} · ${isH ? "Heatmap" : "3D Extrusion"}` : "Density · Heatmap";
    const [minH, maxH] = isH ? [0, 0] : computeNumericMinMax(snapshot.allFeatures, viz.colorField ?? viz.heightField);
    ramp = isH
      ? {
          stops: resolveThreeStops(viz.palette, DEFAULT_HEATMAP_PALETTE, "viridis"),
          labels: ["Low", `${scopeFeatures.length} pts`, "High"],
        }
      : { stops: resolvePalette(viz.palette, "blues"), labels: [fb(minH), `${scopeFeatures.length} shapes`, fb(maxH)] };
  } else if (viz?.kind === "cluster") {
    subtitle = "Spatial Clusters";
    const cs = resolveThreeStops(viz.palette, [viz.color ?? "#0072b2", "#125c96", "#083661"]);
    dots = (["< 25", "25 – 99", "100+"] as const).map((lbl, i) => ({ d: 12 + i * 4, c: cs[i], lbl }));
    dotsMeta = `${scopeFeatures.length} pts`;
  } else {
    const ext = viz?.kind === "extrusion" ? viz : undefined;
    const cat = viz?.kind === "categorical" ? viz : undefined;
    const field = cat?.field ?? ext?.colorField ?? opts.field ?? snapshot.colorField;
    if (field) {
      subtitle = ext ? `${fs(field)} · 3D Extrusion` : fs(field);
      const g = groupCategoriesWithOverflow(snapshot.allFeatures, scopeFeatures, field, {
        explicitCategories: cat?.categories ?? ext?.categories,
        fallbackColors: snapshot.categoryColors,
        palette: cat?.palette ?? ext?.palette,
        maxCategories: cat?.maxCategories,
        otherLabel: cat?.otherLabel,
        otherColor: cat?.otherColor,
      });
      const av =
        ac?.expr.op === "eq" && ac.expr.field === field && ac.expr.value !== null ? String(ac.expr.value) : null;
      const fl = formatLabel(field);
      for (const e of g.primaryEntries)
        add(
          `cat:${e.category}`,
          e.category,
          e.color,
          e.count,
          filter.eq(field, e.category),
          `${fl}: ${e.category}`,
          av === e.category,
        );
      if (g.otherCategories.length)
        add(
          "cat:__other__",
          `${g.otherLabel} (+${g.otherCategories.length})`,
          g.otherColor,
          g.otherCount,
          filter.in(field, g.otherCategories),
          `${fl}: ${g.otherLabel}`,
          undefined,
          "other",
          g.otherCategories.join(", "),
        );
      addNull(fl, resolveNullColor(cat?.nullColor ?? ext?.nullColor, dark), g.nullCount, field);
    }
  }

  return {
    subtitle,
    items,
    dots,
    dotsNoData,
    dotsMeta,
    ramp,
    overlays: snapshot.layers
      .filter((l) => l.showInLegend !== false && (l.kind === "zone" || (l.kind === "overlay" && l.color)))
      .map((l) => ({ label: l.label, color: l.color ?? "#f2555a", count: l.features?.length ?? 0 })),
  };
}

export interface NumericBinModelItem {
  readonly lo: number;
  readonly hi: number;
  readonly mid: number;
  readonly count: number;
  readonly pct: number;
  readonly lbl: string;
  readonly filterLabel: string;
  readonly expr: FilterExpr;
  readonly active: boolean;
}

export interface NumericBinsModel {
  readonly count: number;
  readonly min: number;
  readonly max: number;
  readonly span: number;
  readonly sliderStep: number;
  readonly curLo: number;
  readonly curHi: number;
  readonly loPct: number;
  readonly hiPct: number;
  readonly items: readonly NumericBinModelItem[];
}

export function parseRangeFilterExpr(expr: FilterExpr | undefined, field: string): readonly [number, number] | null {
  if (!expr || expr.op !== "and") return null;
  let lo: number | null = null;
  let hi: number | null = null;
  for (const e of expr.exprs) {
    if ((e.op === "gte" || e.op === "gt") && e.field === field && typeof e.value === "number") lo = e.value;
    if ((e.op === "lte" || e.op === "lt") && e.field === field && typeof e.value === "number") hi = e.value;
  }
  return lo !== null && hi !== null ? [lo, hi] : null;
}

export function buildNumericBinsModel(
  features: readonly Feature[],
  field: string,
  binCount: number,
  options: {
    readonly activeClause?: { readonly expr: FilterExpr; readonly label?: string };
    readonly fieldLabel: string;
    readonly formatCompact: (n: number) => string;
  },
): NumericBinsModel | null {
  const vals = features.map((f) => extractNumericValue(f, field)).filter((n): n is number => n !== null);
  if (!vals.length) return null;
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const span = max > min ? max - min : 1;
  const step = span / binCount;
  const counts = new Array<number>(binCount).fill(0);
  for (const v of vals) counts[Math.min(binCount - 1, Math.max(0, Math.floor((v - min) / step)))] += 1;
  const maxC = Math.max(...counts);
  const parsed = parseRangeFilterExpr(options.activeClause?.expr, field);
  const curLo = parsed ? Math.max(min, Math.min(max, parsed[0])) : min;
  const curHi = parsed ? Math.max(curLo, Math.min(max, parsed[1])) : max;
  const loPct = ((curLo - min) / span) * 100;
  const hiPct = max > min ? ((curHi - min) / span) * 100 : 100;
  const sliderStep = span > 0 ? Number((span / 100).toPrecision(3)) : 1;
  const items: NumericBinModelItem[] = counts.map((count, i) => {
    const lo = min + step * i;
    const hi = i === binCount - 1 ? max : min + step * (i + 1);
    const lbl = `${options.formatCompact(lo)}–${options.formatCompact(hi)}`;
    const filterLabel = `${options.fieldLabel}: ${lbl}`;
    const expr =
      i === binCount - 1
        ? filter.and(filter.gte(field, lo), filter.lte(field, hi))
        : filter.and(filter.gte(field, lo), filter.lt(field, hi));
    return {
      lo,
      hi,
      mid: min + (i + 0.5) * step,
      count,
      pct: maxC > 0 ? Math.max(count > 0 ? 10 : 0, Math.round((count / maxC) * 100)) : 0,
      lbl,
      filterLabel,
      expr,
      active: options.activeClause?.label === filterLabel,
    };
  });
  return { count: vals.length, min, max, span, sliderStep, curLo, curHi, loPct, hiPct, items };
}

export interface ScatterPointItem {
  readonly feature: Feature;
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly cx: string;
  readonly cy: string;
  readonly color: string;
}

export interface ScatterModel {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly points: readonly ScatterPointItem[];
}

export function buildScatterModel(
  features: readonly Feature[],
  xField: string,
  yField: string,
  options: {
    readonly colorField?: string | null;
    readonly categoryColors: Readonly<Record<string, string>>;
    readonly getId: (feature: Feature, index: number) => string;
  },
): ScatterModel | null {
  const raw: Array<{ feature: Feature; id: string; x: number; y: number; color: string }> = [];
  let [minX, maxX, minY, maxY] = [
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
  ];
  for (let i = 0; i < features.length; i += 1) {
    const f = features[i];
    const x = extractNumericValue(f, xField);
    const y = extractNumericValue(f, yField);
    if (x === null || y === null) continue;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    const cat = options.colorField
      ? String((f.properties as Record<string, unknown> | null)?.[options.colorField] ?? "")
      : "";
    raw.push({
      feature: f,
      id: options.getId(f, i),
      x,
      y,
      color: options.categoryColors[cat] ?? "var(--honua-accent)",
    });
  }
  if (!raw.length) return null;
  const sx = maxX > minX ? maxX - minX : 1;
  const sy = maxY > minY ? maxY - minY : 1;
  const points: ScatterPointItem[] = raw.map((p) => ({
    ...p,
    cx: (36 + ((p.x - minX) / sx) * 194).toFixed(1),
    cy: (8 + (1 - (p.y - minY) / sy) * 96).toFixed(1),
  }));
  return { minX, maxX, minY, maxY, points };
}

export function resolveFeatureCategoryMap(
  allFeatures: readonly Feature[],
  features: readonly Feature[],
  viz: VisualizationPreset | null,
  fallbackField: string | null,
  categoryColors: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> | null {
  const ec = isExtrusionCategorical(viz, allFeatures);
  const isCat = viz?.kind === "categorical";
  const field = (isCat ? viz.field : ec && viz?.kind === "extrusion" ? viz.colorField : null) ?? fallbackField;
  if (!field || (viz && !isCat && !ec)) return null;
  return groupCategoriesWithOverflow(allFeatures, features, field, {
    explicitCategories: isCat || (ec && viz?.kind === "extrusion") ? viz.categories : undefined,
    fallbackColors: categoryColors,
    palette: isCat || (ec && viz?.kind === "extrusion") ? viz.palette : undefined,
    maxCategories: isCat ? viz.maxCategories : undefined,
    otherLabel: isCat ? viz.otherLabel : undefined,
    otherColor: isCat ? viz.otherColor : undefined,
  }).colorMap;
}

export function resolveFeatureFillColor(
  feature: Feature,
  allFeatures: readonly Feature[],
  viz: VisualizationPreset | null,
  options: {
    readonly dark?: boolean;
    readonly colorField?: string | null;
    readonly catMap?: Readonly<Record<string, string>> | null;
    readonly getCategoryColor?: (category: string) => string;
  },
): string {
  const props = (feature.properties as Record<string, unknown> | null) ?? {};
  const ec = isExtrusionCategorical(viz, allFeatures);
  const cm = (k: string) => (options.catMap && Object.hasOwn(options.catMap, k) ? options.catMap[k] : undefined);
  const nc = (c?: string) => resolveNullColor(c, Boolean(options.dark));
  if (viz?.kind === "categorical" || (ec && viz?.kind === "extrusion")) {
    const raw = props[viz.kind === "categorical" ? viz.field : (viz.colorField ?? viz.heightField)];
    if (raw == null || raw === "") return nc(viz.nullColor);
    const k = String(raw);
    return (
      cm(k) ??
      (viz.categories && Object.hasOwn(viz.categories, k) ? viz.categories[k] : undefined) ??
      options.getCategoryColor?.(k) ??
      (viz.kind === "categorical" ? viz.fallbackColor : undefined) ??
      "#94a3b8"
    );
  }
  if (viz?.kind === "choropleth" || (viz?.kind === "extrusion" && (viz.colorField || viz.palette))) {
    const f = viz.kind === "choropleth" ? viz.field : (viz.colorField ?? viz.heightField);
    const norm = viz.kind === "choropleth" ? viz.normalizeBy : undefined;
    const pal = resolvePalette(viz.palette, "blues");
    return resolveChoroplethColor(
      extractNumericValue(feature, f, norm),
      resolveChoroplethBreaks(viz, allFeatures, pal.length),
      pal,
      nc(viz.nullColor),
    );
  }
  if (viz?.kind === "extrusion") return viz.color ?? "#3587be";
  if (viz?.kind === "proportional-symbol") {
    const val = extractNumericValue(feature, viz.field, viz.normalizeBy);
    if (val === null) return nc(viz.nullColor);
    if (!viz.palette) return viz.color ?? "#0072b2";
    const pal = resolvePalette(viz.palette, "blues");
    const [aMin, aMax] = computeNumericMinMax(allFeatures, viz.field, viz.normalizeBy);
    const [minV, maxV] = [viz.minValue ?? aMin, viz.maxValue ?? aMax];
    const t = maxV > minV ? Math.max(0, Math.min(1, (val - minV) / (maxV - minV))) : 0.5;
    return pal[Math.min(pal.length - 1, Math.round(t * (pal.length - 1)))] ?? viz.color ?? "#0072b2";
  }
  if (viz?.kind === "cluster") return viz.color ?? "#0072b2";
  const cf = options.colorField;
  if (!cf) return "#0072b2";
  const v = props[cf];
  return v == null || v === "" ? nc() : (cm(String(v)) ?? options.getCategoryColor?.(String(v)) ?? "#0072b2");
}

export function resolveFeatureSymbolRadius(
  feature: Feature,
  allFeatures: readonly Feature[],
  viz: VisualizationPreset | null,
): number {
  if (viz?.kind !== "proportional-symbol") return 6.5;
  const [aMin, aMax] = computeNumericMinMax(allFeatures, viz.field, viz.normalizeBy);
  return resolveProportionalRadius(
    extractNumericValue(feature, viz.field, viz.normalizeBy),
    viz.minValue ?? aMin,
    viz.maxValue ?? aMax,
    viz.minRadius ?? 5,
    viz.maxRadius ?? 22,
  );
}

export interface SnapshotLegendItem {
  readonly label: string;
  readonly color: string;
  readonly count?: string;
  readonly nodata?: boolean;
  readonly radius?: number;
}

export interface SnapshotLegend {
  readonly title?: string;
  readonly items?: readonly SnapshotLegendItem[];
  readonly ramp?: { readonly stops: readonly string[]; readonly labels: readonly string[] };
}

const C_FONT = "px system-ui,sans-serif";

export function drawCartoucheText(
  c: CanvasRenderingContext2D,
  s: string,
  x: number,
  y: number,
  px: number,
  fill: string,
  align: CanvasTextAlign = "left",
  wt = "",
  base: CanvasTextBaseline = "middle",
): void {
  c.fillStyle = fill;
  c.font = `${wt}${px}${C_FONT}`;
  c.textAlign = align;
  c.textBaseline = base;
  c.fillText(s, x, y);
}

export function drawSnapshotLegend(
  c: CanvasRenderingContext2D,
  legend: SnapshotLegend,
  lw: number,
  lh: number,
  barH: number,
  dark: boolean,
  pos = "bottom-right",
): void {
  const items = legend.items ?? [];
  const ramp = legend.ramp;
  if (!items.length && !ramp) return;
  const [ink, muted, stroke] = dark
    ? ["#f1f5f9", "#94a3b8", "rgba(248,250,252,0.2)"]
    : ["#1c252c", "#5a646e", "rgba(28,37,44,0.2)"];
  const tw = (s: string, px: number, wt = "") => {
    c.font = `${wt}${px}${C_FONT}`;
    return c.measureText?.(s)?.width ?? s.length * px * 0.6;
  };
  const maxW = Math.max(
    legend.title ? tw(legend.title, 11.5, "600 ") + 4 : 0,
    ...items.map((it) => tw(it.label, 11) + (it.count ? tw(it.count, 10) + 16 : 0) + 22),
    ramp ? 164 : 0,
  );
  const w = Math.min(Math.max(180, Math.ceil(maxW + 30)), Math.max(180, lw - 32));
  const h = 24 + (legend.title ? 24 : 0) + items.length * 20 + (ramp ? 34 : 0);
  const [x, y] = [
    pos.endsWith("left") ? 16 : lw - w - 16,
    pos.startsWith("top") ? 16 : Math.max(12, lh - barH - h - 14),
  ];

  c.fillStyle = dark ? "rgba(15,27,38,0.88)" : "rgba(250,247,240,0.94)";
  c.fillRect(x, y, w, h);
  c.strokeStyle = stroke;
  c.lineWidth = 1;
  c.strokeRect?.(x + 0.5, y + 0.5, w - 1, h - 1);

  let cy = y + 12;
  if (legend.title) {
    drawCartoucheText(c, legend.title, x + 12, cy + 6, 11, ink, "left", "600 ");
    c.fillStyle = stroke;
    c.fillRect(x + 12, cy + 17, w - 24, 1);
    cy += 24;
  }
  if (ramp) {
    const [rx, rw] = [x + 12, w - 24];
    const g = c.createLinearGradient?.(rx, cy, rx + rw, cy);
    if (g) {
      ramp.stops.forEach((col, i) => g.addColorStop(i / Math.max(1, ramp.stops.length - 1), col));
      c.fillStyle = g;
    } else c.fillStyle = ramp.stops[0];
    c.fillRect(rx, cy + 2, rw, 10);
    ramp.labels
      .slice(0, 3)
      .forEach(
        (l, i) =>
          l &&
          drawCartoucheText(
            c,
            l,
            rx + (rw * i) / 2,
            cy + 16,
            10,
            muted,
            (["left", "center", "right"] as const)[i],
            "",
            "top",
          ),
      );
    cy += 34;
  }
  for (const it of items) {
    const [my, sx] = [cy + 10, x + 12];
    c.fillStyle = it.color;
    if (it.radius) {
      c.beginPath?.();
      c.arc?.(sx + 7, my, Math.min(8, it.radius), 0, Math.PI * 2);
      c.fill?.();
      c.strokeStyle = stroke;
      c.stroke?.();
    } else {
      c.fillRect(sx, my - 6, 12, 12);
      if (it.nodata) {
        c.strokeStyle = muted;
        c.beginPath?.();
        c.moveTo?.(sx, my + 4);
        c.lineTo?.(sx + 10, my - 6);
        c.moveTo?.(sx + 4, my + 6);
        c.lineTo?.(sx + 12, my - 2);
        c.stroke?.();
      }
      c.strokeStyle = stroke;
      c.strokeRect?.(sx + 0.5, my - 5.5, 11, 11);
    }
    drawCartoucheText(c, it.label, sx + 19, my, 11, ink);
    if (it.count) drawCartoucheText(c, it.count, x + w - 12, my, 10, muted, "right");
    cy += 20;
  }
}
