import type { ClassificationMethod, VisualizationPreset } from "./types.js";

export {
  DEFAULT_TERRAIN_DEM_URL,
  buildDarkSkySpec,
  buildLightSkySpec,
  buildSkySpec,
  buildTerrainDemSource,
  buildTerrainHillshadeLayer,
  resolveBasemapStyle,
} from "./style-basemap.js";
export type { ResolveBasemapOptions } from "./style-basemap.js";

/**
 * Perceptually uniform, colorblind-safe default cartographic palettes:
 * - Sequential: `blues`, `yl-or-rd`, `teal-gold`, `viridis`, `plasma`, `cyan-glow`,
 *   `ink-vermilion`, `parchment-ochre`, `marine-phosphor`, `alpine-slate`
 * - Diverging: `blue-neutral-rust` (colorblind-safe blue -> neutral -> rust)
 * - Qualitative: `okabe-ito`, with a color for each of the 9 categories that a map shows by default
 */
export const HONUA_PALETTES = {
  blues: ["#b8d8eb", "#74b3d8", "#3587be", "#125c96", "#083661"],
  "yl-or-rd": ["#fee5c2", "#fdbb74", "#f17942", "#d73827", "#8f0f19"],
  "teal-gold": ["#c8e6df", "#6ec0b5", "#278e8d", "#c78b2a", "#784412"],
  viridis: ["#440154", "#3b528b", "#21918c", "#5ec962", "#fde725"],
  plasma: ["#3b0f70", "#8c2981", "#de4968", "#fe9f6d", "#fcfdbf"],
  "cyan-glow": ["#0e3a53", "#0d6e8a", "#14a3b8", "#38d9c0", "#b8fff0"],
  "ink-vermilion": ["#f2ece1", "#e5b89b", "#d66848", "#a82c1c", "#261c1a"],
  "parchment-ochre": ["#f6eedb", "#e5cc93", "#c99742", "#96581e", "#522b0e"],
  "marine-phosphor": ["#0d2638", "#134e6f", "#1b8a8f", "#45c4a8", "#c2f5d8"],
  "alpine-slate": ["#e2e8ec", "#b4c3ce", "#768d9e", "#445a6b", "#1e2c38"],
  "blue-neutral-rust": ["#1f5a8a", "#6ba3c9", "#e2e5e9", "#d98254", "#a63a1e"],
  "okabe-ito": ["#0072b2", "#e69f00", "#009e73", "#cc79a7", "#d55e00", "#56b4e9", "#8c6d1f", "#9966ff", "#882255"],
} as const satisfies Record<string, readonly string[]>;

export type HonuaPaletteName = keyof typeof HONUA_PALETTES;

export const DEFAULT_CHOROPLETH_PALETTE: readonly string[] = HONUA_PALETTES.blues;
export const DEFAULT_CATEGORICAL_PALETTE: readonly string[] = HONUA_PALETTES["okabe-ito"];
export const DEFAULT_HEATMAP_PALETTE: readonly string[] = ["#21918c", "#e69f00", "#d55e00"];
export const DEFAULT_NULL_COLOR = "#cbd5e1";
export const DEFAULT_NULL_COLOR_DARK = "#475569";
export const DEFAULT_OTHER_COLOR = "#94a3b8";
export const MAX_QUALITATIVE_CATEGORIES = 9;

export interface MutedBasemapPalette {
  readonly bg: string;
  readonly land: string;
  readonly road: string;
  readonly stroke: string;
  readonly label: string;
  readonly dark: boolean;
}

/**
 * Calm, desaturated figure-ground basemap palettes:
 * - Light (`daylight`/`light`): ~68-80% relative luminance so thematic fills & halos stay legible.
 * - Dark (`dark`): ~8-16% relative luminance so bright overlays do not bloom or clash.
 */
const LIGHT_BM: MutedBasemapPalette = {
  bg: "#d7e1e7",
  land: "#e4e8e5",
  road: "#ccd4d8",
  stroke: "#b3bfc6",
  label: "#334155",
  dark: false,
};

export const MUTED_BASEMAP_PALETTES: Readonly<Record<string, MutedBasemapPalette>> = {
  light: LIGHT_BM,
  daylight: LIGHT_BM,
  dark: { bg: "#121a22", land: "#1b2530", road: "#253342", stroke: "#314254", label: "#cbd5e1", dark: true },
  terrain: { bg: "#cfdbe0", land: "#dfe4d8", road: "#c7cec0", stroke: "#a8b4a0", label: "#334155", dark: false },
  satellite: { bg: "#101b24", land: "#1b2b25", road: "#2a3e37", stroke: "#344e44", label: "#e2e8f0", dark: true },
  paper: { bg: "#dde4e7", land: "#f3efe6", road: "#ded8ca", stroke: "#c7bfb0", label: "#2b261f", dark: false },
};

export function resolveMutedBasemapPalette(basemap?: string | null): MutedBasemapPalette {
  const key = (basemap ?? "daylight").toLowerCase();
  return MUTED_BASEMAP_PALETTES[key] ?? MUTED_BASEMAP_PALETTES.daylight;
}

