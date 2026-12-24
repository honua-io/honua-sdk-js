import type { ClassificationMethod, VisualizationPreset } from "./types.js";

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

const OFM = "https://tiles.openfreemap.org/";
const GLYPHS = `${OFM}fonts/{fontstack}/{range}.pbf`;
const BASEMAP_URLS: Record<string, string> = {
  light: `${OFM}styles/positron`,
  daylight: `${OFM}styles/positron`,
  dark: `${OFM}styles/dark`,
  terrain: `${OFM}styles/liberty`,
};

function buildSatelliteBasemapStyle(): Record<string, unknown> {
  return {
    version: 8,
    name: "honua-satellite",
    glyphs: GLYPHS,
    sources: {
      "honua-satellite-imagery": {
        type: "raster",
        tiles: [
          "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2021_3857/default/GoogleMapsCompatible/{z}/{y}/{x}.jpg",
        ],
        tileSize: 256,
        maxzoom: 14,
        attribution: "Sentinel-2 cloudless by EOX",
      },
    },
    layers: [
      { id: "honua-bg", type: "background", paint: { "background-color": "#0b1926" } },
      { id: "honua-satellite-imagery", type: "raster", source: "honua-satellite-imagery" },
    ],
  };
}

function buildPaperBasemapStyle(): Record<string, unknown> {
  const L = (
    meta: readonly [id: string, type: string, sl: string],
    paint: Record<string, unknown>,
    extra?: Record<string, unknown>,
  ) => ({
    id: `paper-${meta[0]}`,
    type: meta[1],
    source: "openmaptiles",
    "source-layer": meta[2],
    ...extra,
    paint,
  });
  return {
    version: 8,
    name: "honua-paper",
    glyphs: GLYPHS,
    sources: { openmaptiles: { type: "vector", url: `${OFM}planet` } },
    layers: [
      { id: "paper-bg", type: "background", paint: { "background-color": "#f3efe6" } },
      L(["park", "fill", "park"], { "fill-color": "#eae4d6", "fill-opacity": 0.6 }),
      L(["water", "fill", "water"], { "fill-color": "#dde4e7" }),
      L(["waterway", "line", "waterway"], { "line-color": "#cfd8dc", "line-width": 0.8 }),
      L(
        ["roads-minor", "line", "transportation"],
        { "line-color": "#ded8ca", "line-width": ["interpolate", ["linear"], ["zoom"], 10, 0.4, 15, 1.2] },
        { filter: ["!in", "class", "motorway", "trunk", "primary", "rail"] },
      ),
      L(
        ["roads-major", "line", "transportation"],
        { "line-color": "#cfc7b6", "line-width": ["interpolate", ["linear"], ["zoom"], 5, 0.5, 12, 1.4, 16, 2.4] },
        { filter: ["in", "class", "motorway", "trunk", "primary"] },
      ),
      L(
        ["boundary", "line", "boundary"],
        { "line-color": "#bfb6a4", "line-width": 0.9, "line-dasharray": [3, 2] },
        { filter: ["in", "admin_level", 2, 4] },
      ),
      L(
        ["place-labels", "symbol", "place"],
        { "text-color": "#2b261f", "text-halo-color": "#f3efe6", "text-halo-width": 1.4 },
        {
          layout: {
            "text-field": ["coalesce", ["get", "name:en"], ["get", "name"]],
            "text-font": ["Noto Sans Regular"],
            "text-size": ["interpolate", ["linear"], ["zoom"], 4, 10, 12, 13],
          },
        },
      ),
    ],
  };
}

export const DEFAULT_TERRAIN_DEM_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";

export interface ResolveBasemapOptions {
  readonly terrain?: boolean | string;
  readonly exaggeration?: number;
  readonly hillshade?: boolean;
}

export function buildTerrainDemSource(url?: string): Record<string, unknown> {
  const trimmed = url?.trim();
  if (trimmed && !/\{[zxy]\}/i.test(trimmed)) return { type: "raster-dem", url: trimmed };
  return {
    type: "raster-dem",
    tiles: [trimmed || DEFAULT_TERRAIN_DEM_URL],
    tileSize: 256,
    encoding: "terrarium",
    maxzoom: 15,
  };
}

export function buildTerrainHillshadeLayer(sourceId = "honua-terrain-dem"): Record<string, unknown> {
  return {
    id: "honua-terrain-hillshade",
    type: "hillshade",
    source: sourceId,
    paint: {
      "hillshade-exaggeration": 0.35,
      "hillshade-shadow-color": "#475569",
      "hillshade-highlight-color": "#ffffff",
    },
  };
}

const SKY_BLEND = { "sky-horizon-blend": 0.5, "horizon-fog-blend": 0.4, "fog-ground-blend": 0.2 } as const;

