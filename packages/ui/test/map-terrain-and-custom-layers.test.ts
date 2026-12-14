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

describe("<honua-map> 3D terrain, sky, custom layers, and escapeHtml export", () => {
  it("re-exports escapeHtml from @honua/ui", () => {
    expect(escapeHtml(`<script>"x"&'y'</script>`)).toBe("&lt;script&gt;&quot;x&quot;&amp;&#39;y&#39;&lt;/script&gt;");
  });

  it("applies raster-dem terrain, sky, and hillshade on style.load and re-applies across basemap switches", async () => {
    document.body.innerHTML = `<honua-exploration source="terrain-src"><honua-map id="m" basemap="terrain" terrain terrain-exaggeration="1.5" sky></honua-map></honua-exploration>`;
    await flush();
    const exp = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
    const mapEl = document.querySelector<HonuaMapElement>("#m")!;
    const mock = createMockMap();
    Object.assign(mapEl as unknown as Record<string, unknown>, {
      svgMode: false,
      ready: false,
      iLd: true,
      lBm: "terrain",
      ml: mock.map,
    });

    const styleReadyEvents: CustomEvent[] = [];
    document.body.addEventListener("honua-style-ready", (ev) => styleReadyEvents.push(ev as CustomEvent));

    const cleanup = vi.fn();
    const customHook = vi.fn((m: MapLibreLike) => {
      m.addSource?.("custom-src", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      return cleanup;
    });
    const unreg = mapEl.registerCustomLayers(customHook);

    // Initial style.load
    (mapEl as unknown as { onStyle(): void }).onStyle();

    expect(mock.sources.get("honua-terrain-dem")).toMatchObject({
      type: "raster-dem",
      encoding: "terrarium",
    });
    expect(mock.layers.has("honua-terrain-hillshade")).toBe(true);
    expect(mock.setTerrain).toHaveBeenCalledWith({ source: "honua-terrain-dem", exaggeration: 1.5 });
    expect(mock.setSky).toHaveBeenCalledTimes(1);
    expect(customHook).toHaveBeenCalledTimes(1);
    expect(mock.sources.has("custom-src")).toBe(true);
    expect(styleReadyEvents).toHaveLength(1);

    // Basemap switch wipes style sources/layers and fires style.load again
    exp.context.setBasemap("dark");
    await flush();
    expect(mock.setStyle).toHaveBeenCalled();
    expect(cleanup).toHaveBeenCalledTimes(1);
    mock.sources.clear();
    mock.layers.clear();
    (mapEl as unknown as { onStyle(): void }).onStyle();

    expect(mock.sources.has("honua-terrain-dem")).toBe(true);
    expect(mock.setTerrain).toHaveBeenCalledTimes(2);
    expect(mock.setSky).toHaveBeenCalledTimes(2);
    expect(customHook).toHaveBeenCalledTimes(2);
    expect(mock.sources.has("custom-src")).toBe(true);
    expect(styleReadyEvents).toHaveLength(2);
    expect(styleReadyEvents[1].detail).toMatchObject({ basemap: "dark" });

    // Unregister runs cleanup and stops future re-attachments
    unreg();
    expect(cleanup).toHaveBeenCalledTimes(2);
    (mapEl as unknown as { onStyle(): void }).onStyle();
    expect(customHook).toHaveBeenCalledTimes(2);
  });

  it("supports custom TileJSON terrain URL and safely guards older MapLibre mocks without setTerrain/setSky", async () => {
    document.body.innerHTML = `<honua-exploration source="terrain-src"><honua-map id="m" terrain="https://dem.example.com/tiles.json" sky></honua-map></honua-exploration>`;
    await flush();
    const mapEl = document.querySelector<HonuaMapElement>("#m")!;
    const mock = createMockMap({ supportTerrain: false, supportSky: false });
    Object.assign(mapEl as unknown as Record<string, unknown>, {
      svgMode: false,
      ready: false,
      iLd: true,
      lBm: "daylight",
      ml: mock.map,
    });

    expect(() => (mapEl as unknown as { onStyle(): void }).onStyle()).not.toThrow();
    expect(mock.sources.get("honua-terrain-dem")).toMatchObject({
      type: "raster-dem",
      url: "https://dem.example.com/tiles.json",
    });
  });
});
