import { expect, it } from "vitest";

import { buildVisualizationPreset } from "../src/map/visualization-presets.js";

it("builds default cluster source options, three fragments, and legend", () => {
  const preset = buildVisualizationPreset({ kind: "cluster" });
  expect(preset.kind).toBe("cluster");
  expect(preset.sourceOptions).toEqual({ cluster: true, clusterRadius: 50, clusterMaxZoom: 14 });
  expect(preset.layers.map((layer) => layer.role)).toEqual(["clusters", "cluster-count", "unclustered"]);
  expect(preset.layers[0]?.paint["circle-color"]).toEqual([
    "step",
    ["get", "point_count"],
    "#0ea5e9",
    25,
    "#2563eb",
    100,
    "#7c3aed",
    500,
    "#be185d",
  ]);
  expect(preset.legend.at(-1)?.label).toBe("Single feature");
  expect(preset.renderer.kind).toBe("cluster");
});

it("supports custom cluster radius, maxZoom, countField, and colors", () => {
  const preset = buildVisualizationPreset({
    kind: "cluster",
    radius: 64,
    maxZoom: 12,
    countField: "units",
    steps: [
      { threshold: 0, color: "#10b981", radius: 14 },
      { threshold: 50, color: "#f59e0b", radius: 24 },
    ],
    unclusteredColor: "#0284c7",
    unclusteredRadius: 7,
  });
  expect(preset.sourceOptions).toEqual({
    cluster: true,
    clusterRadius: 64,
    clusterMaxZoom: 12,
    clusterProperties: { units_sum: ["+", ["get", "units"]] },
  });
  expect(preset.layers[1]?.layout["text-field"]).toEqual(["to-string", ["get", "units_sum"]]);
  expect(preset.layers[2]?.paint["circle-color"]).toBe("#0284c7");
  expect(preset.renderer.toJSON()).toMatchObject({ kind: "cluster", countField: "units", radius: 64 });
});

it("rejects non-ascending cluster step thresholds", () => {
  expect(() =>
    buildVisualizationPreset({
      kind: "cluster",
      steps: [
        { threshold: 50, color: "#111" },
        { threshold: 25, color: "#222" },
      ],
    }),
  ).toThrow(/strictly ascending/i);
});

it("builds zoom-interpolated heatmap paint and density legend", () => {
  const preset = buildVisualizationPreset({ kind: "heatmap", weightField: "severity", weightMax: 5 });
  expect(preset.kind).toBe("heatmap");
  expect(preset.sourceOptions).toBeUndefined();
  expect(preset.layers).toHaveLength(1);
  const paint = preset.layers[0]?.paint;
  expect(preset.layers[0]?.type).toBe("heatmap");
  expect(paint?.["heatmap-intensity"]).toEqual(["interpolate", ["linear"], ["zoom"], 0, 0.72, 15, 2.64]);
  expect(paint?.["heatmap-weight"]).toEqual([
    "interpolate",
    ["linear"],
    ["to-number", ["get", "severity"], 0],
    0,
    0,
    5,
    1,
  ]);
  expect(preset.legend).toHaveLength(6);
  expect(preset.legend[0]?.kind).toBe("heatmap-stop");
});

it("spreads string color ramps evenly and validates heatmap stop ordering", () => {
  const preset = buildVisualizationPreset({ kind: "heatmap", colorRamp: ["rgba(0,0,0,0)", "#38bdf8", "#dc2626"] });
  expect(preset.legend.map((entry) => entry.value)).toEqual([0, 0.5, 1]);
  expect(() =>
    buildVisualizationPreset({
      kind: "heatmap",
      colorRamp: [
        { stop: 0.5, color: "#38bdf8" },
        { stop: 0.2, color: "#dc2626" },
      ],
    }),
  ).toThrow(/strictly ascending/i);
});

it("builds stepped choropleth fill + outline layers and legend metadata from numeric breaks", () => {
  const preset = buildVisualizationPreset({
    kind: "choropleth",
    field: "density",
    breaks: [0, 50, 200, 1000],
    defaultLabel: "No data",
  });
  expect(preset.kind).toBe("choropleth");
  expect(preset.layers.map((layer) => [layer.role, layer.type])).toEqual([
    ["symbolizer", "fill"],
    ["outline", "line"],
  ]);
  expect(preset.layers[0]?.paint["fill-color"]).toEqual([
    "step",
    ["to-number", ["get", "density"], Number.NEGATIVE_INFINITY],
    "#eff6ff",
    0,
    "#eff6ff",
    50,
    "#bfdbfe",
    200,
    "#60a5fa",
    1000,
    "#2563eb",
  ]);
  expect(preset.legend.map((item) => item.label)).toEqual(["0–50", "50–200", "200–1000", "≥ 1000", "No data"]);
});

it("compiles choropleth point and line geometry variants and rejects blank field names", () => {
  const preset = buildVisualizationPreset({ kind: "choropleth", field: "score" });
  expect(preset.renderer.toMapLibre("point")[0]?.type).toBe("circle");
  expect(preset.renderer.toMapLibre("line")[0]?.type).toBe("line");
  expect(() => buildVisualizationPreset({ kind: "choropleth", field: "   " })).toThrow(/non-empty field/i);
});
