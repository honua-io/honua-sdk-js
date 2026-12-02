/**
 * Shared style-compilation helpers for {@link heatmapRenderer} zoom/weight
 * interpolation and {@link classBreaksRenderer} opacity/outline styling.
 *
 * @module
 */

import type {
  ClassBreaksRendererDescriptor,
  HeatmapColorStop,
  HeatmapRendererDescriptor,
  RendererLayerFragment,
} from "./renderers.js";

const lerp = (input: unknown, ...stops: readonly unknown[]): readonly unknown[] => [
  "interpolate",
  ["linear"],
  input,
  ...stops,
];

/** Compile MapLibre heatmap paint properties, honoring optional zoom and weight bounds. */
export function compileHeatmapPaint(
  d: HeatmapRendererDescriptor,
  ramp: readonly HeatmapColorStop[],
): Record<string, unknown> {
  const r = d.radius ?? 30;
  const i = d.intensity ?? 1;
  const z = d.maxZoom;
  const zm = ["zoom"];
  const paint: Record<string, unknown> = {
    "heatmap-radius": z !== undefined ? lerp(zm, 0, Math.max(4, Math.round(r * 0.35)), z, r) : r,
    "heatmap-intensity": z !== undefined ? lerp(zm, 0, i * 0.6, z, i * 2.2) : i,
    "heatmap-color": lerp(["heatmap-density"], ...ramp.flatMap((e) => [e.stop, e.color])),
  };
  if (d.weightField !== undefined) {
    const w = ["to-number", ["get", d.weightField], 0];
    paint["heatmap-weight"] = d.weightMax !== undefined ? lerp(w, 0, 0, d.weightMax, 1) : w;
  }
  if (z !== undefined) paint["heatmap-opacity"] = lerp(zm, Math.max(0, z - 2), d.opacity ?? 0.85, z + 1, 0.2);
  else if (d.opacity !== undefined) paint["heatmap-opacity"] = d.opacity;
  return paint;
}

/** Apply optional opacity and outline/stroke properties from a class-breaks descriptor. */
export function applyClassBreakExtras(
  type: string,
  fragments: readonly RendererLayerFragment[],
  d: ClassBreaksRendererDescriptor,
): readonly RendererLayerFragment[] {
  const { opacity: op, outlineColor: oc, outlineWidth: ow } = d;
  if (op === undefined && oc === undefined && ow === undefined) return fragments;
  const paint: Record<string, unknown> = { ...fragments[0].paint };
  if (op !== undefined) paint[`${type}-opacity`] = op;
  if (type === "circle") {
    paint["circle-radius"] ??= 6;
    if (oc !== undefined) paint["circle-stroke-color"] = oc;
    if (ow !== undefined) paint["circle-stroke-width"] = ow;
  } else if (type === "line" && op !== undefined) {
    paint["line-width"] ??= 3;
  }
  const out: RendererLayerFragment[] = [Object.freeze({ ...fragments[0], paint }), ...fragments.slice(1)];
  if (type === "fill" && (oc !== undefined || ow !== undefined) && !out.some((f) => f.role === "outline")) {
    out.push(
      Object.freeze({
        role: "outline" as const,
        type: "line",
        paint: { "line-color": oc ?? "#1e293b", "line-width": ow ?? 1 },
        layout: {},
      }),
    );
  }
  return Object.freeze(out);
}
