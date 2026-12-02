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

export const freeze = Object.freeze;

export const DEFAULT_CLUSTER_STEPS: readonly ClusterStep[] = /*#__PURE__*/ freeze(
  (
    [
      [0, "#0ea5e9", 16, "1–24"],
      [25, "#2563eb", 22, "25–99"],
      [100, "#7c3aed", 28, "100–499"],
      [500, "#be185d", 34, "≥ 500"],
    ] as const
  ).map(([threshold, color, radius, label]) => freeze({ threshold, color, radius, label })),
);

export const DEFAULT_HEATMAP_RAMP: readonly HeatmapColorStop[] = /*#__PURE__*/ freeze(
  (
    [
      [0, "rgba(15, 23, 42, 0)"],
      [0.2, "#38bdf8"],
      [0.45, "#34d399"],
      [0.7, "#facc15"],
      [0.88, "#fb923c"],
      [1, "#dc2626"],
    ] as const
  ).map(([stop, color]) => freeze({ stop, color })),
);

export const DEFAULT_CHOROPLETH_BREAKS: readonly number[] = /*#__PURE__*/ freeze([0, 25, 50, 75, 100]);
export const DEFAULT_CHOROPLETH_PALETTE: readonly string[] = /*#__PURE__*/ freeze([
  "#eff6ff",
  "#bfdbfe",
  "#60a5fa",
  "#2563eb",
  "#1e3a8a",
]);

export function assertAscendingNumbers(values: readonly number[], label: string): void {
  for (let i = 0; i < values.length; i += 1) {
    if (!Number.isFinite(values[i]) || (i > 0 && values[i] <= values[i - 1])) {
      throw new RangeError(`${label} must be strictly ascending.`);
    }
  }
}

export function checkRange(value: number | undefined, fallback: number, mode: "pos" | "nonneg" | "unit"): number {
  if (value === undefined) return fallback;
  const ok =
    Number.isFinite(value) && (mode === "pos" ? value > 0 : mode === "nonneg" ? value >= 0 : value >= 0 && value <= 1);
  if (!ok) throw new RangeError(`Invalid preset number: ${String(value)}.`);
  return value;
}

export function buildClusterLegend(
  steps: readonly ClusterStep[],
  unclusteredColor: string,
): readonly RendererLegendItem[] {
  const items: RendererLegendItem[] = steps.map((e, i) => {
    const next = steps[i + 1];
    return freeze({
      kind: "cluster-step" as const,
      label: e.label ?? (next ? `${e.threshold}–${next.threshold - 1}` : `≥ ${e.threshold}`),
      color: e.color,
      minValue: e.threshold,
      ...(next ? { maxValue: next.threshold } : {}),
    });
  });
  items.push(freeze({ kind: "default" as const, label: "Single feature", color: unclusteredColor }));
  return freeze(items);
}

export function buildChoroplethLegend(
  entries: readonly ClassBreakEntry[],
  defaultColor: string,
  defaultLabel?: string,
): readonly RendererLegendItem[] {
  const items: RendererLegendItem[] = entries.map((e) =>
    freeze({
      kind: "class-break" as const,
      label:
        e.label ??
        (e.min !== undefined && e.max !== undefined
          ? `${e.min}–${e.max}`
          : e.min !== undefined
            ? `≥ ${e.min}`
            : e.max !== undefined
              ? `≤ ${e.max}`
              : "Value"),
      color: e.color ?? defaultColor,
      ...(e.min !== undefined ? { minValue: e.min } : {}),
      ...(e.max !== undefined ? { maxValue: e.max } : {}),
    }),
  );
  if (defaultLabel) items.push(freeze({ kind: "default" as const, label: defaultLabel, color: defaultColor }));
  return freeze(items);
}
