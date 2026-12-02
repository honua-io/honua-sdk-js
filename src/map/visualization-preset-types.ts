/**
 * Shared types and defaults for {@link buildVisualizationPreset}.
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
