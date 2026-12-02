/**
 * One-line cartographic visualization presets (`cluster`, `heatmap`, `choropleth`)
 * compiling to pure MapLibre source/layer specs, legend metadata, and a
 * {@link Renderer}-compatible object with zero runtime dependencies.
 *
 * @module
 */

import type {
  ClassBreakEntry,
  ClassBreaksRenderer,
  ClassBreaksRendererDescriptor,
  ClusterRenderer,
  ClusterRendererDescriptor,
  ClusterStep,
  HeatmapColorStop,
  HeatmapRenderer,
  HeatmapRendererDescriptor,
  Renderer,
  RendererGeometryType,
  RendererLayerFragment,
  RendererLegendItem,
} from "../style/renderers.js";
import {
  type ChoroplethVisualizationPreset,
  type ClusterVisualizationPreset,
  DEFAULT_CHOROPLETH_BREAKS,
  DEFAULT_CHOROPLETH_PALETTE,
  DEFAULT_CLUSTER_STEPS,
  DEFAULT_HEATMAP_RAMP,
  type HeatmapVisualizationPreset,
  type VisualizationPresetOptions,
  type VisualizationPresetResult,
  assertAscendingNumbers,
  buildChoroplethLegend,
  buildClusterLegend,
  checkRange,
  freeze,
} from "./visualization-preset-types.js";

export type {
  ChoroplethVisualizationPreset,
  ClusterVisualizationPreset,
  HeatmapVisualizationPreset,
  VisualizationPresetOptions,
  VisualizationPresetResult,
} from "./visualization-preset-types.js";

/** Build a ready-to-mount MapLibre visualization preset (`cluster`, `heatmap`, or `choropleth`). */
export function buildVisualizationPreset(options: VisualizationPresetOptions): VisualizationPresetResult {
  if (options.kind === "cluster") return buildClusterPreset(options);
  if (options.kind === "heatmap") return buildHeatmapPreset(options);
  if (options.kind === "choropleth") return buildChoroplethPreset(options);
  throw new TypeError(`Unsupported preset "${String((options as { kind?: unknown }).kind)}".`);
}

function frag(
  role: RendererLayerFragment["role"],
  type: RendererLayerFragment["type"],
  spec: readonly [Record<string, unknown>, unknown?, Record<string, unknown>?],
): RendererLayerFragment {
  return freeze({
    role,
    type,
    ...(spec[1] !== undefined ? { filter: spec[1] } : {}),
    paint: spec[0],
    layout: spec[2] ?? {},
  });
}

function lerp(input: unknown, ...stops: readonly unknown[]): readonly unknown[] {
  return ["interpolate", ["linear"], input, ...stops];
}

function wrapPreset(
  kind: VisualizationPresetOptions["kind"],
  renderer: Renderer,
  data: readonly [readonly RendererLayerFragment[], readonly RendererLegendItem[], Readonly<Record<string, unknown>>?],
): VisualizationPresetResult {
  return freeze({ kind, renderer, sourceOptions: data[2], layers: data[0], legend: data[1] });
}

function buildClusterPreset(o: ClusterVisualizationPreset): VisualizationPresetResult {
  const radius = checkRange(o.radius, 50, "pos");
  const maxZoom = checkRange(o.maxZoom, 14, "nonneg");
  const unclusteredColor = o.unclusteredColor ?? "#0f766e";
  const unclusteredRadius = checkRange(o.unclusteredRadius, 6, "pos");
  const steps = resolveClusterSteps(o.steps, o.colors);
  const sumProp = o.countField ? `${o.countField}_sum` : undefined;
  const sourceOptions = freeze({
    cluster: true,
    clusterRadius: radius,
    clusterMaxZoom: maxZoom,
    ...(o.countField && sumProp ? { clusterProperties: { [sumProp]: ["+", ["get", o.countField]] } } : {}),
  });
  const layers = compileClusterFragments(steps, sumProp, [unclusteredColor, unclusteredRadius]);
  const legend = buildClusterLegend(steps, unclusteredColor);
  const desc: ClusterRendererDescriptor = {
    kind: "cluster",
    radius,
    maxZoom,
    steps,
    unclusteredColor,
    unclusteredRadius,
    ...(o.countField ? { countField: o.countField } : {}),
  };
  const renderer: ClusterRenderer = freeze({
    kind: "cluster",
    toJSON: () => structuredClone(desc),
    toMapLibreSource: () => ({ ...sourceOptions }),
    legendItems: () => legend,
    toMapLibre: () => layers,
  });
  return wrapPreset("cluster", renderer, [layers, legend, sourceOptions]);
}

