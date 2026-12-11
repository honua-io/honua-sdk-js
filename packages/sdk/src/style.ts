import type { VisualizationPreset } from "./types.js";

const DEFAULT_CHOROPLETH_PALETTE = ["#e0f2fe", "#7dd3fc", "#38bdf8", "#0284c7", "#075985"];

const BASEMAP_URLS: Record<string, string> = {
  light: "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json",
  dark: "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json",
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
  return (
    typeof value === "object" &&
    value !== null &&
    "kind" in value &&
    ((value as VisualizationPreset).kind === "choropleth" ||
      (value as VisualizationPreset).kind === "cluster" ||
      (value as VisualizationPreset).kind === "heatmap")
  );
}

export function buildVisualizationLayers(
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
    const stepExpr: unknown[] = ["step", ["coalesce", ["to-number", ["get", preset.field]], 0], palette[0]];
    for (let i = 0; i < preset.breaks.length; i += 1) {
      stepExpr.push(preset.breaks[i], palette[Math.min(i + 1, palette.length - 1)]);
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

  if (preset.kind === "cluster") {
    const color = preset.color ?? "#0284c7";
    return [
      {
        id: `${sourceId}-clusters`,
        type: "circle",
        source: sourceId,
        filter: ["has", "point_count"],
        paint: {
          "circle-color": ["step", ["get", "point_count"], color, 25, "#0369a1", 100, "#0c4a6e"],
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

  return [
    {
      id: `${sourceId}-heatmap`,
      type: "heatmap",
      source: sourceId,
      paint: {
        "heatmap-radius": preset.radius ?? 24,
        "heatmap-intensity": preset.intensity ?? 1,
        ...(preset.weightField
          ? { "heatmap-weight": ["coalesce", ["to-number", ["get", preset.weightField]], 1] }
          : {}),
        "heatmap-color": [
          "interpolate",
          ["linear"],
          ["heatmap-density"],
          0,
          "rgba(14,165,233,0)",
          0.3,
          "#38bdf8",
          0.6,
          "#f59e0b",
          1,
          "#dc2626",
        ],
      },
    },
  ];
}
