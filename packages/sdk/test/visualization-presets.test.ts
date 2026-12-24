import { createHonua } from "@honua/sdk";
import type { MountedMap, VisualizationPreset } from "@honua/sdk";
import type { Feature, Point } from "geojson";
import { describe, expect, it, vi } from "vitest";
import { fitPresetToRows, resolveFeatureFillColor } from "../src/cartography/color.js";
import {
  DEFAULT_NULL_COLOR,
  DEFAULT_OTHER_COLOR,
  HONUA_PALETTES,
  buildVisualizationPreset,
  classifyBreaks,
  computeAreaScaledRadius,
  isVisualizationPreset,
  resolveBasemapStyle,
  resolveMutedBasemapPalette,
  resolvePalette,
} from "../src/style.js";
import type { QueryFeature } from "../src/types.js";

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
    setPaintProperty(id: string, name: string, value: unknown) {
      layers.get(id).paint[name] = value;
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

  return { Map: MockMap, sources, layers, handlers };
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

    expect(resolveBasemapStyle("daylight")).toBe("https://tiles.openfreemap.org/styles/positron");
    expect(resolveBasemapStyle("light")).toBe("https://tiles.openfreemap.org/styles/positron");
    expect(resolveBasemapStyle("terrain")).toBe("https://tiles.openfreemap.org/styles/liberty");
    expect(resolveBasemapStyle("dark")).toBe("https://tiles.openfreemap.org/styles/dark");
    const satStyle = resolveBasemapStyle("satellite") as Record<string, unknown>;
    expect(satStyle.version).toBe(8);
    expect(satStyle.glyphs).toBe("https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf");
    expect(satStyle.sources).toHaveProperty("honua-satellite-imagery");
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

  it("supports auto-classification (quantile, equal-interval, jenks) and colorblind-safe named palettes", () => {
    // Bimodal / clustered data where Jenks separates natural clusters cleanly
    const values = [5, 7, 8, 9, 10, 48, 50, 52, 54, 92, 95, 98, 100];

    const quantileBreaks = classifyBreaks(values, "quantile", 4);
    const equalBreaks = classifyBreaks(values, "equal-interval", 4);
    const jenksBreaks = classifyBreaks(values, "jenks", 3);

    expect(quantileBreaks.length).toBeGreaterThanOrEqual(2);
    expect(equalBreaks).toEqual([28.8, 52.5, 76.3]);
    expect(jenksBreaks.length).toBe(2);
    // Natural breaks should sit between the 10..48 gap and 54..92 gap
    expect(jenksBreaks[0]).toBeGreaterThan(10);
    expect(jenksBreaks[0]).toBeLessThanOrEqual(50);
    expect(jenksBreaks[1]).toBeGreaterThan(54);
    expect(jenksBreaks[1]).toBeLessThanOrEqual(95);

    // Diverging and sequential named palettes resolve accurately
    expect(resolvePalette("blue-neutral-rust")).toEqual(HONUA_PALETTES["blue-neutral-rust"]);
    expect(resolvePalette("teal-gold")).toEqual(HONUA_PALETTES["teal-gold"]);
    expect(resolvePalette("viridis")).toEqual(HONUA_PALETTES.viridis);
    expect(new Set(resolvePalette("okabe-ito")).size).toBe(9);

    // Choropleth auto-computes breaks when omitted and handles missing/null values with neutral nullColor
    const choroplethLayers = buildVisualizationPreset("parcels", {
      kind: "choropleth",
      field: "risk",
      classification: "jenks",
      values,
      classes: 3,
      palette: "blue-neutral-rust",
      normalizeBy: "area_km2",
      unit: "idx/km²",
    });
    const fill = choroplethLayers.find((l) => l.id === "parcels-choropleth-fill") as any;
    expect(fill.paint["fill-color"][0]).toBe("case");
    // Missing/null fallback is the last branch of the case expression (never hidden as lowest class!)
    expect(fill.paint["fill-color"][fill.paint["fill-color"].length - 1]).toBe(DEFAULT_NULL_COLOR);
    // Step expression uses normalized division when normalizeBy is set
    const stepExpr = fill.paint["fill-color"][2];
    expect(stepExpr[0]).toBe("step");
    expect(stepExpr[1][0]).toBe("/");
    expect(stepExpr[2]).toBe(HONUA_PALETTES["blue-neutral-rust"][0]);
  });

  it("scales proportional symbols by area (Math.sqrt) instead of linear radius and honors nullColor", () => {
    // Midpoint (50% of range) under area scaling r = sqrt(rMin^2 + 0.5*(rMax^2 - rMin^2))
    const rMin = 4;
    const rMax = 20;
    const midLinear = (rMin + rMax) / 2; // 12
    const midArea = computeAreaScaledRadius(50, 0, 100, rMin, rMax);
    // sqrt(16 + 0.5 * 384) = sqrt(208) ≈ 14.422 (strictly greater than linear 12 so area is truly 50%!)
    expect(midArea).toBeCloseTo(Math.sqrt(208), 3);
    expect(midArea).toBeGreaterThan(midLinear);
    expect(computeAreaScaledRadius(0, 0, 100, rMin, rMax)).toBeCloseTo(rMin, 5);
    expect(computeAreaScaledRadius(100, 0, 100, rMin, rMax)).toBeCloseTo(rMax, 5);

    const layers = buildVisualizationPreset("sites", {
      kind: "proportional-symbol",
      field: "rainfall",
      minValue: 0,
      maxValue: 200,
      minRadius: 5,
      maxRadius: 25,
      nullColor: "#475569",
    });
    const circle = layers.find((l) => l.id === "sites-prop-circle") as any;
    expect(circle.paint["circle-radius"][0]).toBe("interpolate");
    expect(circle.paint["circle-radius"][2]).toEqual(["zoom"]);
    expect(circle.paint["circle-radius"][6][0]).toBe("sqrt");
    expect(circle.paint["circle-stroke-width"][0]).toBe("interpolate");
    expect(circle.paint["circle-color"][0]).toBe("case");
    expect(circle.paint["circle-color"][3]).toBe("#475569");
  });

  it("caps categorical hues at 9 by default (preserving 3x3 bivariate) with neutral Other overflow, explicit nullColor, and building-safe label sandwiching", async () => {
    const elevenCategories: Record<string, string> = {};
    for (let i = 1; i <= 11; i += 1) {
      elevenCategories[`Cat-${i}`] = HONUA_PALETTES["okabe-ito"][(i - 1) % 9];
    }
    const catLayers = buildVisualizationPreset("zones", {
      kind: "categorical",
      field: "zone",
      categories: elevenCategories,
    });
    const fill = catLayers.find((l) => l.id === "zones-categorical-fill") as any;
    expect(fill.paint["fill-color"][0]).toBe("case");
    expect(fill.paint["fill-color"][2]).toBe(DEFAULT_NULL_COLOR);
    const matchExpr = fill.paint["fill-color"][3];
    expect(matchExpr[0]).toBe("match");
    // 2 header items + 9*2 category pairs + 1 Other fallback = 21 entries (categories 10 & 11 overflow to Other!)
    expect(matchExpr).toHaveLength(2 + 9 * 2 + 1);
    expect(matchExpr[matchExpr.length - 1]).toBe(DEFAULT_OTHER_COLOR);

    // Muted basemap palettes provide calm light/dark/paper figure-ground tokens
    expect(resolveMutedBasemapPalette("daylight").dark).toBe(false);
    expect(resolveMutedBasemapPalette("dark").dark).toBe(true);
    expect(resolveMutedBasemapPalette("paper").land).toBe("#f3efe6");

    // Place labels render above thematic fills AND thematic fills insert above basemap buildings in honua.mount()
    const addedOrder: Array<{ id: string; beforeId?: string }> = [];
    const mock = createMockMapLibre();
    const BaseMock = mock.Map;
    class LabelAwareMap extends BaseMock {
      getStyle() {
        return {
          layers: [
            { id: "water", type: "fill" },
            { id: "waterway-label", type: "symbol", layout: { "text-field": ["get", "name"] } },
            { id: "building-footprint", type: "fill", "source-layer": "building" },
            { id: "place-labels", type: "symbol", layout: { "text-field": ["get", "name"] } },
          ],
        };
      }
      override addLayer(spec: any, beforeId?: string) {
        addedOrder.push({ id: spec.id, beforeId });
        super.addLayer(spec);
      }
    }

    const honua = createHonua();
    const mounted = await honua.mount({} as HTMLElement, {
      source: { id: "parcels", features: SAMPLE_POINTS },
      maplibre: { Map: LabelAwareMap },
      visualization: { kind: "choropleth", field: "risk", classification: "quantile" },
    });
    const fillEntry = addedOrder.find((a) => a.id === "parcels-choropleth-fill");
    const circleEntry = addedOrder.find((a) => a.id === "parcels-choropleth-circle");
    expect(fillEntry?.beforeId).toBe("place-labels");
    expect(circleEntry?.beforeId).toBeUndefined();
    await mounted.dispose();
    await honua.dispose();
  });

  it("supports yl-or-rd sequential palette and 3D fill-extrusion visualization preset", () => {
    const choro = buildVisualizationPreset("solar", {
      kind: "choropleth",
      field: "adoption_rate_pct",
      breaks: [20, 40, 60, 80],
      palette: "yl-or-rd",
    });
    const choroFill = choro.find((l) => l.id === "solar-choropleth-fill") as any;
    expect(choroFill.paint["fill-color"][2]).toEqual([
      "step",
      ["to-number", ["get", "adoption_rate_pct"]],
      HONUA_PALETTES["yl-or-rd"][0],
      20,
      HONUA_PALETTES["yl-or-rd"][1],
      40,
      HONUA_PALETTES["yl-or-rd"][2],
      60,
      HONUA_PALETTES["yl-or-rd"][3],
      80,
      HONUA_PALETTES["yl-or-rd"][4],
    ]);

    const extPreset: VisualizationPreset = {
      kind: "extrusion",
      heightField: "height_m",
      heightScale: 2,
      baseField: "base_m",
      colorField: "stories",
      breaks: [3, 6, 10],
      palette: "yl-or-rd",
      opacity: 0.85,
    };
    const extLayers = buildVisualizationPreset("buildings", extPreset);
    expect(extLayers).toHaveLength(1);
    const ext = extLayers[0] as any;
    expect(ext.id).toBe("buildings-extrusion");
    expect(ext.type).toBe("fill-extrusion");
    expect(ext.paint["fill-extrusion-height"]).toEqual(["*", ["coalesce", ["to-number", ["get", "height_m"]], 0], 2]);
    expect(ext.paint["fill-extrusion-base"]).toEqual(["coalesce", ["to-number", ["get", "base_m"]], 0]);
    expect(ext.paint["fill-extrusion-opacity"]).toBe(0.85);
    expect(ext.paint["fill-extrusion-color"][0]).toBe("case");
  });

  it("supports luminous dark-mode plasma and cyan-glow palettes", () => {
    expect(resolvePalette("plasma")).toEqual(["#3b0f70", "#8c2981", "#de4968", "#fe9f6d", "#fcfdbf"]);
    expect(resolvePalette("cyan-glow")).toEqual(["#0e3a53", "#0d6e8a", "#14a3b8", "#38d9c0", "#b8fff0"]);
    expect(HONUA_PALETTES.plasma).toHaveLength(5);
    expect(HONUA_PALETTES["cyan-glow"]).toHaveLength(5);

    const plasmaChoro = buildVisualizationPreset("hex", {
      kind: "choropleth",
      field: "density",
      breaks: [10, 25, 50, 80],
      palette: "plasma",
    });
    const fill = plasmaChoro.find((l) => l.id === "hex-choropleth-fill") as any;
    expect(fill.paint["fill-color"][2][2]).toBe("#3b0f70");
    expect(fill.paint["fill-color"][2][10]).toBe("#fcfdbf");

    const cyanHeat = buildVisualizationPreset("signals", {
      kind: "heatmap",
      field: "score",
      palette: "cyan-glow",
    });
    const heat = cyanHeat[0] as any;
    expect(heat.paint["heatmap-color"]).toContain("#0e3a53");
    expect(heat.paint["heatmap-color"]).toContain("#14a3b8");
    expect(heat.paint["heatmap-color"]).toContain("#b8fff0");
  });

  it("supports paper basemap preset, editorial palettes, and widened palette typing across all presets", () => {
    const paper = resolveBasemapStyle("paper") as Record<string, any>;
    expect(paper.version).toBe(8);
    expect(paper.name).toBe("honua-paper");
    expect(paper.layers.some((l: any) => l.id === "paper-bg")).toBe(true);
    expect(paper.layers.some((l: any) => l.id === "paper-place-labels" && l.type === "symbol")).toBe(true);
    expect(paper.layers.some((l: any) => l["source-layer"] === "poi")).toBe(false);

    for (const name of ["ink-vermilion", "parchment-ochre", "marine-phosphor", "alpine-slate"] as const) {
      expect(resolvePalette(name)).toHaveLength(5);
    }

    // Widened palette typing: any named palette or custom hex array compiles cleanly on every preset
    const widened: VisualizationPreset[] = [
      { kind: "choropleth", field: "risk", palette: "ink-vermilion", breaks: [25, 50, 75] },
      { kind: "categorical", field: "category", palette: "parchment-ochre", categories: { A: "#111", B: "#222" } },
      { kind: "categorical", field: "category", categories: { A: "#c02a2a", B: "#0b6e8c" } },
      { kind: "proportional-symbol", field: "rainfall", palette: "marine-phosphor", minValue: 0, maxValue: 200 },
      { kind: "heatmap", field: "risk", palette: "alpine-slate" },
      { kind: "cluster", palette: ["#0d2638", "#1b8a8f", "#c2f5d8"] },
    ];
    for (const preset of widened) {
      const layers = buildVisualizationPreset("craft", preset);
      expect(layers.length).toBeGreaterThanOrEqual(1);
    }
    const choroCircle = buildVisualizationPreset("craft", widened[0]).find(
      (l) => l.id === "craft-choropleth-circle",
    ) as any;
    expect(choroCircle.paint["circle-radius"][0]).toBe("interpolate");
    expect(choroCircle.paint["circle-radius"][2]).toEqual(["zoom"]);
  });
});

