/**
 * One-line cartographic visualization presets (`cluster`, `heatmap`, `choropleth`)
 * delegating directly to the canonical renderers in `src/style/renderers.ts`
 * so `rendererFromJSON(preset.renderer.toJSON())` round-trips losslessly.
 *
 * @module
 */

import {
  type ClassBreakEntry,
  type ClusterStep,
  classBreaksRenderer,
  clusterRenderer,
  heatmapRenderer,
} from "../style/renderers.js";
import type {
  ChoroplethVisualizationPreset,
  ClusterVisualizationPreset,
  HeatmapVisualizationPreset,
  VisualizationPresetOptions,
  VisualizationPresetResult,
} from "./visualization-preset-types.js";

export type {
  ChoroplethVisualizationPreset,
  ClusterVisualizationPreset,
  HeatmapVisualizationPreset,
  VisualizationPresetOptions,
  VisualizationPresetResult,
} from "./visualization-preset-types.js";

const freeze = Object.freeze;
const CLUSTER_COLORS = ["#0ea5e9", "#2563eb", "#7c3aed", "#be185d"];
const CLUSTER_THRESHOLDS = [0, 25, 100, 500];
const CHOROPLETH_BREAKS = [0, 25, 50, 75, 100];
const CHOROPLETH_PALETTE = ["#eff6ff", "#bfdbfe", "#60a5fa", "#2563eb", "#1e3a8a"];

/** Build a ready-to-mount MapLibre visualization preset (`cluster`, `heatmap`, or `choropleth`). */
export function buildVisualizationPreset(options: VisualizationPresetOptions): VisualizationPresetResult {
  if (options.kind === "cluster") return buildCluster(options);
  if (options.kind === "heatmap") return buildHeatmap(options);
  if (options.kind === "choropleth") return buildChoropleth(options);
  throw new TypeError(`Unsupported preset "${String((options as { kind?: unknown }).kind)}".`);
}

function positiveNumber(value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`Invalid positive preset number: ${String(value)}.`);
  return value;
}

function nonNegativeNumber(value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (!Number.isFinite(value) || value < 0)
    throw new RangeError(`Invalid non-negative preset number: ${String(value)}.`);
  return value;
}

function unitNumber(value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new RangeError(`Invalid unit preset number: ${String(value)}.`);
  }
  return value;
}

function assertAscending(values: readonly number[]): void {
  for (let index = 0; index < values.length; index += 1) {
    if (!Number.isFinite(values[index]) || (index > 0 && values[index] <= values[index - 1])) {
      throw new RangeError("Preset thresholds must be strictly ascending.");
    }
  }
}

function resolveClusterSteps(options: ClusterVisualizationPreset): ClusterStep[] {
  const paletteLength = CLUSTER_COLORS.length;
  if (options.steps?.length) {
    return options.steps.map((step, index) => ({
      ...step,
      color: step.color || options.colors?.[index] || CLUSTER_COLORS[index % paletteLength],
      radius: step.radius ?? 16 + index * 6,
    }));
  }
  return CLUSTER_THRESHOLDS.map((threshold, index) => ({
    threshold,
    color: options.colors?.[index] || CLUSTER_COLORS[index % paletteLength],
    radius: 16 + index * 6,
  }));
}

function buildCluster(options: ClusterVisualizationPreset): VisualizationPresetResult {
  const steps = resolveClusterSteps(options);
  assertAscending(steps.map((step) => step.threshold));
  const renderer = clusterRenderer({
    radius: positiveNumber(options.radius, 50),
    maxZoom: nonNegativeNumber(options.maxZoom, 14),
    steps,
    unclusteredColor: options.unclusteredColor ?? "#0f766e",
    unclusteredRadius: positiveNumber(options.unclusteredRadius, 6),
    ...(options.countField ? { countField: options.countField } : {}),
  });
  return freeze({
    kind: "cluster",
    renderer,
    sourceOptions: freeze(renderer.toMapLibreSource()),
    layers: renderer.toMapLibre("point"),
    legend: renderer.legendItems(),
  });
}

function buildHeatmap(options: HeatmapVisualizationPreset): VisualizationPresetResult {
  const renderer = heatmapRenderer({
    intensity: positiveNumber(options.intensity, 1.2),
    radius: positiveNumber(options.radius, 24),
    opacity: unitNumber(options.opacity, 0.85),
    maxZoom: nonNegativeNumber(options.maxZoom, 15),
    ...(options.colorRamp?.length ? { colorRamp: options.colorRamp } : {}),
    ...(options.weightField
      ? { weightField: options.weightField, weightMax: positiveNumber(options.weightMax, 10) }
      : {}),
  });
  return freeze({
    kind: "heatmap",
    renderer,
    sourceOptions: undefined,
    layers: renderer.toMapLibre("point"),
    legend: renderer.legendItems(),
  });
}

function resolveChoroplethBreaks(
  rawBreaks: ChoroplethVisualizationPreset["breaks"],
  palette: readonly string[],
): ClassBreakEntry[] {
  const source = rawBreaks?.length ? rawBreaks : CHOROPLETH_BREAKS;
  if (typeof source[0] === "number") {
    return (source as readonly number[]).map((min, index, values) => ({
      min,
      ...(values[index + 1] !== undefined ? { max: values[index + 1] } : {}),
      color: palette[Math.min(index, palette.length - 1)],
    }));
  }
  return (source as readonly ClassBreakEntry[]).map((entry, index) => ({
    ...entry,
    color: entry.color ?? palette[Math.min(index, palette.length - 1)],
  }));
}

function buildChoropleth(options: ChoroplethVisualizationPreset): VisualizationPresetResult {
  const field = options.field.trim();
  if (!field) throw new TypeError("choropleth preset requires a non-empty field.");
  const palette = options.colors?.length ? options.colors : CHOROPLETH_PALETTE;
  const breaks = resolveChoroplethBreaks(options.breaks, palette);
  assertAscending(breaks.map((entry) => entry.min ?? entry.max ?? Number.NaN));
  const renderer = classBreaksRenderer({
    field,
    breaks,
    colors: [...palette],
    defaultColor: options.defaultColor ?? palette[0],
    ...(options.defaultLabel ? { defaultLabel: options.defaultLabel } : {}),
    opacity: unitNumber(options.opacity, 0.78),
    outlineColor: options.outlineColor ?? "#1e293b",
    outlineWidth: nonNegativeNumber(options.outlineWidth, 1),
  });
  return freeze({
    kind: "choropleth",
    renderer,
    sourceOptions: undefined,
    layers: renderer.toMapLibre("polygon"),
    legend: renderer.legendItems(),
  });
}
