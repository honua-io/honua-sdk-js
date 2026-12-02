/**
 * Pure layer-fragment projection helper shared by `source-to-maplibre` without
 * pulling visualization preset defaults or builders into the base bundle.
 *
 * @module
 */

import type { VisualizationPresetResult } from "./visualization-preset-types.js";

/** Project a compiled visualization preset's layer fragments into frozen MapLibre layer specs. */
export function projectPresetLayers(
  preset: VisualizationPresetResult,
  input: {
    readonly sourceId: string;
    readonly layerId: string;
    readonly geometry?: "point" | "line" | "polygon";
    readonly paint?: Readonly<Record<string, unknown>>;
    readonly layout?: Readonly<Record<string, unknown>>;
    readonly metadata: Readonly<Record<string, unknown>>;
  },
): readonly Readonly<Record<string, unknown>>[] {
  const fragments = input.geometry ? preset.renderer.toMapLibre(input.geometry) : preset.layers;
  return Object.freeze(
    fragments.map((fragment) =>
      Object.freeze({
        id: fragment.role === "symbolizer" ? input.layerId : `${input.layerId}-${fragment.role}`,
        type: fragment.type,
        source: input.sourceId,
        ...(fragment.filter !== undefined ? { filter: fragment.filter } : {}),
        paint: { ...fragment.paint, ...(input.paint ?? {}) },
        ...(Object.keys(fragment.layout).length > 0 || input.layout
          ? { layout: { ...fragment.layout, ...(input.layout ?? {}) } }
          : {}),
        metadata: input.metadata,
      }),
    ),
  );
}
