import { filter } from "../filter.js";
import { DEFAULT_HEATMAP_PALETTE, resolveMutedBasemapPalette, resolvePalette, samplePalette } from "../style.js";
import type { FilterExpr, QueryFeature, VisualizationPreset } from "../types.js";
import {
  type GroupCategoriesOptions,
  type MapTheme,
  computeNumericMinMax,
  extractNumericValue,
  groupCategoriesWithOverflow,
  isExtrusionCategorical,
  resolveChoroplethBreaks,
  resolveNullColor,
  resolveProportionalRadius,
  resolveThreeStops,
} from "./color.js";
import { storedValueFilter } from "./stored-values.js";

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
  readonly allFeatures: readonly QueryFeature[];
  readonly colorField: string | null;
  readonly categoryColors: Readonly<Record<string, string>>;
  readonly layers: readonly {
    readonly label: string;
    readonly kind?: string;
    readonly color?: string;
    readonly showInLegend?: boolean;
    readonly features?: readonly QueryFeature[];
  }[];
}

export interface LegendModelOptions {
  readonly field?: string | null;
  readonly unit?: string | null;
  readonly activeClause?: { readonly label?: string; readonly expr: FilterExpr };
  /** Counts from the server for `legendCategoryField`, when the features are only a part of the Layer. */
  readonly tallies?: GroupCategoriesOptions["tallies"];
  readonly formatLabel: (k: string) => string;
  readonly formatCompact: (v: number) => string;
}

interface LegendBuildCtx {
  readonly snapshot: LegendModelInput;
  readonly scopeFeatures: readonly QueryFeature[];
  readonly opts: LegendModelOptions;
  readonly theme: MapTheme;
  readonly fb: (v: number) => string;
  readonly fs: (f: string) => string;
}

function countChoroplethBins(
  features: readonly QueryFeature[],
  field: string,
  opts: { readonly breaks: readonly number[]; readonly normalizeBy?: string },
): { readonly counts: number[]; readonly nulls: number } {
  const counts = new Array<number>(opts.breaks.length + 1).fill(0);
  let nulls = 0;
  for (const f of features) {
    const v = extractNumericValue(f, field, opts.normalizeBy);
    if (v === null) nulls += 1;
    else {
      let b = 0;
      while (b < opts.breaks.length && v >= opts.breaks[b]) b += 1;
      counts[b] += 1;
    }
  }
  return { counts, nulls };
}

function makeNoDataItem(
  ctx: LegendBuildCtx,
  field: string,
  meta: { readonly fl: string; readonly count: number; readonly explicitColor?: string; readonly expr?: FilterExpr },
): LegendInteractiveItem {
  const filterLabel = `${meta.fl}: No data`;
  return {
    key: "nodata",
    label: "No data",
    color: resolveNullColor(meta.explicitColor, ctx.theme),
    count: meta.count,
    active: ctx.opts.activeClause?.label === filterLabel,
    expr: meta.expr ?? filter.isNull(field),
    filterLabel,
    kind: "nodata",
  };
}

function buildChoroplethItems(
  ctx: LegendBuildCtx,
  viz: Extract<VisualizationPreset, { kind: "choropleth" }>,
): { subtitle: string; items: LegendInteractiveItem[] } {
  const { field, normalizeBy } = viz;
  const pal = resolvePalette(viz.palette, "blues");
  const br = resolveChoroplethBreaks(viz, ctx.snapshot.allFeatures, pal.length);
  const sp = samplePalette(pal, br.length + 1);
  const { counts, nulls } = countChoroplethBins(ctx.scopeFeatures, field, { breaks: br, normalizeBy });
  const fl = ctx.opts.formatLabel(field);
  const items: LegendInteractiveItem[] = counts.map((count, i) => {
    const [lo, hi] = [i ? br[i - 1] : null, i < br.length ? br[i] : null];
    const [label, expr] =
      lo === null && hi !== null
        ? ([`< ${ctx.fb(hi)}`, filter.lt(field, hi)] as const)
        : lo !== null && hi !== null
          ? ([
              `${ctx.opts.formatCompact(lo)} – ${ctx.fb(hi)}`,
              filter.and(filter.gte(field, lo), filter.lt(field, hi)),
            ] as const)
          : ([`≥ ${ctx.fb(lo ?? 0)}`, filter.gte(field, lo ?? 0)] as const);
    const filterLabel = `${fl}: ${label}`;
    return {
      key: `bin:${i}`,
      label,
      color: sp[i] ?? sp[sp.length - 1],
      count,
      active: ctx.opts.activeClause?.label === filterLabel,
      expr,
      filterLabel,
    };
  });
  if (nulls) items.push(makeNoDataItem(ctx, field, { fl, count: nulls, explicitColor: viz.nullColor }));
  const cls =
    viz.classification && viz.classification !== "manual" ? ` · ${ctx.opts.formatLabel(viz.classification)}` : "";
  return { subtitle: `${ctx.fs(field)}${cls}`, items };
}