export function buildLightSkySpec(): Record<string, unknown> {
  return { "sky-color": "#7cb4e2", "horizon-color": "#dce9f5", "fog-color": "#e8eff5", ...SKY_BLEND };
}

export function buildDarkSkySpec(): Record<string, unknown> {
  return { "sky-color": "#0f172a", "horizon-color": "#1e293b", "fog-color": "#0f172a", ...SKY_BLEND };
}

export function buildSkySpec(theme: "light" | "dark" | boolean = "light"): Record<string, unknown> {
  return theme === true || theme === "dark" ? buildDarkSkySpec() : buildLightSkySpec();
}

function buildTerrainBasemapStyle(options?: ResolveBasemapOptions): Record<string, unknown> {
  const base = buildPaperBasemapStyle();
  const demUrl = typeof options?.terrain === "string" ? options.terrain : undefined;
  const sources = {
    ...(base.sources as Record<string, unknown>),
    "honua-terrain-dem": buildTerrainDemSource(demUrl),
  };
  const layers = [...(base.layers as Record<string, unknown>[])];
  layers.splice(1, 0, buildTerrainHillshadeLayer());
  return {
    ...base,
    name: "honua-terrain",
    sources,
    layers,
    ...(options?.terrain
      ? { terrain: { source: "honua-terrain-dem", exaggeration: options.exaggeration ?? 1.2 } }
      : {}),
  };
}

export function resolveMutedBasemapPalette(basemap?: string | null): MutedBasemapPalette {
  const key = (basemap ?? "daylight").toLowerCase();
  return MUTED_BASEMAP_PALETTES[key] ?? MUTED_BASEMAP_PALETTES.daylight;
}

