// @vitest-environment jsdom
import { DEFAULT_NULL_COLOR_DARK } from "@honua/sdk/cartography";
import { captureMapSnapshot } from "@honua/sdk/map-snapshot";
import {
  ExplorationContext,
  defineHonuaElements,
  ensureHonuaTheme,
  registerHonuaSource,
  unregisterHonuaSource,
} from "@honua/ui";
import type { HonuaExplorationElement, HonuaLegendElement, HonuaStoryElement } from "@honua/ui";
import type { Feature } from "geojson";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { MapGlLayerManager } from "../src/elements/map-gl-layers.js";

const SAMPLE_ROWS: Feature[] = [
  {
    type: "Feature",
    id: 1,
    geometry: { type: "Point", coordinates: [-156.5, 20.8] },
    properties: { zone: "A", risk: null, code: "007" },
  },
  {
    type: "Feature",
    id: 2,
    geometry: { type: "Point", coordinates: [-156.4, 20.85] },
    properties: { zone: "B", risk: 40, code: "008" },
  },
];

beforeAll(() => {
  ensureHonuaTheme();
  defineHonuaElements();
}, 15_000);

afterEach(() => {
  document.body.innerHTML = "";
  unregisterHonuaSource("mrl-empty");
  unregisterHonuaSource("mrl-rows");
  vi.restoreAllMocks();
});

describe("#3232 theme in legend, image, and style exports", () => {
  it("uses dark null color in legend and dark background in snapshot when page theme is dark", async () => {
    registerHonuaSource("mrl-rows", { features: SAMPLE_ROWS });
    document.body.innerHTML = `
      <honua-exploration source="mrl-rows" theme="dark">
        <honua-legend id="leg"></honua-legend>
        <honua-map id="map"></honua-map>
      </honua-exploration>
    `;
    const exp = document.querySelector("honua-exploration") as HonuaExplorationElement;
    const leg = document.querySelector("#leg") as HonuaLegendElement;
    const mapEl = document.querySelector("#map")!;
    await Promise.resolve();
    await Promise.resolve();

    exp.context.setVisualization({ kind: "choropleth", field: "risk", breaks: [25, 75], palette: "blues" });
    await Promise.resolve();
    await Promise.resolve();

    const swatch = leg.querySelector<HTMLElement>('[data-legend-nodata="true"] .honua-swatch-nodata');
    expect(swatch?.getAttribute("style")?.toLowerCase() ?? "").toContain(DEFAULT_NULL_COLOR_DARK.toLowerCase());

    const fillStyles: string[] = [];
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      fillText: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      scale: vi.fn(),
      measureText: () => ({ width: 20 }),
      set fillStyle(v: string) {
        fillStyles.push(v);
      },
      get fillStyle() {
        return fillStyles.at(-1) ?? "";
      },
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,AAAA");
    captureMapSnapshot(mapEl, { snapshot: exp.context.getSnapshot() });
    expect(fillStyles[0]).toBe("#0f1b26");
  });
});

describe("#3232 chart colors for constructor presets and Other overflow", () => {
  it("uses preset colors when visualization is passed to constructor without colorField", () => {
    const cx = new ExplorationContext({
      features: SAMPLE_ROWS,
      visualization: { kind: "categorical", field: "zone", categories: { A: "#112233", B: "#445566" } },
    });
    const { groups } = cx.readGroups("zone", "count");
    expect(groups.find((g) => g.category === "A")?.color).toBe("#112233");
    expect(groups.find((g) => g.category === "B")?.color).toBe("#445566");
  });

  it("gives overflow categories the preset otherColor so chart matches map Other class", () => {
    const rows: Feature[] = [
      ...Array.from({ length: 3 }, (_, i) => ({
        type: "Feature" as const,
        id: 100 + i,
        geometry: null,
        properties: { zone: "Z1" },
      })),
      ...Array.from({ length: 2 }, (_, i) => ({
        type: "Feature" as const,
        id: 200 + i,
        geometry: null,
        properties: { zone: "Z2" },
      })),
      ...Array.from({ length: 9 }, (_, i) => ({
        type: "Feature" as const,
        id: i + 1,
        geometry: null,
        properties: { zone: `Z${i + 3}` },
      })),
    ];
    const cx = new ExplorationContext({
      features: rows,
      colorField: "zone",
      visualization: { kind: "categorical", field: "zone", maxCategories: 2, otherColor: "#777777" },
    });
    const { groups } = cx.readGroups("zone", "count");
    const overflow = groups.filter((g) => g.category !== "Z1" && g.category !== "Z2");
    expect(overflow.every((g) => g.color === "#777777")).toBe(true);
  });
});

