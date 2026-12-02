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
export function buildVisualizationPreset(o: VisualizationPresetOptions): VisualizationPresetResult {
  if (o.kind === "cluster") return buildCluster(o);
  if (o.kind === "heatmap") return buildHeatmap(o);
  if (o.kind === "choropleth") return buildChoropleth(o);
  throw new TypeError(`Unsupported preset "${String((o as { kind?: unknown }).kind)}".`);
}

function num(v: number | undefined, fb: number, mode: "pos" | "nonneg" | "unit"): number {
  if (v === undefined) return fb;
  const ok = Number.isFinite(v) && (mode === "pos" ? v > 0 : mode === "nonneg" ? v >= 0 : v >= 0 && v <= 1);
  if (!ok) throw new RangeError(`Invalid preset number: ${String(v)}.`);
  return v;
}

function assertAsc(vals: readonly number[]): void {
  for (let i = 0; i < vals.length; i += 1) {
    if (!Number.isFinite(vals[i]) || (i > 0 && vals[i] <= vals[i - 1])) {
      throw new RangeError("Preset thresholds must be strictly ascending.");
    }
  }
}

function buildCluster(o: ClusterVisualizationPreset): VisualizationPresetResult {
  const steps: ClusterStep[] = o.steps?.length
    ? o.steps.map((e, i) => ({
        ...e,
        color: e.color || o.colors?.[i] || CLUSTER_COLORS[i % 4],
        radius: e.radius ?? 16 + i * 6,
      }))
    : CLUSTER_THRESHOLDS.map((threshold, i) => ({
        threshold,
        color: o.colors?.[i] || CLUSTER_COLORS[i],
        radius: 16 + i * 6,
      }));
  assertAsc(steps.map((e) => e.threshold));
  const renderer = clusterRenderer({
    radius: num(o.radius, 50, "pos"),
    maxZoom: num(o.maxZoom, 14, "nonneg"),
    steps,
    unclusteredColor: o.unclusteredColor ?? "#0f766e",
    unclusteredRadius: num(o.unclusteredRadius, 6, "pos"),
    ...(o.countField ? { countField: o.countField } : {}),
  });
  return freeze({
    kind: "cluster",
    renderer,
    sourceOptions: freeze(renderer.toMapLibreSource()),
    layers: renderer.toMapLibre("point"),
    legend: renderer.legendItems(),
  });
}

function buildHeatmap(o: HeatmapVisualizationPreset): VisualizationPresetResult {
  const renderer = heatmapRenderer({
    intensity: num(o.intensity, 1.2, "pos"),
    radius: num(o.radius, 24, "pos"),
    opacity: num(o.opacity, 0.85, "unit"),
    maxZoom: num(o.maxZoom, 15, "nonneg"),
    ...(o.colorRamp?.length ? { colorRamp: o.colorRamp } : {}),
    ...(o.weightField ? { weightField: o.weightField, weightMax: num(o.weightMax, 10, "pos") } : {}),
  });
  return freeze({
    kind: "heatmap",
    renderer,
    sourceOptions: undefined,
    layers: renderer.toMapLibre("point"),
    legend: renderer.legendItems(),
  });
}

function buildChoropleth(o: ChoroplethVisualizationPreset): VisualizationPresetResult {
  const field = o.field.trim();
  if (!field) throw new TypeError("choropleth preset requires a non-empty field.");
  const palette = o.colors?.length ? o.colors : CHOROPLETH_PALETTE;
  const src = o.breaks?.length ? o.breaks : CHOROPLETH_BREAKS;
  const breaks: ClassBreakEntry[] =
    typeof src[0] === "number"
      ? (src as readonly number[]).map((min, i, a) => ({
          min,
          ...(a[i + 1] !== undefined ? { max: a[i + 1] } : {}),
          color: palette[Math.min(i, palette.length - 1)],
        }))
      : (src as readonly ClassBreakEntry[]).map((e, i) => ({
          ...e,
          color: e.color ?? palette[Math.min(i, palette.length - 1)],
        }));
  assertAsc(breaks.map((e) => e.min ?? e.max ?? Number.NaN));
  const renderer = classBreaksRenderer({
    field,
    breaks,
    colors: [...palette],
    defaultColor: o.defaultColor ?? palette[0],
    ...(o.defaultLabel ? { defaultLabel: o.defaultLabel } : {}),
    opacity: num(o.opacity, 0.78, "unit"),
    outlineColor: o.outlineColor ?? "#1e293b",
    outlineWidth: num(o.outlineWidth, 1, "nonneg"),
  });
  return freeze({
    kind: "choropleth",
    renderer,
    sourceOptions: undefined,
    layers: renderer.toMapLibre("polygon"),
    legend: renderer.legendItems(),
  });
}
