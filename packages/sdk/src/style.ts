import type { ClassificationMethod, VisualizationPreset } from "./types.js";

/**
 * Perceptually uniform, colorblind-safe default cartographic palettes:
 * - Sequential: `blues`, `yl-or-rd`, `teal-gold`, `viridis`, `plasma`, `cyan-glow`,
 *   `ink-vermilion`, `parchment-ochre`, `marine-phosphor`, `alpine-slate`
 * - Diverging: `blue-neutral-rust` (colorblind-safe blue -> neutral -> rust)
 * - Qualitative: `okabe-ito` (<= 9 distinct classes by default so 3x3 bivariate matrices fit cleanly)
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
  "okabe-ito": ["#0072b2", "#e69f00", "#009e73", "#cc79a7", "#d55e00", "#56b4e9", "#8c6d1f"],
} as const satisfies Record<string, readonly string[]>;

export type HonuaPaletteName = keyof typeof HONUA_PALETTES;

export const DEFAULT_CHOROPLETH_PALETTE: readonly string[] = HONUA_PALETTES.blues;
export const DEFAULT_CATEGORICAL_PALETTE: readonly string[] = HONUA_PALETTES["okabe-ito"];
export const DEFAULT_HEATMAP_PALETTE: readonly string[] = ["#21918c", "#e69f00", "#d55e00"];
export const DEFAULT_NULL_COLOR = "#cbd5e1";
export const DEFAULT_NULL_COLOR_DARK = "#475569";
export const DEFAULT_OTHER_COLOR = "#94a3b8";
export const MAX_QUALITATIVE_CATEGORIES = 9;

const DEFAULT_CHOROPLETH_BREAKS = [25, 50, 75, 100];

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
export const MUTED_BASEMAP_PALETTES: Readonly<Record<string, MutedBasemapPalette>> = {
  light: { bg: "#d7e1e7", land: "#e4e8e5", road: "#ccd4d8", stroke: "#b3bfc6", label: "#334155", dark: false },
  daylight: { bg: "#d7e1e7", land: "#e4e8e5", road: "#ccd4d8", stroke: "#b3bfc6", label: "#334155", dark: false },
  dark: { bg: "#121a22", land: "#1b2530", road: "#253342", stroke: "#314254", label: "#cbd5e1", dark: true },
  terrain: { bg: "#cfdbe0", land: "#dfe4d8", road: "#c7cec0", stroke: "#a8b4a0", label: "#334155", dark: false },
  satellite: { bg: "#101b24", land: "#1b2b25", road: "#2a3e37", stroke: "#344e44", label: "#e2e8f0", dark: true },
  paper: { bg: "#dde4e7", land: "#f3efe6", road: "#ded8ca", stroke: "#c7bfb0", label: "#2b261f", dark: false },
};

const BASEMAP_URLS: Record<string, string> = {
  light: "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json",
  daylight: "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json",
  dark: "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json",
  terrain: "https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json",
};

function buildSatelliteBasemapStyle(): Record<string, unknown> {
  return {
    version: 8,
    name: "honua-satellite",
    glyphs: "https://tiles.basemaps.cartocdn.com/fonts/{fontstack}/{range}.pbf",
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
  return {
    version: 8,
    name: "honua-paper",
    glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
    sources: {
      openmaptiles: { type: "vector", url: "https://tiles.openfreemap.org/planet" },
    },
    layers: [
      { id: "paper-bg", type: "background", paint: { "background-color": "#f3efe6" } },
      {
        id: "paper-park",
        type: "fill",
        source: "openmaptiles",
        "source-layer": "park",
        paint: { "fill-color": "#eae4d6", "fill-opacity": 0.6 },
      },
      {
        id: "paper-water",
        type: "fill",
        source: "openmaptiles",
        "source-layer": "water",
        paint: { "fill-color": "#dde4e7" },
      },
      {
        id: "paper-waterway",
        type: "line",
        source: "openmaptiles",
        "source-layer": "waterway",
        paint: { "line-color": "#cfd8dc", "line-width": 0.8 },
      },
      {
        id: "paper-roads-minor",
        type: "line",
        source: "openmaptiles",
        "source-layer": "transportation",
        filter: ["!in", "class", "motorway", "trunk", "primary", "rail"],
        paint: { "line-color": "#ded8ca", "line-width": ["interpolate", ["linear"], ["zoom"], 10, 0.4, 15, 1.2] },
      },
      {
        id: "paper-roads-major",
        type: "line",
        source: "openmaptiles",
        "source-layer": "transportation",
        filter: ["in", "class", "motorway", "trunk", "primary"],
        paint: {
          "line-color": "#cfc7b6",
          "line-width": ["interpolate", ["linear"], ["zoom"], 5, 0.5, 12, 1.4, 16, 2.4],
        },
      },
      {
        id: "paper-boundary",
        type: "line",
        source: "openmaptiles",
        "source-layer": "boundary",
        filter: ["in", "admin_level", 2, 4],
        paint: { "line-color": "#bfb6a4", "line-width": 0.9, "line-dasharray": [3, 2] },
      },
      {
        id: "paper-place-labels",
        type: "symbol",
        source: "openmaptiles",
        "source-layer": "place",
        layout: {
          "text-field": ["coalesce", ["get", "name:en"], ["get", "name"]],
          "text-font": ["Noto Sans Regular"],
          "text-size": ["interpolate", ["linear"], ["zoom"], 4, 10, 12, 13],
        },
        paint: { "text-color": "#2b261f", "text-halo-color": "#f3efe6", "text-halo-width": 1.4 },
      },
    ],
  };
}

export function resolveMutedBasemapPalette(basemap?: string | null): MutedBasemapPalette {
  const key = (basemap ?? "daylight").toLowerCase();
  return MUTED_BASEMAP_PALETTES[key] ?? MUTED_BASEMAP_PALETTES.daylight;
}

export function resolveBasemapStyle(basemap?: string): string | Record<string, unknown> {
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
  if (Object.hasOwn(BASEMAP_URLS, key)) {
    return BASEMAP_URLS[key];
  }
  return basemap;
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

function niceRound(value: number): number {
  if (!Number.isFinite(value) || value === 0) return 0;
  const abs = Math.abs(value);
  if (abs >= 100) {
    const exp = 10 ** Math.max(0, Math.floor(Math.log10(abs)) - 2);
    return Math.round(value / exp) * exp;
  }
  return Number(value.toPrecision(3));
}

function dedupeSortedBreaks(raw: readonly number[]): number[] {
  const out: number[] = [];
  for (const v of raw) {
    if (!Number.isFinite(v)) continue;
    const rounded = niceRound(v);
    if (out.length === 0 || rounded > out[out.length - 1]) {
      out.push(rounded);
    }
  }
  return out;
}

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
      const val = sample[idx - 1];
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
  return dedupeSortedBreaks(rawBreaks);
}

/**
 * Computes clean, rounded class breaks from numeric values using `"quantile"`, `"equal-interval"`,
 * or `"jenks"` natural breaks. Returns `classes - 1` upper/threshold break values.
 */
