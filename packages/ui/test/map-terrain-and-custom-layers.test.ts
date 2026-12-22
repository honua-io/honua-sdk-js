// @vitest-environment jsdom
import {
  type HonuaExplorationElement,
  type HonuaMapElement,
  type MapLibreLike,
  defineHonuaElements,
  escapeHtml,
  registerHonuaSource,
  unregisterHonuaSource,
} from "@honua/ui";
import type { Feature, Point } from "geojson";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const flush = () => new Promise((r) => setTimeout(r, 0));

const SAMPLE: Feature<Point>[] = [
  { type: "Feature", id: "p-1", geometry: { type: "Point", coordinates: [-156.45, 20.82] }, properties: { name: "A" } },
];

function createMockMap(opts?: { supportTerrain?: boolean; supportSky?: boolean }) {
  const sources = new Map<string, Record<string, unknown>>();
  const layers = new Map<string, Record<string, unknown>>();
  const setTerrain = opts?.supportTerrain === false ? undefined : vi.fn();
  const setSky = opts?.supportSky === false ? undefined : vi.fn();
  const setStyle = vi.fn();
  const addSource = vi.fn((id: string, spec: Record<string, unknown>) => {
    sources.set(id, { ...spec, setData: vi.fn() });
  });
  const addLayer = vi.fn((spec: Record<string, unknown>) => {
    layers.set(String(spec.id), spec);
  });
  const map: MapLibreLike = {
    getStyle: () => ({ layers: [{ id: "place-labels", type: "symbol", layout: { "text-field": ["get", "name"] } }] }),
    getSource: (id) => sources.get(id) as ReturnType<NonNullable<MapLibreLike["getSource"]>>,
    addSource,
    removeSource: (id) => {
      sources.delete(id);
    },
    getLayer: (id) => layers.get(id),
    addLayer,
    removeLayer: (id) => {
      layers.delete(id);
    },
    setLayoutProperty: vi.fn(),
    setPaintProperty: vi.fn(),
    setStyle,
    setProjection: vi.fn(),
    ...(setTerrain ? { setTerrain } : {}),
    ...(setSky ? { setSky } : {}),
    fitBounds: vi.fn(),
    on: vi.fn(),
    remove: vi.fn(),
  };
  return { map, sources, layers, setTerrain, setSky, setStyle, addSource, addLayer };
}

beforeEach(() => {
  defineHonuaElements();
  registerHonuaSource("terrain-src", { features: SAMPLE });
});

afterEach(() => {
  document.body.innerHTML = "";
  unregisterHonuaSource("terrain-src");
  vi.restoreAllMocks();
});

async function mountMockGlMap(
  html: string,
  basemap: string,
  opts?: { supportTerrain?: boolean; supportSky?: boolean },
) {
  document.body.innerHTML = html;
  await flush();
  const exp = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
  const mapEl = document.querySelector<HonuaMapElement>("#m")!;
  const mock = createMockMap(opts);
  Object.assign(mapEl as unknown as Record<string, unknown>, {
    svgMode: false,
    ready: false,
    iLd: true,
    lBm: basemap,
    ml: mock.map,
  });
  const triggerStyleLoad = () => (mapEl as unknown as { onStyle(): void }).onStyle();
  return { exp, mapEl, mock, triggerStyleLoad };
}

describe("<honua-map> escapeHtml export and terrain TileJSON guards", () => {
  it("re-exports escapeHtml from @honua/ui", () => {
    expect(escapeHtml(`<script>"x"&'y'</script>`)).toBe("&lt;script&gt;&quot;x&quot;&amp;&#39;y&#39;&lt;/script&gt;");
  });

  it("supports custom TileJSON terrain URL and safely guards older MapLibre mocks without setTerrain/setSky", async () => {
    const html = `<honua-exploration source="terrain-src"><honua-map id="m" terrain="https://dem.example.com/tiles.json" sky></honua-map></honua-exploration>`;
    const { mock, triggerStyleLoad } = await mountMockGlMap(html, "daylight", {
      supportTerrain: false,
      supportSky: false,
    });

    expect(() => triggerStyleLoad()).not.toThrow();
    expect(mock.sources.get("honua-terrain-dem")).toMatchObject({
      type: "raster-dem",
      url: "https://dem.example.com/tiles.json",
    });
  });
});