describe("#3232 basemap late sprite failure does not blank new basemap", () => {
  it("ignores sprite errors while switching basemap style", async () => {
    const handlers = new Map<string, (ev?: any) => void>();
    const setStyle = vi.fn();
    class FakeMap {
      on(name: string, fn: any) {
        handlers.set(name, fn);
      }
      setStyle = setStyle;
      fitBounds = vi.fn();
      addControl = vi.fn();
      getCanvas = () => ({ style: {} });
      getCenter = () => ({ lng: 0, lat: 0 });
      getZoom = () => 1;
      getPitch = () => 0;
      getBearing = () => 0;
      getBounds = () => ({
        getSouthWest: () => ({ lng: -1, lat: -1 }),
        getNorthEast: () => ({ lng: 1, lat: 1 }),
      });
      getStyle = () => ({ layers: [] });
      remove = vi.fn();
    }
    vi.doMock("maplibre-gl", () => ({ default: { Map: FakeMap }, Map: FakeMap }));
    const { getMapGl: loadGetMapGl } = await import("../src/elements/map-gl.js");
    const host: any = {
      isConnected: true,
      ready: false,
      svgMode: false,
      lBm: "dark",
      glDom: { cv: document.createElement("div"), tt: null, pp: null },
      ga: () => null,
      gn: () => null,
      followsSlice: () => false,
      emit: vi.fn(),
      glBridge: {
        bmK: () => "dark",
        gViz: () => null,
        ghosts: () => [],
        safePad: () => 24,
        toSvg: vi.fn(),
        uStat: vi.fn(),
        onPt: vi.fn(),
        onDbl: vi.fn(),
      },
      onStyle: () => {
        host.ready = true;
      },
    };
    const ctrl = loadGetMapGl(host);
    const ok = await ctrl.init({
      container: host.glDom.cv,
      basemap: "dark",
      center: [0, 0],
      zoom: 1,
      pitch: 0,
      bearing: 0,
      scaleUnit: "metric",
      isStale: () => false,
    });
    expect(ok).toBe(true);
    handlers.get("error")?.({ error: new Error("Failed to fetch https://old.example/sprite.json") });
    expect(setStyle).not.toHaveBeenCalled();
    vi.doUnmock("maplibre-gl");
  });
});

describe("#3232 map element distinguishes ids 12 and '12'", () => {
  it("preserves numeric vs string feature ids when picking from map events", () => {
    const numRow: Feature = {
      type: "Feature",
      id: 12,
      geometry: { type: "Point", coordinates: [0, 0] },
      properties: { label: "num" },
    };
    const strRow: Feature = {
      type: "Feature",
      id: "12",
      geometry: { type: "Point", coordinates: [1, 1] },
      properties: { label: "str" },
    };
    const handlers = new Map<string, (ev?: any) => void>();
    const map = {
      getSource: vi.fn(() => undefined),
      addSource: vi.fn(),
      getLayer: vi.fn(() => undefined),
      addLayer: vi.fn(),
      removeLayer: vi.fn(),
      getStyle: vi.fn(() => ({ layers: [] })),
      on: (type: string, _layers: unknown, fn: (ev?: any) => void) => handlers.set(type, fn),
    };
    const selected: Feature[] = [];
    const host: any = {
      ml: map,
      ready: true,
      cx: null,
      glDom: { cv: null, tt: null, pp: null },
      ga: () => null,
      gn: () => null,
      followsSlice: () => true,
      glBridge: {
        bmK: () => "daylight",
        gViz: () => null,
        ghosts: () => [],
        fid: (f: Feature) => String(f.id),
        dPt: () => [],
        dGeom: () => null,
        noCk: () => false,
        sn: () => ({ features: [numRow, strRow] }),
        onSel: (f: Feature) => selected.push(f),
      },
    };
    const mgr = new MapGlLayerManager(host);
    mgr.syncLayers({
      layers: [],
      allFeatures: [numRow, strRow],
      features: [numRow, strRow],
      categoryColors: {},
      colorField: null,
      selectedFeatureId: null,
      swipe: null,
    } as any);

    handlers.get("click")?.({ features: [{ properties: { __honuaId: "12", __honuaGhost: 0 } }] });
    handlers.get("click")?.({ features: [{ properties: { __honuaId: 12, __honuaGhost: 0 } }] });
    expect(selected.map((f) => f.properties?.label)).toEqual(["str", "num"]);
  });
});