describe("rows of a mounted map", () => {
  it("works out the classes and sizes of a mounted map again when it gets other rows", async () => {
    const mock = createMockMapLibre();
    await using honua = createHonua();
    const rowsWith = (values: readonly number[]) =>
      values.map((rainfall, id) => ({ ...SAMPLE_POINTS[0], id, properties: { rainfall } }));
    const mounted = await honua.mount({} as HTMLElement, {
      source: { id: "gauges", features: rowsWith([]) },
      maplibre: mock,
      visualization: { kind: "choropleth", field: "rainfall", palette: ["#111", "#222"] },
    });
    const color = () => mock.layers.get("gauges-choropleth-circle").paint["circle-color"][2];
    expect(color()).toBe("#222");
    mounted.setFeatures(rowsWith([1, 2, 3, 4]));
    expect(color()).toEqual(["step", ["to-number", ["get", "rainfall"]], "#111", 3, "#222"]);
    mounted.setFeatures(rowsWith([1_000, 2_000, 3_000, 4_000]));
    expect(color()).toEqual(["step", ["to-number", ["get", "rainfall"]], "#111", 3_000, "#222"]);

    mounted.setVisualization({ kind: "proportional-symbol", field: "rainfall" });
    const radius = () => JSON.stringify(mock.layers.get("gauges-prop-circle").paint["circle-radius"]);
    expect(radius()).toContain('["coalesce",["to-number",["get","rainfall"]],1000]');
    mounted.setFeatures(rowsWith([5, 25]));
    expect(radius()).toContain('["coalesce",["to-number",["get","rainfall"]],5]');
    await mounted.dispose();
  });

  it("takes rows for a layer that is still being added", async () => {
    const mock = createMockMapLibre();
    await using honua = createHonua();
    const mounted = await honua.mount({} as HTMLElement, { source: { id: "gauges", features: [] }, maplibre: mock });
    const wells = await honua.open({ id: "wells", features: SAMPLE_POINTS });
    const adding = mounted.addLayer(wells, { visualization: { kind: "choropleth", field: "rainfall" } });
    mounted.setFeatures([SAMPLE_POINTS[1]], "wells");
    await adding;
    const properties = expect.objectContaining(SAMPLE_POINTS[1].properties!);
    expect(mock.sources.get("wells").data.features).toEqual([{ ...SAMPLE_POINTS[1], properties }]);
    expect(mock.layers.has("wells-choropleth-circle")).toBe(true);
    await mounted.dispose();
  });
});

