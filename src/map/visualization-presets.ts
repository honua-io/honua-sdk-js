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
  RendererGeometryType,
  RendererLayerFragment,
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
  nonNegativeNumber,
  positiveNumber,
  unitNumber,
} from "./visualization-preset-types.js";

export type {
  ChoroplethVisualizationPreset,
  ClusterVisualizationPreset,
  HeatmapVisualizationPreset,
  VisualizationPresetOptions,
  VisualizationPresetResult,
} from "./visualization-preset-types.js";

interface ClusterCompileConfig {
  readonly steps: readonly ClusterStep[];
  readonly sumProp: string | undefined;
  readonly unclusteredColor: string;
  readonly unclusteredRadius: number;
}

interface ChoroplethStyleConfig {
  readonly opacity: number;
  readonly outlineColor: string;
  readonly outlineWidth: number;
}

/** Build a ready-to-mount MapLibre visualization preset (`cluster`, `heatmap`, or `choropleth`). */
export function buildVisualizationPreset(options: VisualizationPresetOptions): VisualizationPresetResult {
  switch (options.kind) {
    case "cluster":
      return buildClusterPreset(options);
    case "heatmap":
      return buildHeatmapPreset(options);
    case "choropleth":
      return buildChoroplethPreset(options);
    default:
      throw new TypeError(`Unsupported visualization preset kind "${String((options as { kind?: unknown }).kind)}".`);
  }
}

function buildClusterPreset(options: ClusterVisualizationPreset): VisualizationPresetResult {
  const radius = positiveNumber(options.radius, 50, "cluster radius");
  const maxZoom = nonNegativeNumber(options.maxZoom, 14, "cluster maxZoom");
  const unclusteredColor = options.unclusteredColor ?? "#0f766e";
  const unclusteredRadius = positiveNumber(options.unclusteredRadius, 6, "unclusteredRadius");
  const steps = resolveClusterSteps(options.steps, options.colors);
  const sumProp = options.countField ? `${options.countField}_sum` : undefined;
  const sourceOptions = Object.freeze({
    cluster: true,
    clusterRadius: radius,
    clusterMaxZoom: maxZoom,
    ...(options.countField && sumProp ? { clusterProperties: { [sumProp]: ["+", ["get", options.countField]] } } : {}),
  });
  const layers = compileClusterFragments({ steps, sumProp, unclusteredColor, unclusteredRadius });
  const legend = buildClusterLegend(steps, unclusteredColor);
  const descriptor: ClusterRendererDescriptor = {
    kind: "cluster",
    radius,
    maxZoom,
    steps,
    unclusteredColor,
    unclusteredRadius,
    ...(options.countField ? { countField: options.countField } : {}),
  };
  const renderer: ClusterRenderer = Object.freeze({
    kind: "cluster",
    toJSON: () => structuredClone(descriptor),
    toMapLibreSource: () => ({ ...sourceOptions }),
    legendItems: () => legend,
    toMapLibre: () => layers,
  });
  return Object.freeze({ kind: "cluster", renderer, sourceOptions, layers, legend });
}

function resolveClusterSteps(
  explicit: readonly ClusterStep[] | undefined,
  colors: readonly string[] | undefined,
): readonly ClusterStep[] {
  const base = explicit && explicit.length > 0 ? explicit : DEFAULT_CLUSTER_STEPS;
  const normalized = base.map((entry, index) =>
    Object.freeze({
      ...entry,
      color: entry.color || colors?.[index] || DEFAULT_CLUSTER_STEPS[index % DEFAULT_CLUSTER_STEPS.length].color,
      radius: entry.radius ?? 16 + index * 6,
    }),
  );
  assertAscendingNumbers(
    normalized.map((entry) => entry.threshold),
    "cluster preset steps",
  );
  return Object.freeze(normalized);
}

function compileClusterFragments(config: ClusterCompileConfig): readonly RendererLayerFragment[] {
  const metric = ["get", config.sumProp ?? "point_count"];
  const labelField = config.sumProp ? ["to-string", ["get", config.sumProp]] : ["get", "point_count_abbreviated"];
  return Object.freeze([
    Object.freeze({
      role: "clusters" as const,
      type: "circle",
      filter: ["has", "point_count"],
      paint: {
        "circle-color": buildStepExpression(metric, config.steps, (entry) => entry.color),
        "circle-radius": buildStepExpression(metric, config.steps, (entry, index) => entry.radius ?? 16 + index * 6),
        "circle-stroke-color": "#ffffff",
        "circle-stroke-width": 2,
      },
      layout: {},
    }),
    Object.freeze({
      role: "cluster-count" as const,
      type: "symbol",
      filter: ["has", "point_count"],
      paint: { "text-color": "#ffffff" },
      layout: { "text-field": labelField, "text-size": 12, "text-allow-overlap": true },
    }),
    Object.freeze({
      role: "unclustered" as const,
      type: "circle",
      filter: ["!", ["has", "point_count"]],
      paint: {
        "circle-color": config.unclusteredColor,
        "circle-radius": config.unclusteredRadius,
        "circle-stroke-color": "#ffffff",
        "circle-stroke-width": 1.5,
      },
      layout: {},
    }),
  ]);
}

