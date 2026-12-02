/**
 * Pure layer-fragment projection helper shared by `source-to-maplibre` and
 * `automatic-source-strategy` without pulling visualization preset defaults or
 * builders into the base bundle.
 *
 * @module
 */

import type { VisualizationPresetResult } from "./visualization-preset-types.js";

const PRIMARY_PRESET_ROLES = new Set(["symbolizer", "clusters", "heatmap"]);

/** Project a compiled visualization preset's layer fragments into frozen MapLibre layer specs. */
export function projectPresetLayers(
  preset: VisualizationPresetResult,
  input: {
    readonly sourceId: string;
    readonly layerId: string;
    readonly sourceLayer?: string;
    readonly geometry?: "point" | "line" | "polygon";
    readonly minzoom?: number;
    readonly maxzoom?: number;
    readonly paint?: Readonly<Record<string, unknown>>;
    readonly layout?: Readonly<Record<string, unknown>>;
    readonly metadata: Readonly<Record<string, unknown>>;
  },
): readonly Readonly<Record<string, unknown>>[] {
  const fragments = input.geometry ? preset.renderer.toMapLibre(input.geometry) : preset.layers;
  return Object.freeze(
    fragments.map((fragment) => {
      const applyOverrides = PRIMARY_PRESET_ROLES.has(fragment.role);
      const paintOverrides = applyOverrides ? input.paint : undefined;
      const layoutOverrides = applyOverrides ? input.layout : undefined;
      return Object.freeze({
        id: fragment.role === "symbolizer" ? input.layerId : `${input.layerId}-${fragment.role}`,
        type: fragment.type,
        source: input.sourceId,
        ...(input.sourceLayer ? { "source-layer": input.sourceLayer } : {}),
        ...(input.minzoom !== undefined ? { minzoom: input.minzoom } : {}),
        ...(input.maxzoom !== undefined ? { maxzoom: input.maxzoom } : {}),
        ...(fragment.filter !== undefined ? { filter: fragment.filter } : {}),
        paint: { ...fragment.paint, ...(paintOverrides ?? {}) },
        ...(Object.keys(fragment.layout).length > 0 || layoutOverrides
          ? { layout: { ...fragment.layout, ...(layoutOverrides ?? {}) } }
          : {}),
        metadata: input.metadata,
      });
    }),
  );
}