const inSteps = (first: number, step: number) => Array.from({ length: 50 }, (_, index) => first + index * step);

describe("class breaks", () => {
  const sizesOf = (values: readonly number[], breaks: readonly number[]) => {
    const classOf = (value: number) => breaks.filter((limit) => limit <= value).length;
    return [...breaks, 0].map((_, index) => values.filter((value) => classOf(value) === index).length);
  };

  it.each([
    ["years", inSteps(1975, 1)],
    ["prices", inSteps(1_250_000, 1)],
    ["moments", inSteps(Date.UTC(2026, 0, 1), 1_000)],
    ["fractions", inSteps(0.501, 0.0001)],
    ["negative numbers", inSteps(-10_049, 1)],
    ["tiny numbers", inSteps(3e-9, 1e-12)],
  ])("divide %s that are close together evenly", (_name, values) => {
    for (const method of ["quantile", "equal-interval", "jenks"] as const) {
      const sizes = sizesOf(values, classifyBreaks(values, method, 5));
      expect(sizes, method).toHaveLength(5);
      expect(Math.max(...sizes) - Math.min(...sizes), method).toBeLessThanOrEqual(2);
    }
  });

  it("are as short as the values allow", () => {
    expect(classifyBreaks([1_000, 2_000, 3_000, 90_000], "quantile", 2)).toEqual([3_000]);
    expect(classifyBreaks([0.123456, 0.2, 0.678912, 0.9], "equal-interval", 2)).toEqual([0.512]);
  });

  it("have no class without values at the bottom", () => {
    expect(classifyBreaks([0, 0, 0, 0, 0, 0, 1, 2], "quantile", 4)).toEqual([1]);
    expect(classifyBreaks([7, 7, 7], "quantile", 4)).toEqual([7]);
  });
});