describe("#3232 story field learning and moving between dashboards", () => {
  it("does not finalize empty fields or coerce unquoted code strings to numbers before fields arrive", async () => {
    registerHonuaSource("mrl-empty", { features: [], fields: [] });
    document.body.innerHTML = `
      <honua-exploration source="mrl-empty">
        <honua-story id="st" mode="manual">
          <honua-story-step title="One" filter="code = 007"></honua-story-step>
        </honua-story>
      </honua-exploration>
    `;
    const exp = document.querySelector("honua-exploration") as HonuaExplorationElement;
    await Promise.resolve();
    await Promise.resolve();
    expect(exp.context.getSnapshot().filterClauses.story).toBeUndefined();
  });

  it("forgets previous dashboard field types when moved to a new exploration", async () => {
    registerHonuaSource("mrl-rows", {
      features: [{ type: "Feature", id: 1, geometry: null, properties: { code: 7 } }],
      fields: [{ name: "code", type: "number" }],
    });
    document.body.innerHTML = `
      <honua-exploration id="e1" source="mrl-rows">
        <honua-story id="st" mode="manual">
          <honua-story-step title="One" filter="code = 007"></honua-story-step>
        </honua-story>
      </honua-exploration>
      <honua-exploration id="e2"></honua-exploration>
    `;
    await Promise.resolve();
    await Promise.resolve();
    const st = document.querySelector("#st") as HonuaStoryElement;
    const e2 = document.querySelector("#e2") as HonuaExplorationElement;
    e2.appendChild(st);
    e2.context.setFeatures([{ type: "Feature", id: 1, geometry: null, properties: { code: "007" } }], {
      sourceId: "mrl-rows",
      fields: [{ name: "code", type: "string" }],
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(e2.context.getSnapshot().filterClauses.story?.expr).toEqual({ op: "eq", field: "code", value: "007" });
  });
});

describe("#3232 MapGlLayerManager.reset", () => {
  it("clears cached viz/order keys so syncLayers rebuilds primary layers after reset", () => {
    const addSource = vi.fn();
    const addLayer = vi.fn();
    const setData = vi.fn();
    const map = {
      getSource: vi.fn((id: string) => (id === "honua-primary" ? { setData } : undefined)),
      addSource,
      getLayer: vi.fn(() => undefined),
      addLayer,
      removeLayer: vi.fn(),
      getStyle: vi.fn(() => ({ layers: [] })),
    };
    const host: any = {
      ml: map,
      ready: true,
      cx: null,
      glDom: { cv: null, tt: null, pp: null },
      ga: () => null,
      gn: () => null,
      followsSlice: () => true,
      glBridge: {
        bmK: () => "daylight",
        gViz: () => null,
        ghosts: () => [],
        fid: (f: Feature) => String(f.id),
        dPt: () => [],
        dGeom: () => null,
      },
    };
    const mgr = new MapGlLayerManager(host);
    const snap: any = {
      layers: [],
      allFeatures: SAMPLE_ROWS,
      features: SAMPLE_ROWS,
      categoryColors: {},
      colorField: null,
      selectedFeatureId: null,
      swipe: null,
    };
    mgr.syncLayers(snap);
    const callsAfterFirst = addLayer.mock.calls.length;
    expect(callsAfterFirst).toBeGreaterThan(0);

    // Without reset, same vizKey only calls setData.
    mgr.syncLayers(snap);
    expect(addLayer.mock.calls.length).toBe(callsAfterFirst);

    // After reset, syncLayers rebuilds primary layers even though source exists.
    mgr.reset();
    mgr.syncLayers(snap);
    expect(addLayer.mock.calls.length).toBeGreaterThan(callsAfterFirst);
  });
});
