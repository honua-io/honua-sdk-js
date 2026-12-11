import type { VisualizationPreset } from "./types.js";

const DEFAULT_CHOROPLETH_PALETTE = ["#e0f2fe", "#7dd3fc", "#38bdf8", "#0284c7", "#075985"];
const DEFAULT_CATEGORICAL_PALETTE = [
  "#0b7285",
  "#2b8a6e",
  "#d97706",
  "#5c6ac4",
  "#c2416b",
  "#49768e",
  "#7c6a46",
  "#0f9d8a",
];
const DEFAULT_CHOROPLETH_BREAKS = [25, 50, 75, 100];

const BASEMAP_URLS: Record<string, string> = {
  light: "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json",
  daylight: "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json",
  dark: "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json",
  terrain: "https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json",
  satellite: "https://demotiles.maplibre.org/style.json",
};

export function resolveBasemapStyle(basemap?: string): string | Record<string, unknown> {
  if (!basemap || basemap === "none") {
    return { version: 8, sources: {}, layers: [] };
  }
  if (Object.hasOwn(BASEMAP_URLS, basemap)) {
    return BASEMAP_URLS[basemap];
  }
  return basemap;
}

export function isVisualizationPreset(value: unknown): value is VisualizationPreset {
  if (typeof value !== "object" || value === null || !("kind" in value)) return false;
  const kind = (value as VisualizationPreset).kind;
  return (
    kind === "choropleth" ||
    kind === "categorical" ||
    kind === "proportional-symbol" ||
    kind === "cluster" ||
    kind === "heatmap"
  );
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
        paint: { "fill-color": "#0ea5e9", "fill-opacity": 0.35 },
      },
      {
        id: `${sourceId}-line`,
        type: "line",
        source: sourceId,
        filter: ["in", ["geometry-type"], ["literal", ["Polygon", "LineString"]]],
        paint: { "line-color": "#0284c7", "line-width": 1.5 },
      },
      {
        id: `${sourceId}-circle`,
        type: "circle",
        source: sourceId,
        filter: ["==", ["geometry-type"], "Point"],
        paint: {
          "circle-radius": 6,
          "circle-color": "#0ea5e9",
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 1.5,
        },
      },
    ];
  }

  if (preset.kind === "choropleth") {
    const palette = preset.palette && preset.palette.length > 0 ? preset.palette : DEFAULT_CHOROPLETH_PALETTE;
    const breaks = preset.breaks && preset.breaks.length > 0 ? preset.breaks : DEFAULT_CHOROPLETH_BREAKS;
    const stepExpr: unknown[] = ["step", ["coalesce", ["to-number", ["get", preset.field]], 0], palette[0]];
    for (let i = 0; i < breaks.length; i += 1) {
      stepExpr.push(breaks[i], palette[Math.min(i + 1, palette.length - 1)]);
    }
    return [
      {
        id: `${sourceId}-choropleth-fill`,
        type: "fill",
        source: sourceId,
        filter: ["==", ["geometry-type"], "Polygon"],
        paint: { "fill-color": stepExpr, "fill-opacity": preset.opacity ?? 0.72 },
      },
      {
        id: `${sourceId}-choropleth-outline`,
        type: "line",
        source: sourceId,
        filter: ["in", ["geometry-type"], ["literal", ["Polygon", "LineString"]]],
        paint: { "line-color": "#0f172a", "line-opacity": 0.35, "line-width": 1 },
      },
      {
        id: `${sourceId}-choropleth-circle`,
        type: "circle",
        source: sourceId,
        filter: ["==", ["geometry-type"], "Point"],
        paint: {
          "circle-color": stepExpr,
          "circle-radius": 6.5,
          "circle-opacity": preset.opacity ?? 0.88,
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 1.5,
        },
      },
    ];
  }

  if (preset.kind === "categorical") {
    const palette = preset.palette && preset.palette.length > 0 ? preset.palette : DEFAULT_CATEGORICAL_PALETTE;
    const fallback = preset.fallbackColor ?? palette[0];
    const entries = preset.categories ? Object.entries(preset.categories) : [];
    const colorExpr: unknown =
      entries.length > 0
        ? ["match", ["to-string", ["coalesce", ["get", preset.field], ""]], ...entries.flat(), fallback]
        : fallback;
    return [
      {
        id: `${sourceId}-categorical-fill`,
        type: "fill",
        source: sourceId,
        filter: ["==", ["geometry-type"], "Polygon"],
        paint: { "fill-color": colorExpr, "fill-opacity": preset.opacity ?? 0.72 },
      },
      {
        id: `${sourceId}-categorical-outline`,
        type: "line",
        source: sourceId,
        filter: ["in", ["geometry-type"], ["literal", ["Polygon", "LineString"]]],
        paint: { "line-color": "#0f172a", "line-opacity": 0.35, "line-width": 1.1 },
      },
      {
        id: `${sourceId}-categorical-circle`,
        type: "circle",
        source: sourceId,
        filter: ["==", ["geometry-type"], "Point"],
        paint: {
          "circle-color": colorExpr,
          "circle-radius": 6.5,
          "circle-opacity": preset.opacity ?? 0.9,
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 1.5,
        },
      },
    ];
  }

  if (preset.kind === "proportional-symbol") {
    const minRadius = preset.minRadius ?? 5;
    const maxRadius = preset.maxRadius ?? 24;
    const minVal = preset.minValue ?? 0;
    const maxVal = preset.maxValue !== undefined && preset.maxValue > minVal ? preset.maxValue : minVal + 100;
    const color = preset.color ?? "#0b7285";
    const radiusExpr: unknown[] = [
      "interpolate",
      ["linear"],
      ["coalesce", ["to-number", ["get", preset.field]], minVal],
      minVal,
      minRadius,
      maxVal,
      maxRadius,
    ];
    return [
      {
        id: `${sourceId}-prop-fill`,
        type: "fill",
        source: sourceId,
        filter: ["==", ["geometry-type"], "Polygon"],
        paint: { "fill-color": color, "fill-opacity": (preset.opacity ?? 0.72) * 0.35 },
      },
      {
        id: `${sourceId}-prop-outline`,
        type: "line",
        source: sourceId,
        filter: ["in", ["geometry-type"], ["literal", ["Polygon", "LineString"]]],
        paint: { "line-color": color, "line-width": 1.5, "line-opacity": 0.7 },
      },
      {
        id: `${sourceId}-prop-circle`,
        type: "circle",
        source: sourceId,
        filter: ["==", ["geometry-type"], "Point"],
        paint: {
          "circle-radius": radiusExpr,
          "circle-color": color,
          "circle-opacity": preset.opacity ?? 0.78,
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 1.8,
        },
      },
    ];
  }

  if (preset.kind === "cluster") {
    const palette =
      preset.palette && preset.palette.length >= 3 ? preset.palette : [preset.color ?? "#0284c7", "#0369a1", "#0c4a6e"];
    const color = preset.color ?? palette[0];
    return [
      {
        id: `${sourceId}-clusters`,
        type: "circle",
        source: sourceId,
        filter: ["has", "point_count"],
        paint: {
          "circle-color": ["step", ["get", "point_count"], palette[0], 25, palette[1], 100, palette[2]],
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
          "circle-stroke-width": 1.5,
        },
      },
    ];
  }

  const weightField = preset.weightField ?? preset.field;
  const heatColors = preset.palette && preset.palette.length >= 3 ? preset.palette : ["#38bdf8", "#f59e0b", "#dc2626"];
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
          "rgba(14,165,233,0)",
          0.3,
          heatColors[0],
          0.6,
          heatColors[1],
          1,
          heatColors[2],
        ],
      },
    },
  ];
}

export const buildVisualizationLayers = buildVisualizationPreset;