function resolveClusterSteps(
  explicit: readonly ClusterStep[] | undefined,
  colors: readonly string[] | undefined,
): readonly ClusterStep[] {
  const base = explicit?.length ? explicit : DEFAULT_CLUSTER_STEPS;
  const normalized = base.map((e, i) =>
    freeze({
      ...e,
      color: e.color || colors?.[i] || DEFAULT_CLUSTER_STEPS[i % DEFAULT_CLUSTER_STEPS.length].color,
      radius: e.radius ?? 16 + i * 6,
    }),
  );
  assertAscendingNumbers(
    normalized.map((e) => e.threshold),
    "cluster steps",
  );
  return freeze(normalized);
}

function compileClusterFragments(
  steps: readonly ClusterStep[],
  sumProp: string | undefined,
  unclustered: readonly [string, number],
): readonly RendererLayerFragment[] {
  const metric = ["get", sumProp ?? "point_count"];
  const label = sumProp ? ["to-string", ["get", sumProp]] : ["get", "point_count_abbreviated"];
  const has = ["has", "point_count"];
  const white = "#ffffff";
  return freeze([
    frag("clusters", "circle", [
      {
        "circle-color": stepExpr(metric, steps, (e) => e.color),
        "circle-radius": stepExpr(metric, steps, (e, i) => e.radius ?? 16 + i * 6),
        "circle-stroke-color": white,
        "circle-stroke-width": 2,
      },
      has,
    ]),
    frag("cluster-count", "symbol", [
      { "text-color": white },
      has,
      { "text-field": label, "text-size": 12, "text-allow-overlap": true },
    ]),
    frag("unclustered", "circle", [
      {
        "circle-color": unclustered[0],
        "circle-radius": unclustered[1],
        "circle-stroke-color": white,
        "circle-stroke-width": 1.5,
      },
      ["!", has],
    ]),
  ]);
}

function stepExpr(
  metric: readonly unknown[],
  steps: readonly ClusterStep[],
  pick: (entry: ClusterStep, index: number) => unknown,
): unknown {
  return steps.length === 1
    ? pick(steps[0], 0)
    : ["step", metric, pick(steps[0], 0), ...steps.slice(1).flatMap((e, i) => [e.threshold, pick(e, i + 1)])];
}

function buildHeatmapPreset(o: HeatmapVisualizationPreset): VisualizationPresetResult {
  const intensity = checkRange(o.intensity, 1.2, "pos");
  const radius = checkRange(o.radius, 24, "pos");
  const opacity = checkRange(o.opacity, 0.85, "unit");
  const maxZoom = checkRange(o.maxZoom, 15, "nonneg");
  const ramp = normalizeHeatmapRamp(o.colorRamp);
  const paint = compileHeatmapPaint([intensity, radius, opacity, maxZoom], ramp, o);
  const layers = freeze([frag("symbolizer", "heatmap", [paint])]);
  const legend = freeze(
    ramp.map((e) =>
      freeze({ kind: "heatmap-stop" as const, label: `${Math.round(e.stop * 100)}%`, color: e.color, value: e.stop }),
    ),
  );
  const desc: HeatmapRendererDescriptor = {
    kind: "heatmap",
    radius,
    intensity,
    opacity,
    colorRamp: ramp,
    ...(o.weightField ? { weightField: o.weightField } : {}),
  };
  const renderer: HeatmapRenderer = freeze({
    kind: "heatmap",
    toJSON: () => structuredClone(desc),
    legendItems: () => legend,
    toMapLibre: () => layers,
  });
  return wrapPreset("heatmap", renderer, [layers, legend]);
}

function compileHeatmapPaint(
  nums: readonly [number, number, number, number],
  ramp: readonly HeatmapColorStop[],
  o: HeatmapVisualizationPreset,
): Record<string, unknown> {
  const [intensity, radius, opacity, maxZoom] = nums;
  const z = ["zoom"];
  const paint: Record<string, unknown> = {
    "heatmap-intensity": lerp(z, 0, intensity * 0.6, maxZoom, intensity * 2.2),
    "heatmap-radius": lerp(z, 0, Math.max(4, Math.round(radius * 0.35)), maxZoom, radius),
    "heatmap-opacity": lerp(z, Math.max(0, maxZoom - 2), opacity, maxZoom + 1, 0.2),
    "heatmap-color": lerp(["heatmap-density"], ...ramp.flatMap((e) => [e.stop, e.color])),
  };
  if (o.weightField) {
    paint["heatmap-weight"] = lerp(
      ["to-number", ["get", o.weightField], 0],
      0,
      0,
      checkRange(o.weightMax, 10, "pos"),
      1,
    );
  }
  return paint;
}