/** The colors of a palette that no category has yet. */
export function unusedColors(palette: readonly string[], given: readonly (string | undefined)[]): string[] {
  const taken = new Set(given.map((color) => color?.toLowerCase()));
  return palette.filter((color) => !taken.has(color.toLowerCase()));
}

export function samplePalette(palette: readonly string[], count: number): readonly string[] {
  if (count <= 0 || palette.length === 0) return palette;
  if (count === palette.length) return palette;
  if (count === 1) return [palette[Math.floor(palette.length / 2)]];
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const idx = Math.round((i * (palette.length - 1)) / (count - 1));
    out.push(palette[Math.min(idx, palette.length - 1)]);
  }
  return out;
}

export function resolvePalette(
  palette: readonly string[] | string | undefined,
  fallback: HonuaPaletteName = "blues",
): readonly string[] {
  if (typeof palette === "string") {
    const key = palette.trim().toLowerCase();
    if (Object.hasOwn(HONUA_PALETTES, key)) {
      return HONUA_PALETTES[key as HonuaPaletteName];
    }
    return HONUA_PALETTES[fallback];
  }
  if (Array.isArray(palette) && palette.length > 0) {
    return palette;
  }
  return HONUA_PALETTES[fallback];
}

/** From how many points on a cluster is drawn as a medium and as a large one. */
export const CLUSTER_STEPS = [25, 100] as const;

/** A value for the small, the medium and the large clusters. */
export const bySize = <Value>(small: Value, medium: Value, large: Value) =>
  ["step", ["get", "point_count"], small, CLUSTER_STEPS[0], medium, CLUSTER_STEPS[1], large] as const;

/** How a source groups its points for a visualization. */
export const clusterSourceOptions = (preset: VisualizationPreset | null | undefined): Record<string, unknown> =>
  preset?.kind === "cluster"
    ? { cluster: true, clusterRadius: preset.radius ?? 50, clusterMaxZoom: preset.maxZoom ?? 14 }
    : {};

const EVERY_DIGIT = 17;
/** How far from its place a break of equal steps may be, as a part of the step. */
const EQUAL_STEP_TOLERANCE = 0.05;

/** The shortest number near a class limit that parts the values where the limit does. */
function roundLimit(limit: number, sorted: readonly number[], tolerance: number): number {
  const upper = sorted.findIndex((value) => value >= limit);
  for (let digits = 3; digits < EVERY_DIGIT; digits += 1) {
    const rounded = Number(limit.toPrecision(digits));
    const partsAlike = rounded > (sorted[upper - 1] ?? Number.NEGATIVE_INFINITY) && rounded <= sorted[upper];
    if (partsAlike && Math.abs(rounded - limit) <= tolerance) return rounded;
  }
  return limit;
}

/** Break values from ascending limits. A limit at the smallest value has no class below it. */
const breaksAt = (limits: readonly number[], sorted: readonly number[], tolerance = Number.POSITIVE_INFINITY) => [
  ...new Set(limits.filter((limit) => limit > sorted[0]).map((limit) => roundLimit(limit, sorted, tolerance))),
];

/**
 * 1D Fisher-Jenks natural breaks minimizing within-class sum of squared deviations.
 */
function computeJenksBreaks(sorted: readonly number[], classes: number): number[] {
  // Deterministic subsampling if dataset is very large so DP stays O(1) ms.
  const sample =
    sorted.length <= 250
      ? sorted
      : Array.from({ length: 250 }, (_, i) => sorted[Math.floor((i * (sorted.length - 1)) / 249)]);
  const n = sample.length;
  const k = Math.max(2, Math.min(classes, n));

  const lowerClassLimits: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(k + 1).fill(0));
  const varianceCombos: number[][] = Array.from({ length: n + 1 }, () =>
    new Array<number>(k + 1).fill(Number.POSITIVE_INFINITY),
  );

  for (let i = 1; i <= k; i += 1) {
    lowerClassLimits[1][i] = 1;
    varianceCombos[1][i] = 0;
  }

  for (let l = 2; l <= n; l += 1) {
    let sum = 0;
    let sumSq = 0;
    let w = 0;
    for (let m = 1; m <= l; m += 1) {
      const idx = l - m + 1;
      const val = sample[idx - 1] - sample[0];
      w += 1;
      sum += val;
      sumSq += val * val;
      const variance = Math.max(0, sumSq - (sum * sum) / w);
      const prev = idx - 1;
      if (prev !== 0) {
        for (let j = 2; j <= k; j += 1) {
          const candidate = variance + varianceCombos[prev][j - 1];
          if (varianceCombos[l][j] >= candidate) {
            lowerClassLimits[l][j] = idx;
            varianceCombos[l][j] = candidate;
          }
        }
      }
    }
    lowerClassLimits[l][1] = 1;
    varianceCombos[l][1] = Math.max(0, sumSq - (sum * sum) / w);
  }

  const rawBreaks: number[] = [];
  let cursor = n;
  for (let c = k; c >= 2; c -= 1) {
    const startIdx = lowerClassLimits[cursor][c] - 1;
    if (startIdx > 0 && startIdx < n) {
      rawBreaks.unshift(sample[startIdx]);
    }
    cursor = Math.max(1, lowerClassLimits[cursor][c] - 1);
  }
  return breaksAt(rawBreaks, sorted);
}