export function classifyBreaks(
  values: readonly number[],
  method: ClassificationMethod = "quantile",
  classes = 5,
  palette?: readonly string[] | string | boolean,
): readonly number[] {
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length === 0) return DEFAULT_CHOROPLETH_BREAKS;
  const sorted = [...finite].sort((a, b) => a - b);
  const min = sorted[0];
  const max = sorted[sorted.length - 1];
  if (min === max) return [niceRound(min)];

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
      pos.push(niceRound((2 * m * idx) / count));
    }
    const sym = dedupeSortedBreaks([...pos.map((v) => -v).reverse(), ...(count % 2 === 0 ? [0] : []), ...pos]);
    return sym.length > 0 ? sym : [0];
  }
  if (method === "equal-interval") {
    const step = (max - min) / count;
    const raw: number[] = [];
    for (let i = 1; i < count; i += 1) {
      raw.push(min + step * i);
    }
    const breaks = dedupeSortedBreaks(raw);
    return breaks.length > 0 ? breaks : [niceRound((min + max) / 2)];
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
  const breaks = dedupeSortedBreaks(raw);
  return breaks.length > 0 ? breaks : [niceRound((min + max) / 2)];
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

/**
 * Builds MapLibre GL style layers for any Honua cartographic preset:
 * `choropleth`, `categorical`, `proportional-symbol`, `heatmap`, or `cluster`.
 */
export function buildVisualizationPreset(
  sourceId: string,
  preset?: VisualizationPreset,
): readonly Record<string, unknown>[] {
  if (!preset) {
    return [
      {
        id: `${sourceId}-fill`,
        type: "fill",
        source: sourceId,
        filter: ["==", ["geometry-type"], "Polygon"],
        paint: { "fill-color": "#0072b2", "fill-opacity": 0.34 },
      },
      {
        id: `${sourceId}-line`,
        type: "line",
        source: sourceId,
        filter: ["in", ["geometry-type"], ["literal", ["Polygon", "LineString"]]],
        paint: {
          "line-color": "#005a8d",
          "line-width": ["interpolate", ["linear"], ["zoom"], 6, 0.9, 11, 1.4, 15, 2.2],
        },
      },
      {
        id: `${sourceId}-circle`,
        type: "circle",
        source: sourceId,
        filter: ["==", ["geometry-type"], "Point"],
        paint: {
          "circle-radius": 6,
          "circle-color": "#0072b2",
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 1.6,
        },
      },
    ];
  }

  if (preset.kind === "choropleth") {
    const palette = resolvePalette(preset.palette, "blues");
    const nullColor = preset.nullColor ?? DEFAULT_NULL_COLOR;
    const breaks =
      preset.breaks && preset.breaks.length > 0
        ? preset.breaks
        : preset.values && preset.values.length > 0 && preset.classification !== "manual"
          ? classifyBreaks(
              preset.values,
              preset.classification ?? "quantile",
              preset.classes ?? palette.length,
              preset.palette,
            )
          : DEFAULT_CHOROPLETH_BREAKS;

    const sampledPalette = samplePalette(palette, breaks.length + 1);
    const { valueExpr, validCond } = buildValueExpression(preset.field, preset.normalizeBy);
    const stepExpr: unknown[] = ["step", valueExpr, sampledPalette[0]];
    for (let i = 0; i < breaks.length; i += 1) {
      stepExpr.push(breaks[i], sampledPalette[Math.min(i + 1, sampledPalette.length - 1)]);
    }
    const colorExpr: unknown[] = ["case", validCond, stepExpr, nullColor];

    const zScale = (a: unknown, b: unknown, c: unknown): unknown[] => [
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
    return [
      {
        id: `${sourceId}-choropleth-fill`,
        type: "fill",
        source: sourceId,
        filter: ["==", ["geometry-type"], "Polygon"],
        paint: { "fill-color": colorExpr, "fill-opacity": preset.opacity ?? 0.76 },
      },
      {
        id: `${sourceId}-choropleth-outline`,
        type: "line",
        source: sourceId,
        filter: ["in", ["geometry-type"], ["literal", ["Polygon", "LineString"]]],
        paint: {
          "line-color": "#0f172a",
          "line-opacity": 0.34,
          "line-width": zScale(0.5, 1.1, 2.0),
        },
      },
      {
        id: `${sourceId}-choropleth-circle`,
        type: "circle",
        source: sourceId,
        filter: ["==", ["geometry-type"], "Point"],
        paint: {
          "circle-color": colorExpr,
          "circle-radius": zScale(3.5, 6.5, 10),
          "circle-opacity": preset.opacity ?? 0.9,
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": zScale(0.8, 1.5, 2.2),
        },
      },
    ];
  }

  if (preset.kind === "categorical") {
    const palette = resolvePalette(preset.palette, "okabe-ito");
    const maxCats = Math.max(1, preset.maxCategories ?? MAX_QUALITATIVE_CATEGORIES);
    const otherColor = preset.otherColor ?? DEFAULT_OTHER_COLOR;
    const nullColor = preset.nullColor ?? DEFAULT_NULL_COLOR;
    const fallback = preset.fallbackColor ?? otherColor;
    const rawEntries = preset.categories ? Object.entries(preset.categories) : [];
    const cappedEntries = rawEntries.slice(0, maxCats).map(([k, v], idx) => [k, v || palette[idx % palette.length]]);
    const matchExpr: unknown =
      cappedEntries.length > 0
        ? ["match", ["to-string", ["get", preset.field]], ...cappedEntries.flat(), fallback]
        : fallback;

    const colorExpr: unknown = [
      "case",
      ["any", ["!", ["has", preset.field]], ["==", ["get", preset.field], null], ["==", ["get", preset.field], ""]],
      nullColor,
      matchExpr,
    ];

    const zScale = (a: unknown, b: unknown, c: unknown): unknown[] => [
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
    return [
      {
        id: `${sourceId}-categorical-fill`,
        type: "fill",
        source: sourceId,
        filter: ["==", ["geometry-type"], "Polygon"],
        paint: { "fill-color": colorExpr, "fill-opacity": preset.opacity ?? 0.76 },
      },
      {
        id: `${sourceId}-categorical-outline`,
        type: "line",
        source: sourceId,
        filter: ["in", ["geometry-type"], ["literal", ["Polygon", "LineString"]]],
        paint: {
          "line-color": "#0f172a",
          "line-opacity": 0.34,
          "line-width": zScale(0.5, 1.1, 2.0),
        },
      },
      {
        id: `${sourceId}-categorical-circle`,
        type: "circle",
        source: sourceId,
        filter: ["==", ["geometry-type"], "Point"],
        paint: {
          "circle-color": colorExpr,
          "circle-radius": zScale(3.5, 6.5, 10),
          "circle-opacity": preset.opacity ?? 0.9,
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": zScale(0.8, 1.5, 2.2),
        },
      },
    ];
  }

  if (preset.kind === "proportional-symbol") {
    const minRadius = preset.minRadius ?? 5;
    const maxRadius = preset.maxRadius ?? 24;
    const minVal = preset.minValue ?? 0;
    const maxVal = preset.maxValue !== undefined && preset.maxValue > minVal ? preset.maxValue : minVal + 100;
    const span = maxVal - minVal;
    const minArea = minRadius * minRadius;
    const areaSpan = maxRadius * maxRadius - minArea;
    const color = preset.color ?? "#0072b2";
    const nullColor = preset.nullColor ?? DEFAULT_NULL_COLOR;
    const { valueExpr, validCond } = buildValueExpression(preset.field, preset.normalizeBy);

    // Honest area-scaled radius via sqrt: r = sqrt(rMin^2 + t * (rMax^2 - rMin^2))
    const clampedNorm: unknown[] = [
      "/",
      ["max", 0, ["min", span, ["-", ["coalesce", valueExpr, minVal], minVal]]],
      span,
    ];
    const sqrtRadiusExpr: unknown[] = ["sqrt", ["+", minArea, ["*", clampedNorm, areaSpan]]];
    const zScale = (a: unknown, b: unknown, c: unknown): unknown[] => [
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
    const radiusExpr: unknown[] = zScale(["*", sqrtRadiusExpr, 0.65], sqrtRadiusExpr, ["*", sqrtRadiusExpr, 1.25]);
    let activeColor: unknown = color;
    if (preset.palette) {
      const pal = resolvePalette(preset.palette, "blues");
      if (pal.length === 1) {
        activeColor = pal[0];
      } else if (pal.length > 1) {
        const stops: unknown[] = [];
        for (let i = 0; i < pal.length; i += 1) {
          stops.push(i / (pal.length - 1), pal[i]);
        }
        activeColor = ["interpolate", ["linear"], clampedNorm, ...stops];
      }
    }
    const circleColorExpr: unknown[] = ["case", validCond, activeColor, nullColor];

    return [
      {
        id: `${sourceId}-prop-fill`,
        type: "fill",
        source: sourceId,
        filter: ["==", ["geometry-type"], "Polygon"],
        paint: { "fill-color": circleColorExpr, "fill-opacity": (preset.opacity ?? 0.72) * 0.35 },
      },
      {
        id: `${sourceId}-prop-outline`,
        type: "line",
        source: sourceId,
        filter: ["in", ["geometry-type"], ["literal", ["Polygon", "LineString"]]],
        paint: {
          "line-color": circleColorExpr,
          "line-width": zScale(0.6, 1.3, 2.2),
          "line-opacity": 0.7,
        },
      },
      {
        id: `${sourceId}-prop-circle`,
        type: "circle",
        source: sourceId,
        filter: ["==", ["geometry-type"], "Point"],
        paint: {
          "circle-radius": radiusExpr,
          "circle-color": circleColorExpr,
          "circle-opacity": preset.opacity ?? 0.8,
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": zScale(0.8, 1.6, 2.4),
        },
      },
    ];
  }

  if (preset.kind === "cluster") {
    const resolved = preset.palette
      ? resolvePalette(preset.palette, "blues")
      : [preset.color ?? "#0072b2", "#125c96", "#083661"];
    const c0 = resolved[0] ?? "#0072b2";
    const c1 = resolved[Math.floor(resolved.length / 2)] ?? "#125c96";
    const c2 = resolved[resolved.length - 1] ?? "#083661";
    const color = preset.color ?? c0;
    return [
      {
        id: `${sourceId}-clusters`,
        type: "circle",
        source: sourceId,
        filter: ["has", "point_count"],
        paint: {
          "circle-color": ["step", ["get", "point_count"], c0, 25, c1, 100, c2],
          "circle-radius": ["step", ["get", "point_count"], 16, 25, 22, 100, 28],
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 2,
        },
      },
      {
        id: `${sourceId}-cluster-count`,
        type: "symbol",
        source: sourceId,
        filter: ["has", "point_count"],
        layout: { "text-field": ["get", "point_count_abbreviated"], "text-size": 12 },
        paint: { "text-color": "#ffffff" },
      },
      {
        id: `${sourceId}-unclustered`,
        type: "circle",
        source: sourceId,
        filter: ["!", ["has", "point_count"]],
        paint: {
          "circle-color": color,
          "circle-radius": 6,
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 1.6,
        },
      },
    ];
  }

  if (preset.kind === "extrusion") {
    const scale = preset.heightScale ?? 1;
    const heightExpr: unknown[] = ["*", ["coalesce", ["to-number", ["get", preset.heightField]], 0], scale];
    const baseExpr: unknown = preset.baseField ? ["coalesce", ["to-number", ["get", preset.baseField]], 0] : 0;
    const colorField = preset.colorField ?? (preset.palette ? preset.heightField : undefined);
    let colorExpr: unknown = preset.color ?? resolvePalette(preset.palette, "blues")[2] ?? "#3587be";
    if (colorField) {
      const nullColor = preset.nullColor ?? DEFAULT_NULL_COLOR;
      if (preset.categories && Object.keys(preset.categories).length > 0) {
        const palette = resolvePalette(preset.palette, "okabe-ito");
        const capped = Object.entries(preset.categories)
          .slice(0, MAX_QUALITATIVE_CATEGORIES)
          .map(([k, v], idx) => [k, v || palette[idx % palette.length]]);
        colorExpr = [
          "case",
          ["any", ["!", ["has", colorField]], ["==", ["get", colorField], null], ["==", ["get", colorField], ""]],
          nullColor,
          ["match", ["to-string", ["get", colorField]], ...capped.flat(), DEFAULT_OTHER_COLOR],
        ];
      } else {
        const palette = resolvePalette(preset.palette, "blues");
        const breaks =
          preset.breaks && preset.breaks.length > 0
            ? preset.breaks
            : preset.values && preset.values.length > 0 && preset.classification !== "manual"
              ? classifyBreaks(
                  preset.values,
                  preset.classification ?? "quantile",
                  preset.classes ?? palette.length,
                  preset.palette,
                )
              : DEFAULT_CHOROPLETH_BREAKS;
        const sampled = samplePalette(palette, breaks.length + 1);
        const { valueExpr, validCond } = buildValueExpression(colorField);
        const stepExpr: unknown[] = ["step", valueExpr, sampled[0]];
        for (let i = 0; i < breaks.length; i += 1) {
          stepExpr.push(breaks[i], sampled[Math.min(i + 1, sampled.length - 1)]);
        }
        colorExpr = ["case", validCond, stepExpr, nullColor];
      }
    }
    return [
      {
        id: `${sourceId}-extrusion`,
        type: "fill-extrusion",
        source: sourceId,
        filter: ["==", ["geometry-type"], "Polygon"],
        paint: {
          "fill-extrusion-color": colorExpr,
          "fill-extrusion-height": heightExpr,
          "fill-extrusion-base": baseExpr,
          "fill-extrusion-opacity": preset.opacity ?? 0.85,
        },
      },
    ];
  }

  const weightField = preset.weightField ?? preset.field;
  const resolvedHeat = preset.palette ? resolvePalette(preset.palette, "viridis") : DEFAULT_HEATMAP_PALETTE;
  const h0 = resolvedHeat[0] ?? DEFAULT_HEATMAP_PALETTE[0];
  const h1 = resolvedHeat[Math.floor(resolvedHeat.length / 2)] ?? DEFAULT_HEATMAP_PALETTE[1];
  const h2 = resolvedHeat[resolvedHeat.length - 1] ?? DEFAULT_HEATMAP_PALETTE[2];
  return [
    {
      id: `${sourceId}-heatmap`,
      type: "heatmap",
      source: sourceId,
      paint: {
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
    },
  ];
}

export const buildVisualizationLayers = buildVisualizationPreset;