function normalizeHeatmapRamp(
  ramp: readonly HeatmapColorStop[] | readonly string[] | undefined,
): readonly HeatmapColorStop[] {
  if (!ramp?.length) return DEFAULT_HEATMAP_RAMP;
  if (typeof ramp[0] === "string") {
    const colors = ramp as readonly string[];
    const denom = Math.max(1, colors.length - 1);
    return freeze(
      colors.map((color, i) =>
        freeze({ stop: colors.length === 1 ? 1 : Math.round((i / denom) * 1000) / 1000, color }),
      ),
    );
  }
  const stops = (ramp as readonly HeatmapColorStop[]).map((e) => freeze({ ...e }));
  assertAscendingNumbers(
    stops.map((e) => e.stop),
    "heatmap stops",
  );
  return freeze(stops);
}

function buildChoroplethPreset(o: ChoroplethVisualizationPreset): VisualizationPresetResult {
  const field = o.field.trim();
  if (!field) throw new TypeError("choropleth preset requires a non-empty field.");
  const palette = o.colors?.length ? o.colors : DEFAULT_CHOROPLETH_PALETTE;
  const entries = normalizeChoroplethBreaks(o.breaks, palette);
  const defaultColor = o.defaultColor ?? palette[0];
  const style: readonly [number, string, number] = [
    checkRange(o.opacity, 0.78, "unit"),
    o.outlineColor ?? "#1e293b",
    checkRange(o.outlineWidth, 1, "nonneg"),
  ];
  const colorExpr = [
    "step",
    ["to-number", ["get", field], Number.NEGATIVE_INFINITY],
    defaultColor,
    ...entries.flatMap((e) => [e.min ?? e.max ?? 0, e.color ?? defaultColor]),
  ];
  const compile = (g: RendererGeometryType): readonly RendererLayerFragment[] =>
    compileChoroplethFragments(g, colorExpr, style);
  const legend = buildChoroplethLegend(entries, defaultColor, o.defaultLabel);
  const desc: ClassBreaksRendererDescriptor = {
    kind: "class-breaks",
    field,
    breaks: entries,
    colors: [...palette],
    defaultColor,
    ...(o.defaultLabel ? { defaultLabel: o.defaultLabel } : {}),
  };
  const renderer: ClassBreaksRenderer = freeze({
    kind: "class-breaks",
    toJSON: () => structuredClone(desc),
    legendItems: () => legend,
    toMapLibre: compile,
  });
  return wrapPreset("choropleth", renderer, [compile("polygon"), legend]);
}

function normalizeChoroplethBreaks(
  breaks: readonly number[] | readonly ClassBreakEntry[] | undefined,
  palette: readonly string[],
): readonly ClassBreakEntry[] {
  const src = breaks?.length ? breaks : DEFAULT_CHOROPLETH_BREAKS;
  if (typeof src[0] === "number") {
    const vals = src as readonly number[];
    assertAscendingNumbers(vals, "choropleth breaks");
    return freeze(
      vals.map((min, i) =>
        freeze({
          min,
          ...(vals[i + 1] !== undefined ? { max: vals[i + 1] } : {}),
          color: palette[Math.min(i, palette.length - 1)],
        }),
      ),
    );
  }
  const entries = (src as readonly ClassBreakEntry[]).map((e, i) =>
    freeze({ ...e, color: e.color ?? palette[Math.min(i, palette.length - 1)] }),
  );
  assertAscendingNumbers(
    entries.map((e) => e.min ?? e.max ?? Number.NaN),
    "choropleth breaks",
  );
  return freeze(entries);
}

function compileChoroplethFragments(
  geometry: RendererGeometryType,
  colorExpr: readonly unknown[],
  style: readonly [number, string, number],
): readonly RendererLayerFragment[] {
  const [opacity, outlineColor, outlineWidth] = style;
  if (geometry === "point") {
    return freeze([
      frag("symbolizer", "circle", [
        {
          "circle-color": colorExpr,
          "circle-opacity": opacity,
          "circle-radius": 6,
          "circle-stroke-color": outlineColor,
          "circle-stroke-width": outlineWidth,
        },
      ]),
    ]);
  }
  if (geometry === "line") {
    return freeze([
      frag("symbolizer", "line", [{ "line-color": colorExpr, "line-opacity": opacity, "line-width": 3 }]),
    ]);
  }
  return freeze([
    frag("symbolizer", "fill", [{ "fill-color": colorExpr, "fill-opacity": opacity }]),
    frag("outline", "line", [{ "line-color": outlineColor, "line-width": outlineWidth }]),
  ]);
}
