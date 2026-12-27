import {
  DEFAULT_HEATMAP_PALETTE,
  DEFAULT_NULL_COLOR,
  DEFAULT_OTHER_COLOR,
  LINE_FILTER,
  MAX_QUALITATIVE_CATEGORIES,
  POINT_FILTER,
  POLYGON_FILTER,
  bySize,
  classifyBreaks,
  makeLayer,
  resolvePalette,
  resolveThreeStops,
  samplePalette,
  unusedColors,
  zoomLinear,
} from "./style.js";
import type { ClassificationMethod, VisualizationPreset } from "./types.js";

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

function buildDefaultVectorLayers(sourceId: string): readonly Record<string, unknown>[] {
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

function resolveProportionalColor(
  preset: Extract<VisualizationPreset, { kind: "proportional-symbol" }>,
  clampedNorm: unknown[],
  validCond: unknown,
): unknown[] {
  let activeColor: unknown = preset.color ?? "#0072b2";
  if (preset.palette) {
    const pal = resolvePalette(preset.palette, "blues");
    activeColor =
      pal.length === 1
        ? pal[0]
        : ["interpolate", ["linear"], clampedNorm, ...pal.flatMap((c, i) => [i / (pal.length - 1), c])];
  }
  return ["case", validCond, activeColor, preset.nullColor ?? DEFAULT_NULL_COLOR];
}

function buildProportionalLayers(
  sourceId: string,
  preset: Extract<VisualizationPreset, { kind: "proportional-symbol" }>,
): readonly Record<string, unknown>[] {
  const minRadius = preset.minRadius ?? 5;
  const maxRadius = preset.maxRadius ?? 24;
  const minVal = preset.minValue ?? 0;
  const span = (preset.maxValue !== undefined && preset.maxValue > minVal ? preset.maxValue : minVal + 100) - minVal;
  const minArea = minRadius * minRadius;
  const { valueExpr, validCond } = buildValueExpression(preset.field, preset.normalizeBy);
  const clampedNorm: unknown[] = ["/", ["max", 0, ["min", span, ["-", ["coalesce", valueExpr, minVal], minVal]]], span];
  const sqrtR: unknown[] = ["sqrt", ["+", minArea, ["*", clampedNorm, maxRadius * maxRadius - minArea]]];
  const colorExpr = resolveProportionalColor(preset, clampedNorm, validCond);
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

function buildClusterLayers(
  sourceId: string,
  preset: Extract<VisualizationPreset, { kind: "cluster" }>,
): readonly Record<string, unknown>[] {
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

function buildExtrusionLayers(
  sourceId: string,
  preset: Extract<VisualizationPreset, { kind: "extrusion" }>,
): readonly Record<string, unknown>[] {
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

function buildHeatmapLayers(
  sourceId: string,
  preset: Extract<VisualizationPreset, { kind: "heatmap" }>,
): readonly Record<string, unknown>[] {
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

export function buildVisualizationPreset(
  sourceId: string,
  preset?: VisualizationPreset,
): readonly Record<string, unknown>[] {
  if (!preset) return buildDefaultVectorLayers(sourceId);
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
  if (preset.kind === "proportional-symbol") return buildProportionalLayers(sourceId, preset);
  if (preset.kind === "cluster") return buildClusterLayers(sourceId, preset);
  if (preset.kind === "extrusion") return buildExtrusionLayers(sourceId, preset);
  return buildHeatmapLayers(sourceId, preset);
}

export const buildVisualizationLayers = buildVisualizationPreset;
