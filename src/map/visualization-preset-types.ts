/**
 * Shared types, default palettes, and numeric validators for
 * {@link buildVisualizationPreset}.
 *
 * @module
 */

import type {
  ClassBreakEntry,
  ClusterStep,
  HeatmapColorStop,
  Renderer,
  RendererLayerFragment,
  RendererLegendItem,
} from "../style/renderers.js";

/** Preset configuration for graduated GeoJSON point clustering. */
export interface ClusterVisualizationPreset {
  readonly kind: "cluster";
  readonly radius?: number;
  readonly maxZoom?: number;
  readonly countField?: string;
  readonly steps?: readonly ClusterStep[];
  readonly colors?: readonly string[];
  readonly unclusteredColor?: string;
  readonly unclusteredRadius?: number;
}

/** Preset configuration for a zoom-interpolated density heatmap. */
export interface HeatmapVisualizationPreset {
  readonly kind: "heatmap";
  readonly weightField?: string;
  readonly weightMax?: number;
  readonly intensity?: number;
  readonly radius?: number;
  readonly opacity?: number;
  readonly maxZoom?: number;
  readonly colorRamp?: readonly HeatmapColorStop[] | readonly string[];
}

/** Preset configuration for a stepped choropleth fill + outline layer. */
export interface ChoroplethVisualizationPreset {
  readonly kind: "choropleth";
  readonly field: string;
  readonly breaks?: readonly number[] | readonly ClassBreakEntry[];
  readonly colors?: readonly string[];
  readonly defaultColor?: string;
  readonly defaultLabel?: string;
  readonly opacity?: number;
  readonly outlineColor?: string;
  readonly outlineWidth?: number;
}

/** Discriminated union of supported one-line visualization presets. */
export type VisualizationPresetOptions =
  | ClusterVisualizationPreset
  | HeatmapVisualizationPreset
  | ChoroplethVisualizationPreset;

/** Compiled visualization preset with MapLibre source options, layer fragments, legend, and Renderer. */
export interface VisualizationPresetResult {
  readonly kind: VisualizationPresetOptions["kind"];
  readonly renderer: Renderer;
  readonly sourceOptions: Readonly<Record<string, unknown>> | undefined;
  readonly layers: readonly RendererLayerFragment[];
  readonly legend: readonly RendererLegendItem[];
}

export const DEFAULT_CLUSTER_STEPS: readonly ClusterStep[] = Object.freeze([
  Object.freeze({ threshold: 0, color: "#0ea5e9", radius: 16, label: "1–24" }),
  Object.freeze({ threshold: 25, color: "#2563eb", radius: 22, label: "25–99" }),
  Object.freeze({ threshold: 100, color: "#7c3aed", radius: 28, label: "100–499" }),
  Object.freeze({ threshold: 500, color: "#be185d", radius: 34, label: "≥ 500" }),
]);

export const DEFAULT_HEATMAP_RAMP: readonly HeatmapColorStop[] = Object.freeze([
  Object.freeze({ stop: 0, color: "rgba(15, 23, 42, 0)" }),
  Object.freeze({ stop: 0.2, color: "#38bdf8" }),
  Object.freeze({ stop: 0.45, color: "#34d399" }),
  Object.freeze({ stop: 0.7, color: "#facc15" }),
  Object.freeze({ stop: 0.88, color: "#fb923c" }),
  Object.freeze({ stop: 1, color: "#dc2626" }),
]);

export const DEFAULT_CHOROPLETH_BREAKS: readonly number[] = Object.freeze([0, 25, 50, 75, 100]);
export const DEFAULT_CHOROPLETH_PALETTE: readonly string[] = Object.freeze([
  "#eff6ff",
  "#bfdbfe",
  "#60a5fa",
  "#2563eb",
  "#1e3a8a",
]);

export function assertAscendingNumbers(values: readonly number[], label: string): void {
  for (let index = 0; index < values.length; index += 1) {
    if (!Number.isFinite(values[index])) throw new RangeError(`${label} must contain finite numbers.`);
    if (index > 0 && values[index] <= values[index - 1]) {
      throw new RangeError(`${label} must be strictly ascending.`);
    }
  }
}

export function positiveNumber(value: number | undefined, fallback: number, name: string): number {
  if (value === undefined) return fallback;
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${name} must be a positive finite number.`);
  return value;
}

export function nonNegativeNumber(value: number | undefined, fallback: number, name: string): number {
  if (value === undefined) return fallback;
  if (!Number.isFinite(value) || value < 0) throw new RangeError(`${name} must be a non-negative finite number.`);
  return value;
}

export function unitNumber(value: number | undefined, fallback: number, name: string): number {
  if (value === undefined) return fallback;
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new RangeError(`${name} must be between 0 and 1.`);
  }
  return value;
}

export function buildClusterLegend(
  steps: readonly ClusterStep[],
  unclusteredColor: string,
): readonly RendererLegendItem[] {
  const items: RendererLegendItem[] = steps.map((entry, index) => {
    const next = steps[index + 1];
    return Object.freeze({
      kind: "cluster-step" as const,
      label: entry.label ?? (next ? `${entry.threshold}–${next.threshold - 1}` : `≥ ${entry.threshold}`),
      color: entry.color,
      minValue: entry.threshold,
      ...(next ? { maxValue: next.threshold } : {}),
    });
  });
  items.push(Object.freeze({ kind: "default" as const, label: "Single feature", color: unclusteredColor }));
  return Object.freeze(items);
}

export function buildChoroplethLegend(
  entries: readonly ClassBreakEntry[],
  defaultColor: string,
  defaultLabel?: string,
): readonly RendererLegendItem[] {
  const items: RendererLegendItem[] = entries.map((entry) =>
    Object.freeze({
      kind: "class-break" as const,
      label: entry.label ?? formatBreakRange(entry.min, entry.max),
      color: entry.color ?? defaultColor,
      ...(entry.min !== undefined ? { minValue: entry.min } : {}),
      ...(entry.max !== undefined ? { maxValue: entry.max } : {}),
    }),
  );
  if (defaultLabel) {
    items.push(Object.freeze({ kind: "default" as const, label: defaultLabel, color: defaultColor }));
  }
  return Object.freeze(items);
}

function formatBreakRange(min: number | undefined, max: number | undefined): string {
  if (min !== undefined && max !== undefined) return `${min}–${max}`;
  if (min !== undefined) return `≥ ${min}`;
  if (max !== undefined) return `≤ ${max}`;
  return "Value";
}