/**
 * Computes class breaks from numeric values using `"quantile"`, `"equal-interval"`, or `"jenks"` natural breaks.
 * Returns where each class but the first starts, as a number that is as short as it can be without moving a value to
 * another class: at most `classes - 1` breaks, fewer when many values are equal, and none without values. The breaks of a
 * diverging palette mirror each other around zero and have three digits.
 */
export function classifyBreaks(
  values: readonly number[],
  method: ClassificationMethod = "quantile",
  classes = 5,
  palette?: readonly string[] | string | boolean,
): readonly number[] {
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length === 0) return [];
  const sorted = [...finite].sort((a, b) => a - b);
  const min = sorted[0];
  const max = sorted[sorted.length - 1];
  if (min === max) return [roundLimit(min, sorted, Number.POSITIVE_INFINITY)];

  const count = Math.max(2, Math.min(classes, sorted.length));
  const isDiv =
    palette === true ||
    (typeof palette === "string" && palette.trim().toLowerCase() === "blue-neutral-rust") ||
    (Array.isArray(palette) &&
      palette.length === HONUA_PALETTES["blue-neutral-rust"].length &&
      palette.every((c, i) => c === HONUA_PALETTES["blue-neutral-rust"][i]));
  if (isDiv && min < 0 && max > 0) {
    const m = Math.max(Math.abs(min), Math.abs(max));
    const half = Math.floor((count - 1) / 2);
    const pos: number[] = [];
    for (let i = 1; i <= half; i += 1) {
      const idx = count % 2 === 0 ? i : i - 0.5;
      pos.push(Number(((2 * m * idx) / count).toPrecision(3)));
    }
    return [...pos.map((v) => -v).reverse(), ...(count % 2 === 0 ? [0] : []), ...pos];
  }
  if (method === "equal-interval") {
    const step = (max - min) / count;
    const raw: number[] = [];
    for (let i = 1; i < count; i += 1) {
      raw.push(min + step * i);
    }
    return breaksAt(raw, sorted, step * EQUAL_STEP_TOLERANCE);
  }

  if (method === "jenks") {
    const breaks = computeJenksBreaks(sorted, count);
    if (breaks.length > 0) return breaks;
  }

  // Default: quantile
  const raw: number[] = [];
  for (let i = 1; i < count; i += 1) {
    const idx = Math.min(sorted.length - 1, Math.floor((sorted.length * i) / count));
    raw.push(sorted[idx]);
  }
  const breaks = breaksAt(raw, sorted);
  return breaks.length > 0 ? breaks : breaksAt([(min + max) / 2], sorted);
}

/**
 * Honest area-scaled proportional symbol radius (`Math.sqrt` scaling) so circle area
 * scales linearly with data value instead of visually exaggerating differences.
 */
export function computeAreaScaledRadius(
  value: number,
  minVal: number,
  maxVal: number,
  minRadius = 5,
  maxRadius = 24,
): number {
  if (!Number.isFinite(value) || maxVal <= minVal) return minRadius;
  const t = Math.max(0, Math.min(1, (value - minVal) / (maxVal - minVal)));
  const minArea = minRadius * minRadius;
  const maxArea = maxRadius * maxRadius;
  return Math.sqrt(minArea + t * (maxArea - minArea));
}

export const POLYGON_FILTER = ["==", ["geometry-type"], "Polygon"];
export const LINE_FILTER = ["in", ["geometry-type"], ["literal", ["Polygon", "LineString", "MultiLineString"]]];
export const POINT_FILTER = ["==", ["geometry-type"], "Point"];

export const zoomLinear = (a: unknown, b: unknown, c: unknown): unknown[] => [
  "interpolate",
  ["linear"],
  ["zoom"],
  3,
  a,
  10,
  b,
  16,
  c,
];

export function makeLayer(
  meta: { readonly sourceId: string; readonly suffix: string; readonly type: string; readonly filter?: unknown },
  paint: Record<string, unknown>,
  layout?: Record<string, unknown>,
): Record<string, unknown> {
  return {
    id: `${meta.sourceId}-${meta.suffix}`,
    type: meta.type,
    source: meta.sourceId,
    ...(meta.filter ? { filter: meta.filter } : {}),
    paint,
    ...(layout ? { layout } : {}),
  };
}

export function resolveThreeStops(
  palette: readonly string[] | string | undefined,
  fallback: readonly string[],
  defaultName: HonuaPaletteName = "blues",
): readonly [string, string, string] {
  const r = palette ? resolvePalette(palette, defaultName) : fallback;
  return [
    r[0] ?? fallback[0],
    r[Math.floor(r.length / 2)] ?? fallback[1] ?? fallback[0],
    r[r.length - 1] ?? fallback[2] ?? fallback[0],
  ];
}