function makeOtherItem(
  ctx: LegendBuildCtx,
  field: string,
  g: ReturnType<typeof groupCategoriesWithOverflow>,
): LegendInteractiveItem {
  const filterLabel = `${ctx.opts.formatLabel(field)}: ${g.otherLabel}`;
  return {
    key: "cat:__other__",
    label: `${g.otherLabel} (+${g.otherCategories.length})`,
    color: g.otherColor,
    count: g.otherCount,
    active: ctx.opts.activeClause?.label === filterLabel,
    expr: storedValueFilter(
      field,
      g.otherCategories.flatMap(({ storedValues }) => storedValues),
    ),
    filterLabel,
    kind: "other",
    title: g.otherCategories.map(({ category }) => category).join(", "),
  };
}

/** The field whose categories the legend lists, or null when it shows classes, sizes or a ramp. */
export function legendCategoryField(
  { visualization: viz, colorField, allFeatures }: LegendModelInput,
  field?: string | null,
): string | null {
  if (viz?.kind === "categorical") return viz.field;
  if (viz?.kind === "extrusion") return isExtrusionCategorical(viz, allFeatures) ? (viz.colorField ?? null) : null;
  return viz ? null : (field ?? colorField);
}

function buildCategoricalItems(ctx: LegendBuildCtx): { subtitle: string; items: LegendInteractiveItem[] } {
  const viz = ctx.snapshot.visualization;
  const ext = viz?.kind === "extrusion" ? viz : undefined;
  const cat = viz?.kind === "categorical" ? viz : undefined;
  const field = legendCategoryField(ctx.snapshot, ctx.opts.field);
  if (!field) return { subtitle: "", items: [] };
  const g = groupCategoriesWithOverflow(ctx.snapshot.allFeatures, field, {
    scopeFeatures: ctx.scopeFeatures,
    tallies: ctx.opts.tallies,
    explicitCategories: cat?.categories ?? ext?.categories,
    fallbackColors: ctx.snapshot.categoryColors,
    palette: cat?.palette ?? ext?.palette,
    maxCategories: cat?.maxCategories,
    otherLabel: cat?.otherLabel,
    otherColor: cat?.otherColor,
  });
  const active = JSON.stringify(ctx.opts.activeClause?.expr);
  const fl = ctx.opts.formatLabel(field);
  const items: LegendInteractiveItem[] = g.primaryEntries.map(({ category, storedValues, color, count }) => {
    const expr = storedValueFilter(field, storedValues);
    return {
      key: `cat:${category}`,
      label: category,
      color,
      count,
      active: active === JSON.stringify(expr),
      expr,
      filterLabel: `${fl}: ${category}`,
    };
  });
  if (g.otherCategories.length) items.push(makeOtherItem(ctx, field, g));
  if (g.unknown) {
    const { count, storedValues } = g.unknown;
    const explicitColor = cat?.nullColor ?? ext?.nullColor;
    items.push(makeNoDataItem(ctx, field, { fl, count, explicitColor, expr: storedValueFilter(field, storedValues) }));
  }
  return { subtitle: ext ? `${ctx.fs(field)} · 3D Extrusion` : ctx.fs(field), items };
}

