import { DEFAULT_HEATMAP_PALETTE } from "../style.js";
import type { VisualizationPreset } from "../types.js";
import { type CartoTheme, resolveThreeStops } from "./color.js";

const POLY_FILTER = ["==", ["geometry-type"], "Polygon"];
const LINE_FILTER = ["in", ["geometry-type"], ["literal", ["Polygon", "LineString", "MultiLineString"]]];
const PT_FILTER = ["==", ["geometry-type"], "Point"];
const IS_GHOST = ["==", ["get", "__honuaGhost"], 1];
const IS_SEL = ["==", ["get", "__honuaSelected"], 1];
const IS_ALERT = ["==", ["get", "__honuaAlert"], 1];
const GET_COL = ["get", "__honuaColor"];
const GET_RAD = ["get", "__honuaRadius"];

const caseGhost = (a: unknown, b: unknown) => ["case", IS_GHOST, a, b];
const caseSel = (a: unknown, b: unknown) => ["case", IS_SEL, a, b];
const caseGhostSel = (g: unknown, s: unknown, n: unknown) => ["case", IS_GHOST, g, IS_SEL, s, n];
const zoomLinear = (a: unknown, b: unknown, c: unknown) => ["interpolate", ["linear"], ["zoom"], 3, a, 10, b, 16, c];