describe("style of a mounted map", () => {
  it.each<VisualizationPreset>([
    { kind: "choropleth", field: "rainfall" },
    { kind: "choropleth", field: "rainfall", breaks: [50] },
    { kind: "cluster" },
  ])("leaves the paint that the app set when the rows change, with %o", async (visualization) => {
    const mock = createMockMapLibre();
    await using honua = createHonua();
    const source = { id: "gauges", features: SAMPLE_POINTS };
    const mounted = await honua.mount({} as HTMLElement, { source, maplibre: mock, visualization });
    const layer = [...mock.layers.values()].find(({ type }) => type === "circle");
    mounted.map.setPaintProperty?.(layer.id, "circle-stroke-width", 7);
    mounted.setFeatures([SAMPLE_POINTS[1]]);
    expect(layer.paint["circle-stroke-width"]).toBe(7);
    await mounted.dispose();
  });

  it("keeps the color of a category when the rows change", async () => {
    const mock = createMockMapLibre();
    await using honua = createHonua();
    const rowsOf = (zones: string) => [...zones].map((zone, id) => ({ ...SAMPLE_POINTS[0], id, properties: { zone } }));
    const mounted = await honua.mount({} as HTMLElement, {
      source: { id: "gauges", features: rowsOf("AAABB") },
      maplibre: mock,
      visualization: { kind: "categorical", field: "zone", palette: ["#111", "#222", "#333"] },
    });
    const color = () => JSON.stringify(mock.layers.get("gauges-categorical-circle").paint["circle-color"]);
    expect(color()).toContain('"A","#111","B","#222"');
    mounted.setFeatures(rowsOf("BBBBA"));
    expect(color()).toContain('"A","#111","B","#222"');
    mounted.setFeatures([]);
    mounted.setFeatures(rowsOf("CCCBB"));
    expect(color()).toContain('"B","#222","C","#333"');
    mounted.setVisualization({ kind: "categorical", field: "zone", palette: ["#111", "#222"], maxCategories: 2 });
    expect(color()).toContain('"C","#111","B","#222"');
    mounted.setFeatures(rowsOf("DDDBB"));
    expect(color()).toContain('"B","#222","D","#111"');
    await mounted.dispose();
  });
});