function assertStyleCount(mock: ReturnType<typeof createMockMap>, customHook: ReturnType<typeof vi.fn>, count: number) {
  expect(mock.sources.has("honua-terrain-dem")).toBe(true);
  expect(mock.setTerrain).toHaveBeenCalledTimes(count);
  expect(mock.setSky).toHaveBeenCalledTimes(count);
  expect(customHook).toHaveBeenCalledTimes(count);
  expect(mock.sources.has("custom-src")).toBe(true);
}

describe("<honua-map> 3D terrain, sky, and custom layer re-attachment", () => {
  it("omits rows without geometry from MapLibre while retaining the original row indices", async () => {
    const { exp, mock, triggerStyleLoad } = await mountMockGlMap(
      '<honua-exploration><honua-map id="m"></honua-map></honua-exploration>',
      "daylight",
    );
    exp.setFeatures([
      { type: "Feature", geometry: null, properties: {} },
      { type: "Feature", geometry: SAMPLE[0].geometry, properties: {} },
    ]);
    const features = exp.context.getSnapshot().allFeatures;
    exp.context.registerLayer({
      id: "other",
      label: "Other",
      kind: "overlay",
      visible: true,
      interactive: true,
      features,
    });
    await flush();
    triggerStyleLoad();
    expect(features).toHaveLength(2);
    expect(mock.sources.get("honua-primary")?.data).toMatchObject({
      features: [{ properties: { __honuaId: "feature-1" } }],
    });
    expect(mock.sources.get("honua-ctx-other")?.data).toMatchObject({
      features: [{ properties: { __honuaLayerIndex: 1 } }],
    });
  });

  it("applies raster-dem terrain, sky, and hillshade on style.load and re-applies across basemap switches", async () => {
    const html = `<honua-exploration source="terrain-src"><honua-map id="m" basemap="terrain" terrain terrain-exaggeration="1.5" sky></honua-map></honua-exploration>`;
    const { exp, mapEl, mock, triggerStyleLoad } = await mountMockGlMap(html, "terrain");
    const styleReadyEvents: CustomEvent[] = [];
    document.body.addEventListener("honua-style-ready", (ev) => styleReadyEvents.push(ev as CustomEvent));

    const cleanup = vi.fn();
    const customHook = vi.fn((m: MapLibreLike) => {
      m.addSource?.("custom-src", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      return cleanup;
    });
    const unreg = mapEl.registerCustomLayers(customHook);

    triggerStyleLoad();
    expect(mock.sources.get("honua-terrain-dem")).toMatchObject({ type: "raster-dem", encoding: "terrarium" });
    expect(mock.layers.has("honua-terrain-hillshade")).toBe(true);
    expect(mock.setTerrain).toHaveBeenCalledWith({ source: "honua-terrain-dem", exaggeration: 1.5 });
    assertStyleCount(mock, customHook, 1);
    expect(styleReadyEvents).toHaveLength(1);

    exp.context.setBasemap("dark");
    await flush();
    expect(mock.setStyle).toHaveBeenCalled();
    expect(cleanup).toHaveBeenCalledTimes(1);
    mock.sources.clear();
    mock.layers.clear();
    triggerStyleLoad();
    assertStyleCount(mock, customHook, 2);
    expect(styleReadyEvents[1].detail).toMatchObject({ basemap: "dark" });

    unreg();
    expect(cleanup).toHaveBeenCalledTimes(2);
    triggerStyleLoad();
    expect(customHook).toHaveBeenCalledTimes(2);
  });
});
