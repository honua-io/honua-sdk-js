import { expect, it, vi } from "vitest";

import type { Source } from "../src/contract/types.js";
import { createHonua } from "../src/kernel/index.js";
import { explainAutomaticSourceToMapLibre } from "../src/map/automatic-source-strategy.js";
import { type DataToMapLibreMap, mountSource } from "../src/map/data-to-map-bridge.js";
import { buildVisualizationPreset } from "../src/map/visualization-presets.js";
import { rendererFromJSON } from "../src/style/renderers.js";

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
  expect(preset.legend.at(-1)?.label).toBe("Individual features");
  expect(preset.renderer.kind).toBe("cluster");
});

it("applies custom cluster colors palette before default step colors when steps are omitted", () => {
  const palette = ["#111111", "#222222", "#333333", "#444444"];
  const preset = buildVisualizationPreset({ kind: "cluster", colors: palette });
  expect(preset.layers[0]?.paint["circle-color"]).toEqual([
    "step",
    ["get", "point_count"],
    "#111111",
    25,
    "#222222",
    100,
    "#333333",
    500,
    "#444444",
  ]);
  expect(preset.legend.slice(0, 4).map((item) => item.color)).toEqual(palette);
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
    ["get", "density"],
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

function createFakeMountMap() {
  const sources = new Map<string, Record<string, unknown>>();
  const layers = new Map<string, Record<string, unknown>>();
  const map: DataToMapLibreMap = {
    getSource: (id) => sources.get(id),
    addSource: (id, spec) => void sources.set(id, spec as Record<string, unknown>),
    removeSource: (id) => void sources.delete(id),
    getLayer: (id) => layers.get(id),
    addLayer: (layer) => void layers.set(String((layer as { id: string }).id), layer as Record<string, unknown>),
    removeLayer: (id) => void layers.delete(id),
  };
  return { map, sources, layers };
}

function createPointSource(): Source<{ density: number; severity: number }> {
  return {
    descriptor: {
      id: "incidents",
      protocol: "ogc-features",
      capabilities: new Set(["query"]),
      locator: { url: "https://example.test/ogc/features/collections/incidents" },
    },
    capabilities: new Set(["query"]),
    queryAll: async () => ({
      features: [
        {
          id: 1,
          attributes: { density: 120, severity: 4 },
          geometry: { type: "Point", coordinates: [-157.85, 21.3] },
        },
      ],
      exceededTransferLimit: false,
    }),
  } as unknown as Source<{ density: number; severity: number }>;
}

it("mountSource applies cluster, heatmap, and choropleth visualization presets", async () => {
  const source = createPointSource();
  const clusterHost = createFakeMountMap();
  const clustered = await mountSource(clusterHost.map, source, { visualization: { kind: "cluster", radius: 42 } });
  expect(clusterHost.sources.get(clustered.sourceId)).toMatchObject({ cluster: true, clusterRadius: 42 });
  expect(clustered.layerIds).toHaveLength(3);
  clustered.dispose();

  const heatHost = createFakeMountMap();
  const heat = await mountSource(heatHost.map, source, { visualization: { kind: "heatmap", weightField: "severity" } });
  expect(heatHost.layers.get(heat.layerIds[0] ?? "")?.type).toBe("heatmap");
  heat.dispose();

  const choroHost = createFakeMountMap();
  const choro = await mountSource(choroHost.map, source, {
    visualization: { kind: "choropleth", field: "density", breaks: [0, 50, 200] },
  });
  expect(choro.layerIds.some((id) => choroHost.layers.get(id)?.type === "fill")).toBe(true);
  choro.dispose();
});

it("mountSource rejects combining visualization and renderer options", async () => {
  const { map } = createFakeMountMap();
  const preset = buildVisualizationPreset({ kind: "heatmap" });
  await expect(
    mountSource(map, createPointSource(), { visualization: { kind: "heatmap" }, renderer: preset.renderer }),
  ).rejects.toThrow(/mutually exclusive/i);
});

it("honua.mount forwards visualization preset through rendererOptions", async () => {
  const honua = createHonua({ baseUrl: "https://example.test" });
  const mountSpy = vi.fn(async (_target: unknown, _options: Record<string, unknown>) => ({
    id: "mounted-1",
    renderer: "maplibre" as const,
    raw: () => ({}),
    ready: Promise.resolve(),
    diagnostics: [],
    refresh: async () => undefined,
    dispose: async () => undefined,
    [Symbol.asyncDispose]: async () => undefined,
  }));
  const fakeConnection = {
    inspect: async () => ({ protocol: "ogc-features" as const, sources: [] }),
    source: () => createPointSource(),
    mount: mountSpy,
    dispose: async () => undefined,
  };
  const preset = buildVisualizationPreset({ kind: "cluster", radius: 55 });
  await honua.mount("#map", {
    source: fakeConnection as never,
    renderer: { kind: "maplibre" } as never,
    visualization: preset,
  });
  expect(mountSpy).toHaveBeenCalledTimes(1);
  expect(mountSpy.mock.calls[0]?.[1]?.rendererOptions).toEqual({
    visualization: preset,
  });
});

it("round-trips every visualization preset losslessly through rendererFromJSON", () => {
  const cluster = buildVisualizationPreset({ kind: "cluster", radius: 60, colors: ["#111", "#222", "#333", "#444"] });
  const heat = buildVisualizationPreset({ kind: "heatmap", weightField: "severity", weightMax: 5, maxZoom: 12 });
  const choro = buildVisualizationPreset({ kind: "choropleth", field: "density", breaks: [0, 50, 200], opacity: 0.7 });

  expect(rendererFromJSON(cluster.renderer.toJSON()).toMapLibre("point")).toEqual(cluster.layers);
  expect(rendererFromJSON(heat.renderer.toJSON()).toMapLibre("point")).toEqual(heat.layers);
  expect(rendererFromJSON(choro.renderer.toJSON()).toMapLibre("polygon")).toEqual(choro.layers);
});

it("honors compatible presets on native vector tiles and rejects unsupported strategy combinations", () => {
  const vectorTileSource = {
    descriptor: {
      id: "parcels",
      protocol: "maplibre-vector",
      capabilities: new Set(["tiles"]),
      locator: { url: "https://example.test/tiles/{z}/{x}/{y}.pbf" },
    },
    capabilities: new Set(["tiles"]),
  } as unknown as Source;
  const choro = buildVisualizationPreset({ kind: "choropleth", field: "density", breaks: [0, 50] });
  const choroPlan = explainAutomaticSourceToMapLibre(vectorTileSource, {
    sourceLayer: "parcels",
    visualization: choro,
  });
  expect(choroPlan.selected?.strategy).toBe("vector-tiles");
  expect(choroPlan.layers).toHaveLength(2);
  expect(choroPlan.layers[0]).toMatchObject({ type: "fill", "source-layer": "parcels" });
  expect((choroPlan.layers[0]?.paint as Record<string, unknown>)?.["fill-color"]).toBeDefined();

  const cluster = buildVisualizationPreset({ kind: "cluster" });
  const clusterPlan = explainAutomaticSourceToMapLibre(vectorTileSource, {
    sourceLayer: "parcels",
    visualization: cluster,
  });
  expect(clusterPlan.selected).toBeUndefined();
  expect(clusterPlan.candidates.find((c) => c.strategy === "vector-tiles")?.reason).toBe("invalid-option");
});

it("validates heatmap geometry and projects choropleth geometry on native vector tiles", () => {
  const vectorTileSource = {
    descriptor: {
      id: "stations",
      protocol: "maplibre-vector",
      capabilities: new Set(["tiles"]),
      locator: { url: "https://example.test/tiles/{z}/{x}/{y}.pbf" },
    },
    capabilities: new Set(["tiles"]),
  } as unknown as Source;
  const heat = buildVisualizationPreset({ kind: "heatmap" });
  const rejectedHeat = explainAutomaticSourceToMapLibre(vectorTileSource, {
    sourceLayer: "parcels",
    geometry: "polygon",
    visualization: heat,
  });
  expect(rejectedHeat.selected).toBeUndefined();
  expect(rejectedHeat.candidates.find((c) => c.strategy === "vector-tiles")?.reason).toBe("invalid-option");

  const choro = buildVisualizationPreset({ kind: "choropleth", field: "density", breaks: [0, 50] });
  const pointChoro = explainAutomaticSourceToMapLibre(vectorTileSource, {
    sourceLayer: "stations",
    geometry: "point",
    visualization: choro,
  });
  expect(pointChoro.selected?.strategy).toBe("vector-tiles");
  expect(pointChoro.layers[0]).toMatchObject({ type: "circle", "source-layer": "stations" });

  const styledChoro = explainAutomaticSourceToMapLibre(vectorTileSource, {
    sourceLayer: "parcels",
    geometry: "polygon",
    visualization: choro,
    paint: { "fill-opacity": 0.5 },
  });
  expect((styledChoro.layers[0]?.paint as Record<string, unknown>)?.["fill-opacity"]).toBe(0.5);
  expect((styledChoro.layers[1]?.paint as Record<string, unknown>)?.["fill-opacity"]).toBeUndefined();
});