it("colors new rows in the layer that got another id because its own was taken", async () => {
  const mock = createMockMapLibre();
  const taken = { id: "gauges-choropleth-circle", type: "circle", paint: { "circle-color": "#123456" } };
  mock.layers.set(taken.id, taken);
  await using honua = createHonua();
  const mounted = await honua.mount({} as HTMLElement, {
    source: { id: "gauges", features: SAMPLE_POINTS },
    maplibre: mock,
    visualization: { kind: "choropleth", field: "rainfall" },
  });
  const color = () => JSON.stringify(mock.layers.get(`${taken.id}-2`).paint["circle-color"]);
  const before = color();
  mounted.setFeatures(SAMPLE_POINTS.map((row, index) => ({ ...row, properties: { rainfall: 1000 + index } })));
  expect(color()).not.toBe(before);
  expect(taken.paint["circle-color"]).toBe("#123456");
  await mounted.dispose();
});

describe("handlers of a mounted map", () => {
  it.each<[string, (map: MountedMap) => unknown]>([
    ["features of the app", (map) => map.setFeatures(SAMPLE_POINTS)],
    ["a filter", (map) => map.setFilter(null)],
    [
      "a visualization",
      async (map) => {
        await map.setFilter(null);
        map.setVisualization({ kind: "categorical", field: "category" });
      },
    ],
  ])("handles a click once after the app has changed the style five times, with %s", async (_name, show) => {
    const mock = createMockMapLibre();
    await using honua = createHonua();
    const source = { id: "gauges", features: SAMPLE_POINTS };
    const mounted = await honua.mount({} as HTMLElement, { source, maplibre: mock });
    const counts = () => [...mock.handlers].filter(([key, { size }]) => key.includes(":") && size);
    const once = counts().length;
    expect(once).toBeGreaterThan(0);
    for (let change = 0; change < 5; change += 1) {
      mock.sources.clear();
      mock.layers.clear();
      await show(mounted);
    }
    expect(counts()).toHaveLength(once);
    expect(counts().every(([, { size }]) => size === 1)).toBe(true);
    await mounted.dispose();
    expect(counts()).toEqual([]);
  });
});