function buildStepExpression(
  metric: readonly unknown[],
  steps: readonly ClusterStep[],
  pick: (entry: ClusterStep, index: number) => unknown,
): unknown {
  if (steps.length === 1) return pick(steps[0], 0);
  return [
    "step",
    metric,
    pick(steps[0], 0),
    ...steps.slice(1).flatMap((entry, index) => [entry.threshold, pick(entry, index + 1)]),
  ];
}

function buildHeatmapPreset(options: HeatmapVisualizationPreset): VisualizationPresetResult {
  const intensity = positiveNumber(options.intensity, 1.2, "heatmap intensity");
  const radius = positiveNumber(options.radius, 24, "heatmap radius");
  const opacity = unitNumber(options.opacity, 0.85, "heatmap opacity");
  const maxZoom = nonNegativeNumber(options.maxZoom, 15, "heatmap maxZoom");
  const ramp = normalizeHeatmapRamp(options.colorRamp);
  const paint = compileHeatmapPaint({ options, intensity, radius, opacity, maxZoom, ramp });
  const layers = Object.freeze([Object.freeze({ role: "symbolizer" as const, type: "heatmap", paint, layout: {} })]);
  const legend = Object.freeze(
    ramp.map((entry) =>
      Object.freeze({
        kind: "heatmap-stop" as const,
        label: `${Math.round(entry.stop * 100)}%`,
        color: entry.color,
        value: entry.stop,
      }),
    ),
  );
  const descriptor: HeatmapRendererDescriptor = {
    kind: "heatmap",
    radius,
    intensity,
    opacity,
    colorRamp: ramp,
    ...(options.weightField ? { weightField: options.weightField } : {}),
  };
  const renderer: HeatmapRenderer = Object.freeze({
    kind: "heatmap",
    toJSON: () => structuredClone(descriptor),
    legendItems: () => legend,
    toMapLibre: () => layers,
  });
  return Object.freeze({ kind: "heatmap", renderer, sourceOptions: undefined, layers, legend });
}

function compileHeatmapPaint(input: {
  readonly options: HeatmapVisualizationPreset;
  readonly intensity: number;
  readonly radius: number;
  readonly opacity: number;
  readonly maxZoom: number;
  readonly ramp: readonly HeatmapColorStop[];
}): Record<string, unknown> {
  const { options, intensity, radius, opacity, maxZoom, ramp } = input;
  const paint: Record<string, unknown> = {
    "heatmap-intensity": ["interpolate", ["linear"], ["zoom"], 0, intensity * 0.6, maxZoom, intensity * 2.2],
    "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 0, Math.max(4, Math.round(radius * 0.35)), maxZoom, radius],
    "heatmap-opacity": ["interpolate", ["linear"], ["zoom"], Math.max(0, maxZoom - 2), opacity, maxZoom + 1, 0.2],
    "heatmap-color": [
      "interpolate",
      ["linear"],
      ["heatmap-density"],
      ...ramp.flatMap((entry) => [entry.stop, entry.color]),
    ],
  };
  if (options.weightField) {
    const weightMax = positiveNumber(options.weightMax, 10, "heatmap weightMax");
    paint["heatmap-weight"] = [
      "interpolate",
      ["linear"],
      ["to-number", ["get", options.weightField], 0],
      0,
      0,
      weightMax,
      1,
    ];
  }
  return paint;
}

function normalizeHeatmapRamp(
  ramp: readonly HeatmapColorStop[] | readonly string[] | undefined,
): readonly HeatmapColorStop[] {
  if (!ramp || ramp.length === 0) return DEFAULT_HEATMAP_RAMP;
  if (typeof ramp[0] === "string") {
    const colors = ramp as readonly string[];
    if (colors.length === 1) return Object.freeze([Object.freeze({ stop: 1, color: colors[0] })]);
    return Object.freeze(
      colors.map((color, index) =>
        Object.freeze({ stop: Math.round((index / (colors.length - 1)) * 1000) / 1000, color }),
      ),
    );
  }
  const stops = (ramp as readonly HeatmapColorStop[]).map((entry) => Object.freeze({ ...entry }));
  assertAscendingNumbers(
    stops.map((entry) => entry.stop),
    "heatmap colorRamp stops",
  );
  return Object.freeze(stops);
}

