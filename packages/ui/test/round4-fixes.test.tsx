// @vitest-environment jsdom
import { createHonua } from "@honua/sdk";
import type { VisualizationPreset } from "@honua/sdk";
import {
  type HonuaExplorationElement,
  type HonuaMapElement,
  createExplorationContext,
  defineHonuaElements,
  registerHonuaSource,
  unregisterHonuaSource,
} from "@honua/ui";
import { ExplorationProvider, useExploration, useFilters, useSelection } from "@honua/ui/react";
import type { Feature, Polygon } from "geojson";
import { act, useRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildVisualizationPreset } from "../../sdk/src/style.js";

const POLY = (lng: number, lat: number, d = 0.01): Polygon => ({
  type: "Polygon",
  coordinates: [
    [
      [lng, lat],
      [lng + d, lat],
      [lng + d, lat + d],
      [lng, lat + d],
      [lng, lat],
    ],
  ],
});

const SAMPLE_BUILDINGS: Feature<Polygon, Record<string, unknown>>[] = [
  {
    type: "Feature",
    id: "b-1",
    geometry: POLY(-156.5, 20.8),
    properties: { name: "Civic Center", zone: "Civic", height_m: 45, risk_2015: 25, risk_2025: 62 },
  },
  {
    type: "Feature",
    id: "b-2",
    geometry: POLY(-156.46, 20.86),
    properties: { name: "Harbor Plaza", zone: "Commercial", height_m: 32, risk_2015: 55, risk_2025: 84 },
  },
  {
    type: "Feature",
    id: "b-3",
    geometry: POLY(-156.68, 20.87),
    properties: { name: "West Wharf", zone: "Commercial", height_m: 18, risk_2015: 40, risk_2025: 90 },
  },
  {
    type: "Feature",
    id: "b-4",
    geometry: POLY(-156.45, 20.72),
    properties: { name: "South Depot", zone: "Industrial", height_m: 24, risk_2015: 15, risk_2025: 38 },
  },
];

async function flush(ms = 30): Promise<void> {
  await Promise.resolve();
  await new Promise((r) => setTimeout(r, ms));
}

function createMockMapLibre() {
  const listeners = new Map<string, Array<(ev?: any) => void>>();
  const sources = new Map<string, { data: any; setData: (d: any) => void }>();
  const layers = new Map<string, any>();
  let center = { lng: -156.45, lat: 20.82 };
  let zoom = 10;
  let pitch = 0;
  let bearing = 0;

  const emit = (ev: string, payload?: any) => {
    for (const fn of listeners.get(ev) ?? []) fn(payload);
  };

  const map: any = {
    flyTo: vi.fn((opts: any) => {
      if (opts.center) center = { lng: opts.center[0], lat: opts.center[1] };
      if (opts.zoom !== undefined) zoom = opts.zoom;
      if (opts.pitch !== undefined) pitch = opts.pitch;
      if (opts.bearing !== undefined) bearing = opts.bearing;
    }),
    jumpTo: vi.fn((opts: any) => {
      if (opts.center) center = { lng: opts.center[0], lat: opts.center[1] };
      if (opts.zoom !== undefined) zoom = opts.zoom;
      if (opts.pitch !== undefined) pitch = opts.pitch;
      if (opts.bearing !== undefined) bearing = opts.bearing;
      emit("move");
      emit("moveend");
    }),
    easeTo: vi.fn(),
    fitBounds: vi.fn(),
    getCenter: () => center,
    getZoom: () => zoom,
    getPitch: () => pitch,
    getBearing: () => bearing,
    getBounds: () => ({
      getSouthWest: () => ({ lng: center.lng - 0.1, lat: center.lat - 0.1 }),
      getNorthEast: () => ({ lng: center.lng + 0.1, lat: center.lat + 0.1 }),
    }),
    getStyle: () => ({ layers: [...layers.values()] }),
    getSource: (id: string) => sources.get(id),
    addSource: (id: string, spec: any) => {
      const entry = {
        data: spec.data,
        setData(d: any) {
          entry.data = d;
        },
      };
      sources.set(id, entry);
    },
    removeSource: (id: string) => sources.delete(id),
    getLayer: (id: string) => layers.get(id),
    addLayer: (spec: any) => layers.set(spec.id, spec),
    removeLayer: (id: string) => layers.delete(id),
    setPaintProperty: vi.fn(),
    setLayoutProperty: vi.fn(),
    getCanvas: () => ({ style: { cursor: "" } }),
    on: (ev: string, a: any, b?: any) => {
      const key = typeof a === "string" ? `${ev}:${a}` : ev;
      const fn = typeof a === "function" ? a : b;
      const arr = listeners.get(key) ?? [];
      arr.push(fn);
      listeners.set(key, arr);
    },
    once: (ev: string, fn: any) => map.on(ev, fn),
    loaded: () => true,
    isStyleLoaded: () => true,
    remove: vi.fn(),
    __emit: emit,
    __sources: sources,
    __layers: layers,
  };
  return map;
}