function buildProportionalLegend(
  ctx: LegendBuildCtx,
  viz: Extract<VisualizationPreset, { kind: "proportional-symbol" }>,
): Pick<LegendModel, "subtitle" | "dots" | "dotsNoData" | "dotsMeta"> {
  const { field, normalizeBy: nb } = viz;
  const [aMin, aMax] = computeNumericMinMax(ctx.snapshot.allFeatures, field, nb);
  const [minV, maxV, color] = [viz.minValue ?? aMin, viz.maxValue ?? aMax, viz.color ?? "#0072b2"];
  const pal = viz.palette ? resolveThreeStops(viz.palette, [color]) : null;
  const nulls = ctx.scopeFeatures.filter((f) => extractNumericValue(f, field, nb) === null).length;
  return {
    subtitle: `${ctx.fs(field)} · Area-scaled`,
    dots: [minV, (minV + maxV) / 2, maxV].map((v, i) => ({
      d: Number((resolveProportionalRadius(v, [minV, maxV], [4, 11]) * 2).toFixed(1)),
      c: pal ? pal[i] : color,
      lbl: ctx.fb(v),
    })),
    dotsNoData: nulls ? { color: resolveNullColor(viz.nullColor, ctx.theme), count: nulls } : undefined,
    dotsMeta: `${ctx.scopeFeatures.length} features`,
  };
}

function buildRampLegend(
  ctx: LegendBuildCtx,
  viz: Extract<VisualizationPreset, { kind: "heatmap" | "extrusion" }>,
): Pick<LegendModel, "subtitle" | "ramp"> {
  const isH = viz.kind === "heatmap";
  const wf = isH ? (viz.weightField ?? viz.field) : viz.heightField;
  const subtitle = wf ? `${ctx.fs(wf)} · ${isH ? "Heatmap" : "3D Extrusion"}` : "Density · Heatmap";
  if (isH) {
    return {
      subtitle,
      ramp: {
        stops: resolveThreeStops(viz.palette, DEFAULT_HEATMAP_PALETTE, "viridis"),
        labels: ["Low", `${ctx.scopeFeatures.length} pts`, "High"],
      },
    };
  }
  const [minH, maxH] = computeNumericMinMax(ctx.snapshot.allFeatures, viz.colorField ?? viz.heightField);
  return {
    subtitle,
    ramp: {
      stops: resolvePalette(viz.palette, "blues"),
      labels: [ctx.fb(minH), `${ctx.scopeFeatures.length} shapes`, ctx.fb(maxH)],
    },
  };
}

function createLegendBuildCtx(
  snapshot: LegendModelInput,
  scopeFeatures: readonly QueryFeature[],
  opts: LegendModelOptions,
): LegendBuildCtx {
  const viz = snapshot.visualization;
  const theme: MapTheme = resolveMutedBasemapPalette(snapshot.basemap).dark ? "dark" : "light";
  const unit = (viz && "unit" in viz ? viz.unit : undefined) ?? opts.unit ?? undefined;
  const uSfx = unit ? (unit === "%" ? "%" : ` ${unit}`) : "";
  return {
    snapshot,
    scopeFeatures,
    opts,
    theme,
    fb: (v) => `${opts.formatCompact(v)}${uSfx}`,
    fs: (f) => {
      const l = opts.formatLabel(f);
      return !unit || (unit === "%" && l.includes("%")) || l.toLowerCase().endsWith(unit.toLowerCase())
        ? l
        : `${l} (${unit})`;
    },
  };
}

export function buildLegendModel(
  snapshot: LegendModelInput,
  scopeFeatures: readonly QueryFeature[],
  opts: LegendModelOptions,
): LegendModel {
  const viz = snapshot.visualization;
  const ctx = createLegendBuildCtx(snapshot, scopeFeatures, opts);
  const overlays = snapshot.layers
    .filter((l) => l.showInLegend !== false && (l.kind === "zone" || (l.kind === "overlay" && l.color)))
    .map((l) => ({ label: l.label, color: l.color ?? "#f2555a", count: l.features?.length ?? 0 }));
  if (viz?.kind === "choropleth") return { ...buildChoroplethItems(ctx, viz), overlays };
  if (viz?.kind === "proportional-symbol") return { items: [], ...buildProportionalLegend(ctx, viz), overlays };
  if (viz?.kind === "heatmap" || (viz?.kind === "extrusion" && !isExtrusionCategorical(viz, snapshot.allFeatures))) {
    return { items: [], ...buildRampLegend(ctx, viz), overlays };
  }
  if (viz?.kind === "cluster") {
    const cs = resolveThreeStops(viz.palette, [viz.color ?? "#0072b2", "#125c96", "#083661"]);
    return {
      subtitle: "Spatial Clusters",
      items: [],
      dots: (["< 25", "25 – 99", "100+"] as const).map((lbl, i) => ({ d: 12 + i * 4, c: cs[i], lbl })),
      dotsMeta: `${scopeFeatures.length} pts`,
      overlays,
    };
  }
  return { ...buildCategoricalItems(ctx), overlays };
}