function buildChoroplethPreset(options: ChoroplethVisualizationPreset): VisualizationPresetResult {
  const field = options.field.trim();
  if (!field) throw new TypeError("choropleth preset requires a non-empty field name.");
  const palette = options.colors && options.colors.length > 0 ? options.colors : DEFAULT_CHOROPLETH_PALETTE;
  const entries = normalizeChoroplethBreaks(options.breaks, palette);
  const defaultColor = options.defaultColor ?? palette[0];
  const style: ChoroplethStyleConfig = {
    opacity: unitNumber(options.opacity, 0.78, "choropleth opacity"),
    outlineColor: options.outlineColor ?? "#1e293b",
    outlineWidth: nonNegativeNumber(options.outlineWidth, 1, "choropleth outlineWidth"),
  };
  const colorExpr = [
    "step",
    ["to-number", ["get", field], Number.NEGATIVE_INFINITY],
    defaultColor,
    ...entries.flatMap((entry) => [entry.min ?? entry.max ?? 0, entry.color ?? defaultColor]),
  ];
  const compile = (geometry: RendererGeometryType): readonly RendererLayerFragment[] =>
    compileChoroplethFragments(geometry, colorExpr, style);
  const legend = buildChoroplethLegend(entries, defaultColor, options.defaultLabel);
  const descriptor: ClassBreaksRendererDescriptor = {
    kind: "class-breaks",
    field,
    breaks: entries,
    colors: [...palette],
    defaultColor,
    ...(options.defaultLabel ? { defaultLabel: options.defaultLabel } : {}),
  };
  const renderer: ClassBreaksRenderer = Object.freeze({
    kind: "class-breaks",
    toJSON: () => structuredClone(descriptor),
    legendItems: () => legend,
    toMapLibre: compile,
  });
  return Object.freeze({ kind: "choropleth", renderer, sourceOptions: undefined, layers: compile("polygon"), legend });
}

function normalizeChoroplethBreaks(
  breaks: readonly number[] | readonly ClassBreakEntry[] | undefined,
  palette: readonly string[],
): readonly ClassBreakEntry[] {
  const thresholds = !breaks || breaks.length === 0 ? DEFAULT_CHOROPLETH_BREAKS : breaks;
  if (typeof thresholds[0] === "number") {
    const values = thresholds as readonly number[];
    assertAscendingNumbers(values, "choropleth breaks");
    return Object.freeze(
      values.map((min, index) =>
        Object.freeze({
          min,
          ...(values[index + 1] !== undefined ? { max: values[index + 1] } : {}),
          color: palette[Math.min(index, palette.length - 1)],
        }),
      ),
    );
  }
  const entries = (thresholds as readonly ClassBreakEntry[]).map((entry, index) =>
    Object.freeze({ ...entry, color: entry.color ?? palette[Math.min(index, palette.length - 1)] }),
  );
  assertAscendingNumbers(
    entries.map((entry) => entry.min ?? entry.max ?? Number.NaN),
    "choropleth breaks",
  );
  return Object.freeze(entries);
}

function compileChoroplethFragments(
  geometry: RendererGeometryType,
  colorExpr: readonly unknown[],
  style: ChoroplethStyleConfig,
): readonly RendererLayerFragment[] {
  if (geometry === "point") {
    const paint = {
      "circle-color": colorExpr,
      "circle-opacity": style.opacity,
      "circle-radius": 6,
      "circle-stroke-color": style.outlineColor,
      "circle-stroke-width": style.outlineWidth,
    };
    return Object.freeze([Object.freeze({ role: "symbolizer" as const, type: "circle", paint, layout: {} })]);
  }
  if (geometry === "line") {
    const paint = { "line-color": colorExpr, "line-opacity": style.opacity, "line-width": 3 };
    return Object.freeze([Object.freeze({ role: "symbolizer" as const, type: "line", paint, layout: {} })]);
  }
  return Object.freeze([
    Object.freeze({
      role: "symbolizer" as const,
      type: "fill",
      paint: { "fill-color": colorExpr, "fill-opacity": style.opacity },
      layout: {},
    }),
    Object.freeze({
      role: "outline" as const,
      type: "line",
      paint: { "line-color": style.outlineColor, "line-width": style.outlineWidth },
      layout: {},
    }),
  ]);
}