it("draws the latest rows once the style that the app has set is ready", async () => {
  const mock = createMockMapLibre();
  let style: object | undefined = { layers: [] };
  class RestylingMap extends mock.Map {
    getStyle = () => style;
    loaded = () => Boolean(style);
    isStyleLoaded = () => Boolean(style);
  }
  await using honua = createHonua();
  const source = { id: "gauges", features: SAMPLE_POINTS };
  const mounted = await honua.mount({} as HTMLElement, { source, maplibre: { Map: RestylingMap } });
  mock.sources.clear();
  mock.layers.clear();
  style = undefined;
  mounted.setFeatures(SAMPLE_POINTS);
  mounted.setFeatures(SAMPLE_POINTS.slice(1));
  expect(mock.sources.size).toBe(0);
  style = { layers: [] };
  for (const ready of mock.handlers.get("style.load")!) ready();
  await vi.waitFor(() => expect(mock.layers.size).toBeGreaterThan(0));
  expect(mock.sources.get("gauges").data.features).toHaveLength(1);
  await mounted.dispose();
});

it("reads each row a fixed number of times when the field of a choropleth has no numbers", () => {
  const read = vi.fn(() => null);
  const rows = Array.from({ length: 200 }, (_, id): QueryFeature => {
    const properties = Object.defineProperty({}, "v", { get: read });
    return { type: "Feature", id, geometry: null, properties };
  });
  const viz = fitPresetToRows({ kind: "choropleth", field: "v" } as const, rows);
  for (const row of rows) resolveFeatureFillColor(row, rows, { viz });
  expect(read.mock.calls.length).toBeLessThan(rows.length * 5);
});
