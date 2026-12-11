import { createHonua } from "@honua/sdk";
import type { VisualizationPreset } from "@honua/sdk";
import type { Feature, Point } from "geojson";
import { describe, expect, it, vi } from "vitest";
import { buildVisualizationPreset, isVisualizationPreset, resolveBasemapStyle } from "../src/style.js";

const SAMPLE_POINTS: Feature<Point>[] = [
  {
    type: "Feature",
    id: "s-1",
    geometry: { type: "Point", coordinates: [-156.45, 20.88] },
    properties: { name: "Wailuku", category: "Watershed", risk: 82, rainfall: 140 },
  },
  {
    type: "Feature",
    id: "s-2",
    geometry: { type: "Point", coordinates: [-156.47, 20.75] },
    properties: { name: "Kihei", category: "Coastal", risk: 45, rainfall: 35 },
  },
];

function createMockMapLibre() {
  const sources = new Map<string, any>();
  const layers = new Map<string, any>();
  const handlers = new Map<string, Set<(...args: any[]) => void>>();

  class MockMap {
    constructor(public readonly options: Record<string, unknown>) {}
    loaded() {
      return true;
    }
    isStyleLoaded() {
      return true;
    }
    addSource(id: string, spec: any) {
      sources.set(id, {
        ...spec,
        setData: vi.fn((d: any) => {
          spec.data = d;
        }),
      });
    }
    removeSource(id: string) {
      sources.delete(id);
    }
    getSource(id: string) {
      return sources.get(id);
    }
    addLayer(spec: any) {
      layers.set(spec.id, spec);
    }
    removeLayer(id: string) {
      layers.delete(id);
    }
    getLayer(id: string) {
      return layers.get(id);
    }
    fitBounds = vi.fn();
    on(event: string, layerOrFn: any, fn?: any) {
      const key = typeof layerOrFn === "string" ? `${event}:${layerOrFn}` : event;
      const cb = typeof layerOrFn === "string" ? fn : layerOrFn;
      if (!handlers.has(key)) handlers.set(key, new Set());
      handlers.get(key)!.add(cb);
    }
    off(event: string, layerOrFn: any, fn?: any) {
      const key = typeof layerOrFn === "string" ? `${event}:${layerOrFn}` : event;
      const cb = typeof layerOrFn === "string" ? fn : layerOrFn;
      handlers.get(key)?.delete(cb);
    }
    once(event: string, fn: any) {
      if (event === "load") fn();
    }
    remove = vi.fn();
  }

  return { Map: MockMap, sources, layers };
}

describe("@honua/sdk cartographic visualization presets", () => {
  it("builds valid MapLibre layer specs for all 5 presets and recognizes all preset kinds", () => {
    const presets: VisualizationPreset[] = [
      { kind: "choropleth", field: "risk", breaks: [30, 60, 80] },
      { kind: "categorical", field: "category", categories: { Watershed: "#0b7285", Coastal: "#d97706" } },
      { kind: "proportional-symbol", field: "rainfall", minValue: 10, maxValue: 200, minRadius: 6, maxRadius: 24 },
      { kind: "heatmap", field: "risk", radius: 30, intensity: 1.4 },
      { kind: "cluster", radius: 48, maxZoom: 13, color: "#0284c7" },
    ];

    for (const preset of presets) {
      expect(isVisualizationPreset(preset)).toBe(true);
      const specs = buildVisualizationPreset("maui", preset);
      expect(specs.length).toBeGreaterThanOrEqual(1);
    }

    const catLayers = buildVisualizationPreset("maui", presets[1]);
    expect(catLayers.some((l) => l.id === "maui-categorical-fill")).toBe(true);
    const propLayers = buildVisualizationPreset("maui", presets[2]);
    const propCircle = propLayers.find((l) => l.id === "maui-prop-circle") as any;
    expect(propCircle.paint["circle-radius"][0]).toBe("interpolate");
    const heatLayers = buildVisualizationPreset("maui", presets[3]);
    expect((heatLayers[0] as any).paint["heatmap-weight"]).toBeDefined();

    expect(typeof resolveBasemapStyle("daylight")).toBe("string");
    expect(typeof resolveBasemapStyle("terrain")).toBe("string");
    expect(typeof resolveBasemapStyle("dark")).toBe("string");
    expect(typeof resolveBasemapStyle("satellite")).toBe("string");
  });

  it("switches mounted maps cleanly across all 5 presets via setVisualization()", async () => {
    const mock = createMockMapLibre();
    const honua = createHonua();
    const container = {} as HTMLElement;

    const mounted = await honua.mount(container, {
      source: { id: "gauges", features: SAMPLE_POINTS },
      maplibre: mock,
      center: [-156.45, 20.82],
      zoom: 10,
      visualization: { kind: "categorical", field: "category", categories: { Watershed: "#0b7285" } },
    });

    expect(mock.layers.has("gauges-categorical-circle")).toBe(true);

    mounted.setVisualization({ kind: "proportional-symbol", field: "rainfall", minValue: 0, maxValue: 200 });
    expect(mock.layers.has("gauges-categorical-circle")).toBe(false);
    expect(mock.layers.has("gauges-prop-circle")).toBe(true);

    mounted.setVisualization({ kind: "choropleth", field: "risk", breaks: [40, 70] });
    expect(mock.layers.has("gauges-choropleth-circle")).toBe(true);

    mounted.setVisualization({ kind: "heatmap", weightField: "risk" });
    expect(mock.layers.has("gauges-heatmap")).toBe(true);

    mounted.setVisualization({ kind: "cluster", radius: 44 });
    expect(mock.layers.has("gauges-clusters")).toBe(true);
    expect(mock.sources.get("gauges")?.cluster).toBe(true);

    await mounted.dispose();
    await honua.dispose();
  });
});