export function resolveBasemapStyle(
  basemap?: string,
  options?: ResolveBasemapOptions,
): string | Record<string, unknown> {
  if (!basemap || basemap === "none") {
    return { version: 8, sources: {}, layers: [] };
  }
  const key = basemap.toLowerCase();
  if (key === "satellite") {
    return buildSatelliteBasemapStyle();
  }
  if (key === "paper") {
    return buildPaperBasemapStyle();
  }
  if (key === "terrain" && (options?.hillshade || options?.terrain)) {
    return buildTerrainBasemapStyle(options);
  }
  if (Object.hasOwn(BASEMAP_URLS, key)) {
    return BASEMAP_URLS[key];
  }
  return basemap;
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

export function isVisualizationPreset(value: unknown): value is VisualizationPreset {
  if (typeof value !== "object" || value === null || !("kind" in value)) return false;
  const kind = (value as VisualizationPreset).kind;
  return (
    kind === "choropleth" ||
    kind === "categorical" ||
    kind === "proportional-symbol" ||
    kind === "cluster" ||
    kind === "heatmap" ||
    kind === "extrusion"
  );
}

function buildValueExpression(
  field: string,
  normalizeBy?: string,
): {
  readonly valueExpr: unknown[];
  readonly validCond: unknown[];
} {
  const hasField: unknown[] = ["all", ["has", field], ["!=", ["get", field], null], ["!=", ["get", field], ""]];
  if (normalizeBy) {
    return {
      valueExpr: ["/", ["to-number", ["get", field]], ["to-number", ["get", normalizeBy]]],
      validCond: [
        "all",
        ...hasField.slice(1),
        ["has", normalizeBy],
        ["!=", ["get", normalizeBy], null],
        [">", ["to-number", ["get", normalizeBy]], 0],
      ],
    };
  }
  return {
    valueExpr: ["to-number", ["get", field]],
    validCond: hasField,
  };
}

function buildStepColorExpr(
  field: string,
  opts: {
    readonly palette?: readonly string[] | string;
    readonly breaks?: readonly number[];
    readonly values?: readonly number[];
    readonly classification?: ClassificationMethod;
    readonly classes?: number;
    readonly normalizeBy?: string;
    readonly nullColor?: string;
  },
): unknown[] {
  const palette = resolvePalette(opts.palette, "blues");
  const breaks =
    opts.breaks && opts.breaks.length > 0
      ? opts.breaks
      : classifyBreaks(opts.values ?? [], opts.classification, opts.classes ?? palette.length, opts.palette);
  const sampled = samplePalette(palette, breaks.length + 1);
  const { valueExpr, validCond } = buildValueExpression(field, opts.normalizeBy);
  const stepExpr: unknown[] = ["step", valueExpr, sampled[0]];
  for (let i = 0; i < breaks.length; i += 1) {
    stepExpr.push(breaks[i], sampled[Math.min(i + 1, sampled.length - 1)]);
  }
  return ["case", validCond, breaks.length ? stepExpr : sampled[0], opts.nullColor ?? DEFAULT_NULL_COLOR];
}

function buildCategoryColorExpr(
  field: string,
  opts: {
    readonly categories?: Readonly<Record<string, string>>;
    readonly palette?: readonly string[] | string;
    readonly maxCategories?: number;
    readonly nullColor?: string;
    readonly fallbackColor?: string;
  },
): unknown[] {
  const palette = resolvePalette(opts.palette, "okabe-ito");
  const maxCats = Math.max(1, opts.maxCategories ?? MAX_QUALITATIVE_CATEGORIES);
  const fallback = opts.fallbackColor ?? DEFAULT_OTHER_COLOR;
  const listed = Object.entries(opts.categories ?? {}).slice(0, maxCats);
  const unused = unusedColors(
    palette,
    listed.map(([, color]) => color),
  );
  const capped = listed.map(([k, v]) => [k, v || (unused.shift() ?? fallback)]);
  const matchExpr: unknown =
    capped.length > 0 ? ["match", ["to-string", ["get", field]], ...capped.flat(), fallback] : fallback;
  return [
    "case",
    ["any", ["!", ["has", field]], ["==", ["get", field], null], ["==", ["get", field], ""]],
    opts.nullColor ?? DEFAULT_NULL_COLOR,
    matchExpr,
  ];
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

function buildThemedVectorLayers(
  sourceId: string,
  prefix: "choropleth" | "categorical",
  opts: { readonly colorExpr: unknown; readonly opacity?: number },
): readonly Record<string, unknown>[] {
  return [
    makeLayer(
      { sourceId, suffix: `${prefix}-fill`, type: "fill", filter: POLYGON_FILTER },
      { "fill-color": opts.colorExpr, "fill-opacity": opts.opacity ?? 0.76 },
    ),
    makeLayer(
      { sourceId, suffix: `${prefix}-outline`, type: "line", filter: LINE_FILTER },
      {
        "line-color": ["case", POLYGON_FILTER, "#0f172a", opts.colorExpr],
        "line-opacity": ["case", POLYGON_FILTER, 0.34, opts.opacity ?? 0.9],
        "line-width": zoomLinear(0.5, 1.1, 2.0),
      },
    ),
    makeLayer(
      { sourceId, suffix: `${prefix}-circle`, type: "circle", filter: POINT_FILTER },
      {
        "circle-color": opts.colorExpr,
        "circle-radius": zoomLinear(3.5, 6.5, 10),
        "circle-opacity": opts.opacity ?? 0.9,
        "circle-stroke-color": "#ffffff",
        "circle-stroke-width": zoomLinear(0.8, 1.5, 2.2),
      },
    ),
  ];
}

export function buildVisualizationPreset(
  sourceId: string,
  preset?: VisualizationPreset,
): readonly Record<string, unknown>[] {
  if (!preset) {
    return [
      makeLayer(
        { sourceId, suffix: "fill", type: "fill", filter: POLYGON_FILTER },
        { "fill-color": "#0072b2", "fill-opacity": 0.34 },
      ),
      makeLayer(
        { sourceId, suffix: "line", type: "line", filter: LINE_FILTER },
        {
          "line-color": "#005a8d",
          "line-width": ["interpolate", ["linear"], ["zoom"], 6, 0.9, 11, 1.4, 15, 2.2],
        },
      ),
      makeLayer(
        { sourceId, suffix: "circle", type: "circle", filter: POINT_FILTER },
        {
          "circle-radius": 6,
          "circle-color": "#0072b2",
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 1.6,
        },
      ),
    ];
  }

  if (preset.kind === "choropleth") {
    return buildThemedVectorLayers(sourceId, "choropleth", {
      colorExpr: buildStepColorExpr(preset.field, preset),
      opacity: preset.opacity,
    });
  }

  if (preset.kind === "categorical") {
    return buildThemedVectorLayers(sourceId, "categorical", {
      colorExpr: buildCategoryColorExpr(preset.field, {
        ...preset,
        fallbackColor: preset.fallbackColor ?? preset.otherColor ?? DEFAULT_OTHER_COLOR,
      }),
      opacity: preset.opacity,
    });
  }

  if (preset.kind === "proportional-symbol") {
    const minRadius = preset.minRadius ?? 5;
    const maxRadius = preset.maxRadius ?? 24;
    const minVal = preset.minValue ?? 0;
    const span = (preset.maxValue !== undefined && preset.maxValue > minVal ? preset.maxValue : minVal + 100) - minVal;
    const minArea = minRadius * minRadius;
    const { valueExpr, validCond } = buildValueExpression(preset.field, preset.normalizeBy);
    const clampedNorm: unknown[] = [
      "/",
      ["max", 0, ["min", span, ["-", ["coalesce", valueExpr, minVal], minVal]]],
      span,
    ];
    const sqrtR: unknown[] = ["sqrt", ["+", minArea, ["*", clampedNorm, maxRadius * maxRadius - minArea]]];
    let activeColor: unknown = preset.color ?? "#0072b2";
    if (preset.palette) {
      const pal = resolvePalette(preset.palette, "blues");
      activeColor =
        pal.length === 1
          ? pal[0]
          : ["interpolate", ["linear"], clampedNorm, ...pal.flatMap((c, i) => [i / (pal.length - 1), c])];
    }
    const colorExpr: unknown[] = ["case", validCond, activeColor, preset.nullColor ?? DEFAULT_NULL_COLOR];
    return [
      makeLayer(
        { sourceId, suffix: "prop-fill", type: "fill", filter: POLYGON_FILTER },
        { "fill-color": colorExpr, "fill-opacity": (preset.opacity ?? 0.72) * 0.35 },
      ),
      makeLayer(
        { sourceId, suffix: "prop-outline", type: "line", filter: LINE_FILTER },
        { "line-color": colorExpr, "line-width": zoomLinear(0.6, 1.3, 2.2), "line-opacity": 0.7 },
      ),
      makeLayer(
        { sourceId, suffix: "prop-circle", type: "circle", filter: POINT_FILTER },
        {
          "circle-radius": zoomLinear(["*", sqrtR, 0.65], sqrtR, ["*", sqrtR, 1.25]),
          "circle-color": colorExpr,
          "circle-opacity": preset.opacity ?? 0.8,
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": zoomLinear(0.8, 1.6, 2.4),
        },
      ),
    ];
  }

  if (preset.kind === "cluster") {
    const fb = [preset.color ?? "#0072b2", "#125c96", "#083661"];
    const [c0, c1, c2] = resolveThreeStops(preset.palette, fb);
    return [
      makeLayer(
        { sourceId, suffix: "clusters", type: "circle", filter: ["has", "point_count"] },
        {
          "circle-color": bySize(c0, c1, c2),
          "circle-radius": bySize(16, 22, 28),
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 2,
        },
      ),
      makeLayer(
        { sourceId, suffix: "cluster-count", type: "symbol", filter: ["has", "point_count"] },
        { "text-color": "#ffffff" },
        { "text-field": ["get", "point_count_abbreviated"], "text-size": 12 },
      ),
      makeLayer(
        { sourceId, suffix: "unclustered", type: "circle", filter: ["!", ["has", "point_count"]] },
        {
          "circle-color": preset.color ?? c0,
          "circle-radius": 6,
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 1.6,
        },
      ),
    ];
  }

  if (preset.kind === "extrusion") {
    const colorField = preset.colorField ?? (preset.palette ? preset.heightField : undefined);
    const colorExpr: unknown = colorField
      ? preset.categories && Object.keys(preset.categories).length > 0
        ? buildCategoryColorExpr(colorField, preset)
        : buildStepColorExpr(colorField, preset)
      : (preset.color ?? resolvePalette(preset.palette, "blues")[2] ?? "#3587be");
    return [
      makeLayer(
        { sourceId, suffix: "extrusion", type: "fill-extrusion", filter: POLYGON_FILTER },
        {
          "fill-extrusion-color": colorExpr,
          "fill-extrusion-height": [
            "*",
            ["coalesce", ["to-number", ["get", preset.heightField]], 0],
            preset.heightScale ?? 1,
          ],
          "fill-extrusion-base": preset.baseField ? ["coalesce", ["to-number", ["get", preset.baseField]], 0] : 0,
          "fill-extrusion-opacity": preset.opacity ?? 0.85,
        },
      ),
    ];
  }

  const weightField = preset.weightField ?? preset.field;
  const [h0, h1, h2] = resolveThreeStops(preset.palette, DEFAULT_HEATMAP_PALETTE, "viridis");
  return [
    makeLayer(
      { sourceId, suffix: "heatmap", type: "heatmap" },
      {
        "heatmap-radius": preset.radius ?? 24,
        "heatmap-intensity": preset.intensity ?? 1,
        ...(weightField ? { "heatmap-weight": ["coalesce", ["to-number", ["get", weightField]], 1] } : {}),
        "heatmap-color": [
          "interpolate",
          ["linear"],
          ["heatmap-density"],
          0,
          "rgba(33,145,140,0)",
          0.3,
          h0,
          0.6,
          h1,
          1,
          h2,
        ],
      },
    ),
  ];
}

export const buildVisualizationLayers = buildVisualizationPreset;