function makeLayer(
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

export function findFirstLabelLayerId(map: {
  getStyle?: () => { layers?: readonly Record<string, unknown>[] } | undefined;
}): string | undefined {
  const layers = map.getStyle?.()?.layers;
  if (!Array.isArray(layers)) return undefined;
  let afterIdx = -1;
  for (let i = 0; i < layers.length; i += 1) {
    const l = layers[i];
    if (!l || typeof l.id !== "string" || l.id.startsWith("honua-")) continue;
    const sl = typeof l["source-layer"] === "string" ? l["source-layer"] : "";
    if (
      l.type === "fill-extrusion" ||
      ((l.type === "fill" || l.type === "line") && /building/i.test(`${l.id} ${sl}`))
    ) {
      afterIdx = i;
    }
  }
  for (let i = afterIdx + 1; i < layers.length; i += 1) {
    const x = layers[i];
    if (
      x &&
      typeof x.id === "string" &&
      (x.id === "honua-satellite-labels" ||
        (x.type === "symbol" && x.layout && "text-field" in (x.layout as Record<string, unknown>)))
    ) {
      return x.id;
    }
  }
  return undefined;
}

function buildClusterSpecs(
  sourceId: string,
  viz: Extract<VisualizationPreset, { kind: "cluster" }>,
): Record<string, unknown>[] {
  const [c0, c1, c2] = resolveThreeStops(viz.palette, [viz.color ?? "#0072b2", "#125c96", "#083661"]);
  const hasCount = ["has", "point_count"];
  return [
    makeLayer(
      { sourceId, suffix: "clusters", type: "circle", filter: hasCount },
      {
        "circle-color": ["step", ["get", "point_count"], c0, 15, c1, 50, c2],
        "circle-radius": ["step", ["get", "point_count"], 16, 15, 22, 50, 28],
        "circle-stroke-color": "#fff",
        "circle-stroke-width": 2,
      },
    ),
    makeLayer(
      { sourceId, suffix: "cluster-count", type: "symbol", filter: hasCount },
      { "text-color": "#fff" },
      {
        "text-field": ["get", "point_count_abbreviated"],
        "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
        "text-size": 12,
      },
    ),
    makeLayer(
      { sourceId, suffix: "point", type: "circle", filter: ["!", hasCount] },
      {
        "circle-radius": caseSel(9, 6.5),
        "circle-color": GET_COL,
        "circle-stroke-color": "#fff",
        "circle-stroke-width": 2,
      },
    ),
  ];
}

function buildHeatmapSpecs(
  sourceId: string,
  viz: Extract<VisualizationPreset, { kind: "heatmap" }>,
): Record<string, unknown>[] {
  const wf = viz.weightField ?? viz.field;
  const [h0, h1, h2] = resolveThreeStops(viz.palette, DEFAULT_HEATMAP_PALETTE, "viridis");
  return [
    makeLayer(
      { sourceId, suffix: "heatmap", type: "heatmap" },
      {
        "heatmap-radius": viz.radius ?? 26,
        "heatmap-intensity": viz.intensity ?? 1.1,
        ...(wf ? { "heatmap-weight": ["coalesce", ["to-number", ["get", wf]], 1] } : {}),
        "heatmap-color": [
          "interpolate",
          ["linear"],
          ["heatmap-density"],
          0,
          "rgba(33,145,140,0)",
          0.3,
          h0,
          0.65,
          h1,
          1,
          h2,
        ],
      },
    ),
    makeLayer(
      { sourceId, suffix: "point", type: "circle", filter: PT_FILTER },
      {
        "circle-radius": caseSel(8, 4),
        "circle-color": GET_COL,
        "circle-opacity": caseSel(0.95, 0.35),
        "circle-stroke-color": "#fff",
        "circle-stroke-width": caseSel(2, 0.5),
      },
    ),
  ];
}

function buildExtrusionSpecs(
  sourceId: string,
  viz: Extract<VisualizationPreset, { kind: "extrusion" }>,
  theme: CartoTheme,
): Record<string, unknown>[] {
  return [
    makeLayer(
      { sourceId, suffix: "extrusion", type: "fill-extrusion", filter: POLY_FILTER },
      {
        "fill-extrusion-color": GET_COL,
        "fill-extrusion-height": caseGhost(0, [
          "*",
          ["coalesce", ["to-number", ["get", viz.heightField]], 0],
          viz.heightScale ?? 1,
        ]),
        "fill-extrusion-base": viz.baseField ? ["coalesce", ["to-number", ["get", viz.baseField]], 0] : 0,
        "fill-extrusion-opacity": viz.opacity ?? 0.86,
      },
    ),
    makeLayer(
      { sourceId, suffix: "selected-halo", type: "line", filter: ["all", POLY_FILTER, IS_SEL] },
      { "line-color": theme === "dark" ? "#fff" : "#0b1117", "line-width": 3 },
    ),
  ];
}

function buildPolygonLineSpecs(
  sourceId: string,
  viz: VisualizationPreset | null,
  theme: CartoTheme,
): Record<string, unknown>[] {
  const isDark = theme === "dark";
  const isProp = viz?.kind === "proportional-symbol";
  const ghostCol = isDark ? "#475569" : "#94a3b8";
  const baseOp = viz && "opacity" in viz && viz.opacity !== undefined ? viz.opacity : isProp ? 0.36 : 0.76;
  return [
    makeLayer(
      { sourceId, suffix: "fill", type: "fill", filter: POLY_FILTER },
      { "fill-color": GET_COL, "fill-opacity": caseGhostSel(0.16, 0.92, baseOp) },
    ),
    makeLayer(
      { sourceId, suffix: "selected-halo", type: "line", filter: ["all", LINE_FILTER, IS_SEL] },
      { "line-color": isDark ? "rgba(255,255,255,0.45)" : "rgba(15,27,38,0.28)", "line-width": 6, "line-blur": 1.5 },
    ),
    makeLayer(
      { sourceId, suffix: "outline", type: "line", filter: LINE_FILTER },
      {
        "line-color": caseGhostSel(ghostCol, isDark ? "#fff" : "#0b1117", isDark ? "#1e293b" : "#fff"),
        "line-opacity": caseGhost(0.32, 0.92),
        "line-width": zoomLinear(caseGhostSel(0.4, 2, 0.55), caseGhostSel(0.8, 3.2, 1.2), caseGhostSel(1.2, 4.2, 2.2)),
      },
    ),
  ];
}

function buildPointHaloSpec(sourceId: string, viz: VisualizationPreset | null, alC: unknown): Record<string, unknown> {
  const isProp = viz?.kind === "proportional-symbol";
  const hR = (m: number, s: number, n: number) => ["+", m === 1 ? GET_RAD : ["*", GET_RAD, m], caseSel(s, n)];
  return makeLayer(
    { sourceId, suffix: "point-halo", type: "circle", filter: ["all", PT_FILTER, ["!=", ["get", "__honuaGhost"], 1]] },
    {
      "circle-radius": isProp
        ? zoomLinear(hR(0.65, 4, 2.5), hR(1, 5.5, 3.5), hR(1.25, 7, 4.5))
        : zoomLinear(
            ["case", IS_ALERT, 10, IS_SEL, 9.5, 6.5],
            ["case", IS_ALERT, 16, IS_SEL, 15, 10.5],
            ["case", IS_ALERT, 22, IS_SEL, 20, 14.5],
          ),
      "circle-color": alC,
      "circle-opacity": ["case", IS_ALERT, 0.34, IS_SEL, 0.34, 0.2],
    },
  );
}

function buildPointSpecs(
  sourceId: string,
  viz: VisualizationPreset | null,
  theme: CartoTheme,
): Record<string, unknown>[] {
  const isDark = theme === "dark";
  const isProp = viz?.kind === "proportional-symbol";
  const ghostCol = isDark ? "#475569" : "#94a3b8";
  const alC = ["case", IS_ALERT, "#f2555a", GET_COL];
  const pR = (m: number, g: number, s: number) =>
    m === 1 ? caseGhostSel(g, ["+", GET_RAD, s], GET_RAD) : ["*", caseGhostSel(g, ["+", GET_RAD, s], GET_RAD), m];
  return [
    buildPointHaloSpec(sourceId, viz, alC),
    makeLayer(
      { sourceId, suffix: "point", type: "circle", filter: PT_FILTER },
      {
        "circle-radius": isProp
          ? zoomLinear(pR(0.65, 3.5, 2), pR(1, 4.5, 2.5), pR(1.25, 5.5, 3))
          : zoomLinear(caseGhostSel(2.8, 6, 3.8), caseGhostSel(4.5, 8.5, 6.5), caseGhostSel(6, 12, 9.5)),
        "circle-color": alC,
        "circle-opacity": caseGhost(0.16, 0.94),
        "circle-stroke-color": caseGhost(ghostCol, isDark ? "#0f172a" : "#fff"),
        "circle-stroke-opacity": caseGhost(0.28, 1),
        "circle-stroke-width": zoomLinear(
          caseGhostSel(0.6, 1.6, 1),
          caseGhostSel(1, 2.5, 1.8),
          caseGhostSel(1.4, 3.2, 2.4),
        ),
      },
    ),
  ];
}

function buildDefaultSpecs(
  sourceId: string,
  viz: VisualizationPreset | null,
  theme: CartoTheme,
): Record<string, unknown>[] {
  return [...buildPolygonLineSpecs(sourceId, viz, theme), ...buildPointSpecs(sourceId, viz, theme)];
}

export function buildPrimaryLayerSpecs(
  sourceId: string,
  viz: VisualizationPreset | null,
  theme: CartoTheme = "light",
): Record<string, unknown>[] {
  if (viz?.kind === "cluster") return buildClusterSpecs(sourceId, viz);
  if (viz?.kind === "heatmap") return buildHeatmapSpecs(sourceId, viz);
  if (viz?.kind === "extrusion") return buildExtrusionSpecs(sourceId, viz, theme);
  return buildDefaultSpecs(sourceId, viz, theme);
}