describe("Round 4 SDK/UI/React fixes (all 6 items)", () => {
  beforeEach(() => {
    defineHonuaElements();
    document.body.innerHTML = "";
    window.history.replaceState(null, "", "/");
  });

  afterEach(() => {
    document.body.innerHTML = "";
    unregisterHonuaSource("r4-buildings");
    window.history.replaceState(null, "", "/");
  });

  it("1. resolves string source property setter (React 19 JSX) via registry or URL without throwing", async () => {
    registerHonuaSource("r4-buildings", { features: SAMPLE_BUILDINGS, colorField: "zone" });

    // React 19 sets `el.source = "r4-buildings"` before/after mounting
    const el = document.createElement("honua-exploration") as HonuaExplorationElement;
    el.source = "r4-buildings";
    document.body.appendChild(el);
    await flush();

    expect(el.getAttribute("source")).toBe("r4-buildings");
    expect(el.source).toBe("r4-buildings");
    expect(el.context.getSnapshot().features).toHaveLength(4);
    expect(el.context.getSnapshot().sourceId).toBe("r4-buildings");

    // URL string setter opens via createHonua().open(url)
    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "application/geo+json" }),
      json: async () => ({ type: "FeatureCollection", features: SAMPLE_BUILDINGS.slice(0, 2) }),
    })) as unknown as typeof fetch;
    try {
      const urlEl = document.createElement("honua-exploration") as HonuaExplorationElement;
      document.body.appendChild(urlEl);
      urlEl.source = "https://example.test/buildings.geojson";
      await flush(50);
      expect(urlEl.getAttribute("source")).toBe("https://example.test/buildings.geojson");
      expect(urlEl.context.getSnapshot().features).toHaveLength(2);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("2. dims unmatched features, updates map footer pill on draw filter, and suppresses popup during/after draw dblclick", async () => {
    registerHonuaSource("r4-buildings", { features: SAMPLE_BUILDINGS, colorField: "zone" });

    document.body.innerHTML = `
      <honua-exploration source="r4-buildings">
        <honua-map id="draw-map" draw-mode="both" filter-mode="dim" popup-fields="name,zone"></honua-map>
      </honua-exploration>
    `;
    const exp = document.querySelector("honua-exploration") as HonuaExplorationElement;
    const mapEl = document.querySelector("#draw-map") as HonuaMapElement;
    await flush();

    expect(mapEl.querySelector(".honua-map-status")?.textContent).toContain("4 / 4 features");

    // Draw polygon covering ONLY b-2 (-156.46, 20.86)
    mapEl.setDrawGeometry({
      type: "Polygon",
      coordinates: [
        [
          [-156.47, 20.85],
          [-156.44, 20.85],
          [-156.44, 20.88],
          [-156.47, 20.88],
          [-156.47, 20.85],
        ],
      ],
    });
    await flush();

    // Footer pill immediately reflects filtered active/total count (not stuck at 4 / 4)
    expect(mapEl.querySelector(".honua-map-status")?.textContent).toContain("1 / 4 features");
    expect(mapEl.querySelector(".honua-map-status")?.textContent).toContain("1 active filter");
    // Unmatched 3 features render as dimmed ghosts (0.16 opacity)
    const ghosts = mapEl.querySelectorAll('[data-ghost="true"]');
    expect(ghosts).toHaveLength(3);
    expect(ghosts[0].getAttribute("fill-opacity")).toBe("0.16");

    // Clear draw restores all 4 features and removes ghosts
    mapEl.clearDraw();
    await flush();
    expect(mapEl.querySelector(".honua-map-status")?.textContent).toContain("4 / 4 features");
    expect(mapEl.querySelectorAll('[data-ghost="true"]')).toHaveLength(0);

    // Start polygon draw tool -> clicks on features must NOT open popup
    mapEl.querySelector<HTMLButtonElement>('[data-draw-tool="polygon"]')?.click();
    await flush();
    const svgEl = mapEl.querySelector("svg")!;
    vi.spyOn(svgEl, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 800,
      height: 520,
      right: 800,
      bottom: 520,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    const featPath = mapEl.querySelector<SVGElement>('[data-feature-id="b-1"]');
    expect(featPath).not.toBeNull();
    featPath?.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 200, clientY: 200 }));
    // Re-query after commitDraw re-renders SVG
    const svg2 = mapEl.querySelector("svg")!;
    vi.spyOn(svg2, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 800,
      height: 520,
      right: 800,
      bottom: 520,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    mapEl
      .querySelector<SVGElement>('[data-feature-id="b-1"]')
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 300, clientY: 260 }));
    await flush();
    expect(exp.context.getSnapshot().selectedFeature).toBeNull();
    expect(mapEl.querySelector<HTMLElement>(".honua-map-popup")?.hidden).toBe(true);

    // Finish via dblclick -> immediate trailing click within 250ms must STILL be suppressed
    mapEl.querySelector("svg")?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    mapEl
      .querySelector<SVGElement>('[data-feature-id="b-1"]')
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flush();
    expect(exp.context.getSnapshot().selectedFeature).toBeNull();
    expect(mapEl.querySelector<HTMLElement>(".honua-map-popup")?.hidden).toBe(true);

    // After cooldown (> 300ms), clicking a feature selects it and opens popup normally
    await flush(310);
    mapEl
      .querySelector<SVGElement>('[data-feature-id="b-1"]')
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flush();
    expect(exp.context.getSnapshot().selectedFeatureId).toBe("b-1");
    expect(mapEl.querySelector<HTMLElement>(".honua-map-popup")?.hidden).toBe(false);
  });

  it("3a. isolates per-map visualization when follow omits 'visualization' inside ONE <honua-exploration>", async () => {
    registerHonuaSource("r4-buildings", { features: SAMPLE_BUILDINGS, colorField: "zone" });

    document.body.innerHTML = `
      <honua-exploration source="r4-buildings">
        <honua-map id="m-left" preset="choropleth" field="risk_2015" palette="blues" publish="camera,extent" follow="camera,filters,basemap"></honua-map>
        <honua-map id="m-right" preset="extrusion" field="height_m" color-field="zone" palette="okabe-ito" publish="camera,extent" follow="camera,filters,basemap"></honua-map>
      </honua-exploration>
    `;
    const exp = document.querySelector("honua-exploration") as HonuaExplorationElement;
    const left = document.querySelector("#m-left") as HonuaMapElement;
    const right = document.querySelector("#m-right") as HonuaMapElement;
    await flush();

    // Shared context visualization remains untouched by isolated maps
    expect(exp.context.getSnapshot().visualization).toBeNull();
    expect(left.visualization?.kind).toBe("choropleth");
    expect(left.visualization?.kind === "choropleth" && left.visualization.field).toBe("risk_2015");
    expect(right.visualization?.kind).toBe("extrusion");
    expect(right.visualization?.kind === "extrusion" && right.visualization.colorField).toBe("zone");

    // Mutating shared visualization does NOT clobber isolated maps
    exp.context.setVisualization({ kind: "heatmap", field: "risk_2025" });
    await flush();
    expect(left.visualization?.kind).toBe("choropleth");
    expect(right.visualization?.kind).toBe("extrusion");

    // Mutating right map's preset attribute updates ONLY right map
    right.setAttribute("preset", "choropleth");
    right.setAttribute("field", "risk_2025");
    await flush();
    expect(left.visualization?.kind === "choropleth" && left.visualization.field).toBe("risk_2015");
    expect(right.visualization?.kind === "choropleth" && right.visualization.field).toBe("risk_2025");
  });

  it("3b. preserves animated flyTo across peer move frames until moveend and hydrates #cam= without overwrite", async () => {
    registerHonuaSource("r4-buildings", { features: SAMPLE_BUILDINGS });
    window.history.replaceState(null, "", "/#cam=-156.6800,20.8800,13.00,52,-25&basemap=terrain");

    document.body.innerHTML = `
      <honua-exploration source="r4-buildings" sync-url>
        <honua-map id="cam-a" center="-156.45,20.82" zoom="10" basemap="light" publish="camera" follow="camera,basemap"></honua-map>
        <honua-map id="cam-b" center="-156.45,20.82" zoom="10" basemap="light" publish="camera" follow="camera,basemap"></honua-map>
      </honua-exploration>
    `;
    const exp = document.querySelector("honua-exploration") as HonuaExplorationElement;
    const mapA = document.querySelector("#cam-a") as HonuaMapElement;
    const mapB = document.querySelector("#cam-b") as HonuaMapElement;
    await flush();

    // #cam= & #basemap= hydrated without being clobbered by <honua-map> defaults
    const snap0 = exp.context.getSnapshot();
    expect(snap0.basemap).toBe("terrain");
    expect(snap0.camera?.center).toEqual([-156.68, 20.88]);
    expect(snap0.camera?.zoom).toBe(13);
    expect(snap0.camera?.pitch).toBe(52);
    expect(snap0.camera?.bearing).toBe(-25);

    // Wire mock MapLibre instances to test animated flyTo peer guard directly
    const mockA = createMockMapLibre();
    const mockB = createMockMapLibre();
    (mapA as any).ml = mockA;
    (mapA as any).ready = true;
    (mapA as any).svgMode = false;
    (mapB as any).ml = mockB;
    (mapB as any).ready = true;
    (mapB as any).svgMode = false;

    mockA.on("move", () => (mapA as any).pubCam());
    mockA.on("moveend", () => {
      if ((mapA as any).startExtCam) return;
      const w = (mapA as any).extCam;
      if (w) (mapA as any).clearExtCam();
      if (!w) (mapA as any).pubCam();
    });
    mockB.on("move", () => (mapB as any).pubCam());
    mockB.on("moveend", () => {
      if ((mapB as any).startExtCam) return;
      const w = (mapB as any).extCam;
      if (w) (mapB as any).clearExtCam();
      if (!w) (mapB as any).pubCam();
    });

    // Trigger animated bookmark flyTo (duration: 600)
    exp.context.setCamera({ center: [-156.5, 20.85], zoom: 14, pitch: 45, duration: 600 });
    await flush();

    expect(mockA.flyTo).toHaveBeenCalledTimes(1);
    expect(mockB.flyTo).toHaveBeenCalledTimes(1);
    const seqDuringFlight = exp.context.getSnapshot().camera?.seq;

    // Simulate intermediate animation frames on Map A -> MUST NOT echo or call jumpTo on Map B
    mockA.__emit("move");
    mockA.__emit("move");
    await flush();
    expect(exp.context.getSnapshot().camera?.seq).toBe(seqDuringFlight);
    expect(mockB.jumpTo).not.toHaveBeenCalled();

    // Finish animation on both maps
    mockA.__emit("moveend");
    mockB.__emit("moveend");
    await flush();
    expect(exp.context.getSnapshot().camera?.seq).toBe(seqDuringFlight);

    // Subsequent user pan on Map A DOES sync to Map B via jumpTo
    mockA.__emit("move");
    await flush();
    expect(mockB.jumpTo).toHaveBeenCalledTimes(1);
  });

  it("4. provides React 19 JSX IntrinsicElements for <honua-*> with zero custom .d.ts boilerplate", async () => {
    registerHonuaSource("r4-buildings", { features: SAMPLE_BUILDINGS, colorField: "zone" });
    const ctx = createExplorationContext({ sourceId: "r4-buildings", features: SAMPLE_BUILDINGS, colorField: "zone" });

    function App() {
      const expRef = useRef<HonuaExplorationElement>(null);
      const mapRef = useRef<HonuaMapElement>(null);
      const [snap] = useExploration(ctx);
      const { featureId } = useSelection(ctx);
      const { clauses } = useFilters(ctx);
      return (
        <ExplorationProvider context={ctx}>
          <honua-exploration ref={expRef} source="r4-buildings" theme="dark" sync-url>
            <honua-map ref={mapRef} draw-mode="polygon" filter-mode="dim" center="-156.45,20.82" zoom={11} />
            <honua-indicator stat="count" label="Buildings" />
            <honua-legend title="Zones" interactive />
            <honua-alert-banner show-nominal max-items={3} />
          </honua-exploration>
          <span data-testid="react-summary">
            {snap.features.length}:{Object.keys(clauses).length}:{featureId ?? "none"}
          </span>
        </ExplorationProvider>
      );
    }

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(<App />);
    });
    await flush();

    expect(host.querySelector('[data-testid="react-summary"]')?.textContent).toBe("4:0:none");
    expect(host.querySelector("honua-exploration")?.getAttribute("theme")).toBe("dark");
    expect(host.querySelector("honua-map")?.getAttribute("draw-mode")).toBe("polygon");

    await act(async () => {
      root.unmount();
    });
    ctx.dispose();
  });

  it("5. supports categorical string colorField + okabe-ito palette on ExtrusionPreset in SDK, <honua-map>, and <honua-legend>", async () => {
    // SDK preset type & expression
    const preset: VisualizationPreset = {
      kind: "extrusion",
      heightField: "height_m",
      colorField: "zone",
      palette: "okabe-ito",
      categories: { Commercial: "#0072b2", Civic: "#e69f00", Industrial: "#009e73" },
    };
    const sdkLayers = buildVisualizationPreset("bldg", preset);
    const extColor = (sdkLayers[0].paint as Record<string, unknown>)["fill-extrusion-color"];
    expect(JSON.stringify(extColor)).toContain('"match"');
    expect(JSON.stringify(extColor)).toContain("#0072b2");

    // SDK honua.mount auto-detects categorical string colorField without explicit categories
    const mockMap = createMockMapLibre();
    class FakeMap {
      constructor() {
        Object.assign(this, mockMap);
      }
    }
    const honua = createHonua();
    const mounted = await honua.mount(document.createElement("div"), {
      source: { id: "bldg-mount", features: SAMPLE_BUILDINGS },
      visualization: { kind: "extrusion", heightField: "height_m", colorField: "zone", palette: "okabe-ito" },
      maplibre: { Map: FakeMap },
    });
    await mounted.ready;
    const mountedExt = mockMap.__layers.get("bldg-mount-extrusion");
    expect(JSON.stringify(mountedExt?.paint?.["fill-extrusion-color"])).toContain('"match"');
    expect(JSON.stringify(mountedExt?.paint?.["fill-extrusion-color"])).toContain("Commercial");
    await mounted.dispose();
    await honua.dispose();

    // UI <honua-map> & <honua-legend> auto-detect categorical string colorField on extrusion
    registerHonuaSource("r4-buildings", { features: SAMPLE_BUILDINGS, colorField: "zone" });
    document.body.innerHTML = `
      <honua-exploration source="r4-buildings">
        <honua-map id="ext-map"></honua-map>
        <honua-legend id="ext-leg" interactive></honua-legend>
      </honua-exploration>
    `;
    const exp = document.querySelector("honua-exploration") as HonuaExplorationElement;
    await flush();
    exp.context.setVisualization({
      kind: "extrusion",
      heightField: "height_m",
      colorField: "zone",
      palette: "okabe-ito",
    });
    await flush();

    // Map colors features with okabe-ito hues (NOT grey nullColor #cbd5e1)
    const b1Fill = document.querySelector('#ext-map path[data-feature-id="b-1"]')?.getAttribute("fill");
    const b2Fill = document.querySelector('#ext-map path[data-feature-id="b-2"]')?.getAttribute("fill");
    expect(b1Fill).not.toBe("#cbd5e1");
    expect(b2Fill).not.toBe("#cbd5e1");
    expect(b1Fill).not.toBe(b2Fill);

    // Legend renders interactive category swatches (Commercial, Civic, Industrial) + 3D Extrusion subtitle
    const legEl = document.querySelector("#ext-leg")!;
    expect(legEl.textContent).toContain("3D Extrusion");
    expect(legEl.textContent).toContain("Commercial");
    expect(legEl.textContent).toContain("Civic");
    expect(legEl.textContent).toContain("Industrial");
    expect(legEl.querySelectorAll("button[data-legend-key]").length).toBe(3);
  });

  it("6. supports LayerEntry.showInLegend: false and sync-url serialization/restoration of drawn polygon filters", async () => {
    registerHonuaSource("r4-buildings", {
      features: SAMPLE_BUILDINGS,
      colorField: "zone",
      layers: [
        {
          id: "buf-ring",
          label: "Transient Buffer",
          visible: true,
          kind: "overlay",
          color: "#0ea5e9",
          features: [SAMPLE_BUILDINGS[0]],
          showInLegend: false,
        },
        {
          id: "geofence-zone",
          label: "Harbor Zone",
          visible: true,
          kind: "zone",
          color: "#f2555a",
          features: [SAMPLE_BUILDINGS[1]],
        },
      ],
    });

    document.body.innerHTML = `
      <honua-exploration source="r4-buildings" sync-url>
        <honua-map id="p2-map" draw-mode="polygon"></honua-map>
        <honua-legend id="p2-leg"></honua-legend>
        <honua-layer-list id="p2-ll"></honua-layer-list>
      </honua-exploration>
    `;
    const mapEl = document.querySelector("#p2-map") as HonuaMapElement;
    await flush();

    // showInLegend: false hides buffer ring from legend while keeping Harbor Zone visible and both in layer-list
    const legText = document.querySelector("#p2-leg")?.textContent ?? "";
    expect(legText).not.toContain("Transient Buffer");
    expect(legText).toContain("Harbor Zone");
    expect(document.querySelector("#p2-ll")?.textContent).toContain("Transient Buffer");

    // Draw polygon -> sync-url serializes `draw=` into location.hash
    mapEl.setDrawGeometry({
      type: "Polygon",
      coordinates: [
        [
          [-156.47, 20.85],
          [-156.44, 20.85],
          [-156.44, 20.88],
          [-156.47, 20.88],
          [-156.47, 20.85],
        ],
      ],
    });
    await flush(180);
    expect(window.location.hash).toContain("draw=");
    const savedHash = window.location.hash;

    // Simulate reload: re-mount fresh <honua-exploration sync-url> with same hash
    document.body.innerHTML = "";
    window.history.replaceState(null, "", `/${savedHash}`);
    document.body.innerHTML = `
      <honua-exploration source="r4-buildings" sync-url>
        <honua-map id="p2-map-2" draw-mode="polygon"></honua-map>
      </honua-exploration>
    `;
    const exp2 = document.querySelector("honua-exploration") as HonuaExplorationElement;
    const map2 = document.querySelector("#p2-map-2") as HonuaMapElement;
    await flush();

    expect(exp2.context.getSnapshot().filterClauses.draw?.geometry?.type).toBe("Polygon");
    expect(exp2.context.getSnapshot().features).toHaveLength(1);
    expect(exp2.context.getSnapshot().features[0].id).toBe("b-2");
    // Map visually hydrated drawn polygon + Clear readout
    expect(map2.querySelector('[data-draw-geom="true"]')).not.toBeNull();
    expect(map2.querySelector("[data-draw-readout]")?.textContent).toContain("ac");
  });
});
