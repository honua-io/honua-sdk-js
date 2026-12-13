// @vitest-environment jsdom
import type { VisualizationPreset } from "@honua/sdk";
import {
  HONUA_ELEMENT_ATTRIBUTES,
  HONUA_THEME_CSS,
  type HonuaExplorationElement,
  type HonuaMapElement,
  createExplorationContext,
  defineHonuaElements,
  registerHonuaSource,
  unregisterHonuaSource,
} from "@honua/ui";
import { ExplorationProvider } from "@honua/ui/react";
import type { Feature, Point } from "geojson";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_QUALITATIVE_CATEGORIES,
  UI_PALETTES,
  groupCategoriesWithOverflow,
  resolveBasemapStyleSpec,
  resolveUiPalette,
} from "../src/carto.js";
import { captureMapSnapshot } from "../src/elements/controls.js";
import { findFirstLabelLayerId, findSafeOverlayRect } from "../src/elements/map.js";

const BIVARIATE_CELLS: readonly [string, string][] = [
  ["LL", "#e8e8e8"],
  ["LM", "#ace4e4"],
  ["LH", "#5ac8c8"],
  ["ML", "#dfb0d6"],
  ["MM", "#a5add3"],
  ["MH", "#5698b9"],
  ["HL", "#be64ac"],
  ["HM", "#8c62aa"],
  ["HH", "#3b4994"],
];

const BIVARIATE_FEATURES: Feature<Point, Record<string, unknown>>[] = BIVARIATE_CELLS.map(([cell], idx) => ({
  type: "Feature",
  id: `biv-${idx}`,
  geometry: { type: "Point", coordinates: [-156.5 + idx * 0.02, 20.82] },
  properties: { name: `Cell ${cell}`, biv: cell, score: (idx + 1) * 10 },
}));

async function flush(ms = 25): Promise<void> {
  await Promise.resolve();
  await new Promise((r) => setTimeout(r, ms));
}

describe("Round 7 Cartographic Craft, Wave 7 fixes & PNG snapshot export", () => {
  beforeEach(() => {
    defineHonuaElements();
    document.body.innerHTML = "";
    registerHonuaSource("r7-biv", { features: BIVARIATE_FEATURES, colorField: "biv" });
  });

  afterEach(() => {
    document.body.innerHTML = "";
    unregisterHonuaSource("r7-biv");
    vi.restoreAllMocks();
  });

  it("provides quiet monochrome 'paper' basemap preset and exposes it in <honua-basemap-switcher>", async () => {
    const style = resolveBasemapStyleSpec("paper") as Record<string, any>;
    expect(style.version).toBe(8);
    expect(style.name).toBe("honua-paper");
    expect(style.layers.some((l: any) => l.id === "paper-bg")).toBe(true);
    expect(style.layers.some((l: any) => l.id === "paper-place-labels" && l.type === "symbol")).toBe(true);
    expect(style.layers.some((l: any) => l["source-layer"] === "poi")).toBe(false);

    document.body.innerHTML = `
      <honua-exploration source="r7-biv">
        <honua-map basemap="paper">
          <honua-basemap-switcher position="top-left" compact></honua-basemap-switcher>
        </honua-map>
      </honua-exploration>
    `;
    await flush();

    const exp = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
    const paperBtn = document.querySelector<HTMLButtonElement>('honua-basemap-switcher button[data-basemap="paper"]');
    expect(paperBtn).not.toBeNull();
    paperBtn?.click();
    expect(exp.context.getSnapshot().basemap).toBe("paper");
  });

  it("supports editorial palettes, 9-class categorical bivariate maps, and explicit categories maps without a parallel palette array", () => {
    expect(MAX_QUALITATIVE_CATEGORIES).toBe(9);
    for (const name of ["ink-vermilion", "parchment-ochre", "marine-phosphor", "alpine-slate"] as const) {
      expect(UI_PALETTES[name]).toHaveLength(5);
      expect(resolveUiPalette(name)).toEqual(UI_PALETTES[name]);
    }

    const explicitCategories = Object.fromEntries(BIVARIATE_CELLS);
    const grouped = groupCategoriesWithOverflow(BIVARIATE_FEATURES, BIVARIATE_FEATURES, "biv", {
      explicitCategories,
    });
    expect(grouped.primaryEntries).toHaveLength(9);
    expect(grouped.otherCategories).toHaveLength(0);
    for (const [cell, hex] of BIVARIATE_CELLS) {
      expect(grouped.colorMap[cell]).toBe(hex);
    }

    // Widened VisualizationPreset palette union compiles for every preset kind
    const presets: VisualizationPreset[] = [
      { kind: "choropleth", field: "score", palette: "ink-vermilion" },
      { kind: "categorical", field: "biv", categories: explicitCategories, palette: "parchment-ochre" },
      { kind: "proportional-symbol", field: "score", palette: "marine-phosphor" },
      { kind: "heatmap", field: "score", palette: "alpine-slate" },
      { kind: "cluster", palette: "ink-vermilion" },
    ];
    expect(presets).toHaveLength(5);
  });

  it("sandwiches thematic fills above basemap building layers and below basemap symbol labels", () => {
    const beforeId = findFirstLabelLayerId({
      getStyle: () => ({
        layers: [
          { id: "water", type: "fill" },
          { id: "waterway_label", type: "symbol", layout: { "text-field": ["get", "name"] } },
          { id: "building", type: "fill", "source-layer": "building" },
          { id: "building-3d", type: "fill-extrusion", "source-layer": "building" },
          { id: "place-city", type: "symbol", layout: { "text-field": ["get", "name"] } },
        ],
      }),
    });
    expect(beforeId).toBe("place-city");

    // When no symbol layer follows basemap buildings, returns undefined so fills still draw ABOVE buildings
    const noLabelsAfterBuildings = findFirstLabelLayerId({
      getStyle: () => ({
        layers: [
          { id: "water_label", type: "symbol", layout: { "text-field": ["get", "name"] } },
          { id: "buildings", type: "fill", "source-layer": "buildings" },
        ],
      }),
    });
    expect(noLabelsAfterBuildings).toBeUndefined();
  });

  it("ships .honua-panel[hidden] CSS hide rule, global tabular numerals, and editorial serif/sans pairings", () => {
    expect(HONUA_THEME_CSS).toContain(".honua-panel[hidden],honua-exploration [hidden]{display:none!important}");
    expect(HONUA_THEME_CSS).toContain(
      ":is(.honua-kpi-value,.honua-chart-val,.honua-table td.is-num,.honua-legend-count){font-variant-numeric:tabular-nums}",
    );
    expect(HONUA_THEME_CSS).toContain('font-feature-settings:"kern" 1,"liga" 1');
  });

  it("syncs <honua-scale-bar unit='metric|imperial|nautical'> onto <honua-map scale-unit> and updates live ScaleControl", async () => {
    expect(HONUA_ELEMENT_ATTRIBUTES["honua-scale-bar"]).toContain("unit");
    document.body.innerHTML = `
      <honua-exploration source="r7-biv">
        <honua-map>
          <honua-scale-bar unit="nautical"></honua-scale-bar>
        </honua-map>
      </honua-exploration>
    `;
    await flush();

    const mapEl = document.querySelector<HonuaMapElement>("honua-map")!;
    const barEl = document.querySelector("honua-scale-bar")!;
    expect(mapEl.getAttribute("scale-unit")).toBe("nautical");

    const setUnit = vi.fn();
    (mapEl as any).scCtrl = { setUnit };
    barEl.setAttribute("unit", "metric");
    expect(mapEl.getAttribute("scale-unit")).toBe("metric");
    expect(setUnit).toHaveBeenCalledWith("metric");
  });

  it("preserves pending and in-flight setCamera targets across basemap switches", async () => {
    document.body.innerHTML = `
      <honua-exploration source="r7-biv">
        <honua-map basemap="daylight" center="-156.45,20.82" zoom="10"></honua-map>
      </honua-exploration>
    `;
    await flush();

    const exp = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
    const mapEl = document.querySelector<HonuaMapElement>("honua-map")!;

    const jumpTo = vi.fn();
    const flyTo = vi.fn();
    const setStyle = vi.fn();
    const mockMap = {
      jumpTo,
      flyTo,
      setStyle,
      getStyle: () => ({ layers: [] }),
      getSource: () => undefined,
      addSource: vi.fn(),
      addLayer: vi.fn(),
      getLayer: () => undefined,
      setLayoutProperty: vi.fn(),
      on: vi.fn(),
    };

    (mapEl as any).svgMode = false;
    (mapEl as any).ml = mockMap;
    (mapEl as any).ready = true;
    (mapEl as any).iLd = true;
    (mapEl as any).lBm = "daylight";

    // Start an animated camera move (in-flight) and immediately switch basemap
    exp.context.setCamera({ center: [-156.63, 20.9], zoom: 13, duration: 500 });
    await flush();
    expect(flyTo).toHaveBeenCalledTimes(1);

    exp.context.setBasemap("paper");
    await flush();
    expect(setStyle).toHaveBeenCalledTimes(1);
    expect((mapEl as any).ready).toBe(false);
    expect((mapEl as any).pCam).toMatchObject({ center: [-156.63, 20.9], zoom: 13 });

    // A second setCamera while the new basemap style is still loading updates pending camera
    exp.context.setCamera({ center: [-156.25, 20.73], zoom: 14, duration: 400 });
    await flush();
    expect((mapEl as any).pCam).toMatchObject({ center: [-156.25, 20.73], zoom: 14 });

    // Trigger real style.load handler on the new basemap -> target camera is re-applied cleanly
    (mapEl as any).onStyle();
    expect(jumpTo).toHaveBeenCalledWith(expect.objectContaining({ center: [-156.25, 20.73], zoom: 14 }));
  });

  it("exports PNG map snapshots with cartouche overlay and MapLibre style JSON via <honua-export formats='csv,geojson,png,style'>", async () => {
    const fillRect = vi.fn();
    const fillText = vi.fn();
    const drawImage = vi.fn();
    const origCreate = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation(((tag: string, opts?: any) => {
      const el = origCreate(tag, opts);
      if (tag.toLowerCase() === "canvas") {
        (el as any).getContext = () => ({
          fillStyle: "",
          font: "",
          textBaseline: "",
          textAlign: "",
          fillRect,
          fillText,
          drawImage,
        });
        (el as any).toDataURL = () => "data:image/png;base64,iVBORw0KGgo=";
      }
      return el;
    }) as typeof document.createElement);

    document.body.innerHTML = `
      <honua-exploration source="r7-biv">
        <honua-map basemap="paper"></honua-map>
        <honua-export formats="csv,geojson,png,style" title="Bivariate Atlas" filename="atlas"></honua-export>
      </honua-exploration>
    `;
    await flush();

    const mapEl = document.querySelector<HonuaMapElement>("honua-map")!;
    const exportEl = document.querySelector("honua-export")!;
    const events: any[] = [];
    exportEl.addEventListener("honua:export", (ev) => events.push((ev as CustomEvent).detail));

    // Direct helper test with title + scale + attribution cartouche
    const snap = captureMapSnapshot(mapEl, { title: "Bivariate Atlas", scaleText: "5 km", attribution: "Honua" });
    expect(snap?.dataUrl).toBe("data:image/png;base64,iVBORw0KGgo=");
    expect(fillText).toHaveBeenCalledWith("Bivariate Atlas", expect.any(Number), expect.any(Number));
    expect(fillText).toHaveBeenCalledWith("5 km  ·  Honua", expect.any(Number), expect.any(Number));

    // Multi-format toolbar renders PNG and Style buttons
    const pngBtn = exportEl.querySelector<HTMLButtonElement>('[data-export-format="png"]');
    const styleBtn = exportEl.querySelector<HTMLButtonElement>('[data-export-format="style"]');
    expect(pngBtn).not.toBeNull();
    expect(styleBtn).not.toBeNull();

    pngBtn?.click();
    styleBtn?.click();

    const pngEvent = events.find((e) => e.format === "png");
    const styleEvent = events.find((e) => e.format === "style");
    expect(pngEvent?.filename).toBe("atlas.png");
    expect(pngEvent?.dataUrl).toBe("data:image/png;base64,iVBORw0KGgo=");
    expect(styleEvent?.format).toBe("style");
    expect(JSON.parse(styleEvent?.content ?? "{}").name).toBe("honua-paper");
  });

  it("supports <honua-scale-bar> and <honua-export formats='csv,geojson,png'> in React 19 JSX", () => {
    const ctx = createExplorationContext({ sourceId: "r7-biv", features: BIVARIATE_FEATURES });
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    act(() => {
      root.render(
        <ExplorationProvider context={ctx}>
          <honua-exploration source="r7-biv" layout="canvas" surface="editorial">
            <honua-map basemap="paper" scale-unit="metric">
              <honua-scale-bar unit="metric" />
            </honua-map>
            <honua-export formats="csv,geojson,png" title="Atlas" />
          </honua-exploration>
        </ExplorationProvider>,
      );
    });

    expect(host.querySelector("honua-scale-bar")?.getAttribute("unit")).toBe("metric");
    expect(host.querySelector("honua-export")?.getAttribute("formats")).toBe("csv,geojson,png");

    act(() => root.unmount());
    ctx.dispose();
  });

  it("automatically composites the active legend into PNG snapshots both with and without <honua-legend> in the DOM", async () => {
    const fillText = vi.fn();
    const fillRect = vi.fn();
    const origCreate = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation(((tag: string, opts?: any) => {
      const el = origCreate(tag, opts);
      if (tag.toLowerCase() === "canvas") {
        (el as any).getContext = () => ({
          fillStyle: "",
          strokeStyle: "",
          lineWidth: 1,
          font: "",
          textBaseline: "",
          textAlign: "",
          fillRect,
          strokeRect: vi.fn(),
          fillText,
          drawImage: vi.fn(),
          measureText: (s: string) => ({ width: s.length * 6 }),
        });
        (el as any).toDataURL = () => "data:image/png;base64,iVBORw0KGgo=";
      }
      return el;
    }) as typeof document.createElement);

    // 1. WITHOUT <honua-legend> in DOM
    document.body.innerHTML = `
      <honua-exploration source="r7-biv">
        <honua-map basemap="paper" preset="choropleth" field="score" breaks="30,60" unit="pts"></honua-map>
        <honua-export formats="png" title="Score Map"></honua-export>
      </honua-exploration>
    `;
    await flush();
    const mapEl = document.querySelector<HonuaMapElement>("honua-map")!;
    document.querySelector<HTMLButtonElement>('[data-export-format="png"]')?.click();
    const textsWithoutLegend = fillText.mock.calls.map((c) => String(c[0]));
    expect(textsWithoutLegend.some((t) => t.includes("Score"))).toBe(true);
    expect(textsWithoutLegend.some((t) => t.includes("< 30 pts"))).toBe(true);
    expect(textsWithoutLegend.some((t) => t.includes("≥ 60 pts"))).toBe(true);

    // 2. WITH <honua-legend title="Watershed Index"> in DOM
    fillText.mockClear();
    const legendEl = document.createElement("honua-legend");
    legendEl.setAttribute("title", "Watershed Index");
    document.querySelector("honua-exploration")!.appendChild(legendEl);
    await flush();
    captureMapSnapshot(mapEl, { title: "Score Map" });
    const textsWithLegend = fillText.mock.calls.map((c) => String(c[0]));
    expect(textsWithLegend.some((t) => t.includes("Watershed Index"))).toBe(true);
    expect(textsWithLegend.some((t) => t.includes("30 – 60 pts"))).toBe(true);

    // 3. Explicit legend: false suppresses legend card
    fillText.mockClear();
    captureMapSnapshot(mapEl, { title: "Clean Map", legend: false });
    const textsNoLegend = fillText.mock.calls.map((c) => String(c[0]));
    expect(textsNoLegend.some((t) => t.includes("Watershed Index"))).toBe(false);
    expect(textsNoLegend.includes("Clean Map")).toBe(true);
  });

  it("places <honua-map> popups with zero overlap against floating slot='left' panels and widget bars", async () => {
    const storyRect = { left: 12, top: 56, width: 310, height: 420 };
    const topRect = { left: 360, top: 12, width: 480, height: 40 };
    const widgetRect = { left: 12, top: 12, width: 104, height: 38 };
    const placed = findSafeOverlayRect(
      { width: 1280, height: 720 },
      { width: 240, height: 160 },
      [storyRect, topRect, widgetRect],
      [180, 200], // anchor sitting right behind the Story panel
    );
    expect(placed.overlapArea).toBe(0);
    expect(placed.left).toBeGreaterThanOrEqual(storyRect.left + storyRect.width);

    document.body.innerHTML = `
      <honua-exploration source="r7-biv" layout="canvas" drawer-toggle visibility-toggle>
        <honua-map basemap="paper" popup-fields="name,score" popup-title="{name}"></honua-map>
        <aside slot="left" class="honua-panel" id="story-card">Story</aside>
      </honua-exploration>
    `;
    await flush();

    const exp = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
    const mapEl = document.querySelector<HonuaMapElement>("honua-map")!;
    const storyEl = document.querySelector<HTMLElement>("#story-card")!;
    const popupEl = mapEl.querySelector<HTMLElement>(".honua-map-popup")!;
    const shellEl = mapEl.querySelector<HTMLElement>(".honua-map-shell")!;

    const mkRect = (left: number, top: number, width: number, height: number): DOMRect =>
      ({
        left,
        top,
        width,
        height,
        right: left + width,
        bottom: top + height,
        x: left,
        y: top,
        toJSON: () => ({}),
      }) as DOMRect;
    vi.spyOn(shellEl, "getBoundingClientRect").mockReturnValue(mkRect(0, 0, 1280, 720));
    vi.spyOn(storyEl, "getBoundingClientRect").mockReturnValue(mkRect(12, 56, 310, 420));
    vi.spyOn(popupEl, "getBoundingClientRect").mockReturnValue(mkRect(0, 0, 240, 160));
    const widgetBar = exp.querySelector<HTMLElement>(".honua-widget-bar")!;
    vi.spyOn(widgetBar, "getBoundingClientRect").mockReturnValue(mkRect(12, 12, 68, 36));

    exp.context.selectFeature(BIVARIATE_FEATURES[0], { openDrawer: false });
    await flush();

    expect(popupEl.hidden).toBe(false);
    const left = Number.parseFloat(popupEl.style.left);
    const top = Number.parseFloat(popupEl.style.top);
    const overlapStory =
      Math.max(0, Math.min(left + 240, 322) - Math.max(left, 12)) *
      Math.max(0, Math.min(top + 160, 476) - Math.max(top, 56));
    expect(overlapStory).toBe(0);
  });

  it("auto-pitches <honua-map> to 3D on extrusion presets, flattens back on 2D presets, and respects explicit camera pitch", async () => {
    document.body.innerHTML = `
      <honua-exploration source="r7-biv">
        <honua-map basemap="paper"></honua-map>
      </honua-exploration>
    `;
    await flush();

    const exp = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
    const mapEl = document.querySelector<HonuaMapElement>("honua-map")!;
    let currentPitch = 0;
    const easeTo = vi.fn((opts: any) => {
      if (typeof opts?.pitch === "number") currentPitch = opts.pitch;
    });
    const jumpTo = vi.fn((opts: any) => {
      if (typeof opts?.pitch === "number") currentPitch = opts.pitch;
    });
    const sources = new Map<string, any>();
    const layers = new Map<string, any>();
    (mapEl as any).svgMode = false;
    (mapEl as any).ready = true;
    (mapEl as any).iLd = true;
    (mapEl as any).lBm = "paper";
    (mapEl as any).ml = {
      easeTo,
      jumpTo,
      flyTo: vi.fn((opts: any) => {
        if (typeof opts?.pitch === "number") currentPitch = opts.pitch;
      }),
      getPitch: () => currentPitch,
      getBearing: () => 0,
      getCenter: () => ({ lng: -156.5, lat: 20.82 }),
      getZoom: () => 10,
      getStyle: () => ({ layers: [] }),
      getSource: (id: string) => sources.get(id),
      addSource: (id: string, spec: any) => sources.set(id, { ...spec, setData: vi.fn() }),
      removeSource: (id: string) => sources.delete(id),
      getLayer: (id: string) => layers.get(id),
      addLayer: (spec: any) => layers.set(spec.id, spec),
      removeLayer: (id: string) => layers.delete(id),
      setLayoutProperty: vi.fn(),
      on: vi.fn(),
      remove: vi.fn(),
    };

    // Switch to extrusion -> auto-pitches >= 45°
    exp.context.setVisualization({ kind: "extrusion", heightField: "score", heightScale: 10 });
    await flush();
    expect(currentPitch).toBeGreaterThanOrEqual(45);

    // Switch back to 2D choropleth -> auto-flattens to pitch 0
    exp.context.setVisualization({ kind: "choropleth", field: "score", breaks: [30, 60] });
    await flush();
    expect(currentPitch).toBe(0);

    // Switch to extrusion again, then explicitly lock pitch via setCamera -> switching to 2D respects explicit pitch
    exp.context.setVisualization({ kind: "extrusion", heightField: "score", heightScale: 10 });
    await flush();
    expect(currentPitch).toBeGreaterThanOrEqual(45);

    exp.context.setCamera({ center: [-156.5, 20.82], zoom: 11, pitch: 35, duration: 0 });
    await flush();
    expect(currentPitch).toBe(35);

    exp.context.setVisualization({ kind: "choropleth", field: "score", breaks: [30, 60] });
    await flush();
    expect(currentPitch).toBe(35);
  });

  it("renders drawer-toggle and visibility-toggle strictly opt-in and toggles panel/widget state cleanly", async () => {
    // 1. Default: strictly opt-in (no widget bar rendered)
    document.body.innerHTML = `
      <honua-exploration source="r7-biv" layout="canvas">
        <honua-map basemap="paper"></honua-map>
        <aside slot="left" class="honua-panel">Story</aside>
      </honua-exploration>
    `;
    await flush();
    expect(document.querySelector(".honua-widget-bar")).toBeNull();

    // 2. Opt-in drawer-toggle + visibility-toggle
    const exp = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
    exp.setAttribute("drawer-toggle", "");
    exp.setAttribute("visibility-toggle", "");
    const bar = exp.querySelector(".honua-widget-bar");
    expect(bar).not.toBeNull();

    const menuBtn = bar!.querySelector<HTMLButtonElement>('[data-honua-toggle="left"]')!;
    const visBtn = bar!.querySelector<HTMLButtonElement>('[data-honua-toggle="widgets"]')!;
    expect(menuBtn.getAttribute("aria-expanded")).toBe("true");
    expect(visBtn.getAttribute("aria-pressed")).toBe("false");

    menuBtn.click();
    expect(exp.hasAttribute("data-collapsed-left")).toBe(true);
    expect(exp.querySelector('[data-honua-toggle="left"]')?.getAttribute("aria-expanded")).toBe("false");

    exp.querySelector<HTMLButtonElement>('[data-honua-toggle="widgets"]')!.click();
    expect(exp.hasAttribute("data-widgets-hidden")).toBe(true);
    const visBtnAfter = exp.querySelector<HTMLButtonElement>('[data-honua-toggle="widgets"]')!;
    expect(visBtnAfter.getAttribute("aria-pressed")).toBe("true");
    expect(visBtnAfter.getAttribute("aria-label")).toBe("Show widgets");
  });

  it("supports opt-in share-toggle popover, honua:share events, embed HTML, and full URL state round-trip", async () => {
    window.history.replaceState(null, "", window.location.pathname);

    // 1. Strictly opt-in
    document.body.innerHTML = `<honua-exploration source="r7-biv" layout="canvas"><honua-map></honua-map></honua-exploration>`;
    await flush();
    expect(document.querySelector('[data-honua-toggle="share"]')).toBeNull();

    // 2. Enable share-toggle and configure state
    const exp = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
    exp.setAttribute("share-toggle", "");
    exp.context.setBasemap("dark");
    exp.context.setCamera({ center: [-156.45, 20.82], zoom: 11.5, pitch: 50, bearing: -16, duration: 0 });
    exp.context.setVisualization({ kind: "extrusion", heightField: "score", heightScale: 10, palette: "viridis" });
    exp.context.selectFeature(BIVARIATE_FEATURES[2], { openDrawer: false });
    await flush();

    const shareEvents: any[] = [];
    exp.addEventListener("honua:share", (ev) => shareEvents.push((ev as CustomEvent).detail));

    exp.querySelector<HTMLButtonElement>('[data-honua-toggle="share"]')!.click();
    const copyLinkBtn = exp.querySelector<HTMLButtonElement>('[data-honua-share="link"]')!;
    const copyEmbedBtn = exp.querySelector<HTMLButtonElement>('[data-honua-share="embed"]')!;
    expect(copyLinkBtn).not.toBeNull();
    expect(copyEmbedBtn).not.toBeNull();

    copyLinkBtn.click();
    copyEmbedBtn.click();
    expect(shareEvents).toHaveLength(2);
    expect(shareEvents[0].kind).toBe("link");
    expect(shareEvents[1].kind).toBe("embed");

    const sharedUrl: string = shareEvents[0].url;
    expect(sharedUrl).toContain("basemap=dark");
    expect(sharedUrl).toContain("cam=-156.4500%2C20.8200%2C11.50%2C50%2C-16");
    expect(sharedUrl).toContain("viz=");
    expect(sharedUrl).toContain("sel=biv-2");
    expect(shareEvents[1].embedHtml).toContain("<iframe ");
    expect(exp.getEmbedHtml()).toContain("allowfullscreen");

    // 3. Round-trip: mount fresh <honua-exploration share-toggle> with the generated hash
    const hash = new URL(sharedUrl).hash;
    window.history.replaceState(null, "", `${window.location.pathname}${hash}`);
    document.body.innerHTML = `<honua-exploration source="r7-biv" layout="canvas" share-toggle><honua-map></honua-map></honua-exploration>`;
    await flush();

    const restored = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
    const snap = restored.context.getSnapshot();
    expect(snap.basemap).toBe("dark");
    expect(snap.camera).toMatchObject({ center: [-156.45, 20.82], zoom: 11.5, pitch: 50, bearing: -16 });
    expect(snap.visualization).toMatchObject({ kind: "extrusion", heightField: "score", palette: "viridis" });
    expect(snap.selectedFeatureId).toBe("biv-2");

    window.history.replaceState(null, "", window.location.pathname);
  });

  it("renders per-widget visibility-toggle and menu strictly opt-in (per-widget or via exploration widget-controls)", async () => {
    // 1. Default: strictly opt-in (zero .honua-wc-bar inside card widgets)
    document.body.innerHTML = `
      <honua-exploration source="r7-biv" layout="canvas">
        <honua-map></honua-map>
        <honua-legend title="Key"></honua-legend>
        <honua-indicator stat="count" label="Total"></honua-indicator>
      </honua-exploration>
    `;
    await flush();
    expect(document.querySelector(".honua-wc-bar")).toBeNull();

    // 2. Per-widget opt-in on <honua-legend> + exploration-wide widget-controls with per-widget override
    document.body.innerHTML = `
      <honua-exploration source="r7-biv" layout="canvas" widget-controls>
        <honua-map></honua-map>
        <honua-legend id="leg1" title="Key"></honua-legend>
        <honua-indicator id="kpi1" stat="count" label="Total" menu="false"></honua-indicator>
      </honua-exploration>
    `;
    await flush();

    const exp = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
    const leg = document.querySelector<HTMLElement>("#leg1")!;
    const kpi = document.querySelector<HTMLElement>("#kpi1")!;

    expect(leg.querySelector("[data-wc-vis]")).not.toBeNull();
    expect(leg.querySelector("[data-wc-menu]")).not.toBeNull();
    expect(kpi.querySelector("[data-wc-vis]")).not.toBeNull();
    expect(kpi.querySelector("[data-wc-menu]")).toBeNull(); // per-widget menu="false" override

    const actions: any[] = [];
    leg.addEventListener("honua:widget-action", (ev) => actions.push((ev as CustomEvent).detail));

    // Clicking eye collapses widget and persists across context re-renders
    leg.querySelector<HTMLButtonElement>("[data-wc-vis]")!.click();
    expect(leg.hasAttribute("data-widget-collapsed")).toBe(true);
    expect(leg.querySelector("[data-wc-vis]")?.getAttribute("aria-expanded")).toBe("false");
    exp.context.setBasemap("dark");
    await flush();
    expect(leg.hasAttribute("data-widget-collapsed")).toBe(true);
    expect(leg.querySelector("[data-wc-vis]")?.getAttribute("aria-expanded")).toBe("false");

    // Clicking hamburger opens menu, toggles follow-extent, and emits honua:widget-action
    leg.querySelector<HTMLButtonElement>("[data-wc-menu]")!.click();
    const extBtn = leg.querySelector<HTMLButtonElement>('[data-wc-act="toggle-extent"]')!;
    expect(extBtn).not.toBeNull();
    extBtn.click();
    expect(leg.hasAttribute("follow-extent")).toBe(true);
    expect(actions.some((a) => a.action === "toggle-extent" && a.widget === "honua-legend")).toBe(true);

    // Explicit per-widget opt-in WITHOUT exploration widget-controls
    document.body.innerHTML = `
      <honua-exploration source="r7-biv">
        <honua-legend id="solo-leg" title="Solo" visibility-toggle menu></honua-legend>
        <honua-indicator id="plain-kpi" stat="count" label="Plain"></honua-indicator>
      </honua-exploration>
    `;
    await flush();
    expect(document.querySelector("#solo-leg [data-wc-vis]")).not.toBeNull();
    expect(document.querySelector("#solo-leg [data-wc-menu]")).not.toBeNull();
    expect(document.querySelector("#plain-kpi .honua-wc-bar")).toBeNull();
  });

  it("renders <honua-chart type='scatter'> with click-to-select & follow-extent and <honua-chart type='range'> dual-thumb cross-filtering", async () => {
    expect(HONUA_ELEMENT_ATTRIBUTES["honua-chart"]).toContain("x-field");
    expect(HONUA_ELEMENT_ATTRIBUTES["honua-chart"]).toContain("y-field");
    expect(HONUA_ELEMENT_ATTRIBUTES["honua-chart"]).toContain("bins");

    const scatterFeats: Feature<Point, Record<string, unknown>>[] = BIVARIATE_FEATURES.map((f, i) => ({
      ...f,
      properties: { ...f.properties, acres: (i + 1) * 2 },
    }));
    registerHonuaSource("r7-scatter", { features: scatterFeats, colorField: "biv" });

    try {
      document.body.innerHTML = `
        <honua-exploration source="r7-scatter">
          <honua-chart id="sc" type="scatter" x-field="acres" y-field="score" follow-extent visibility-toggle menu></honua-chart>
          <honua-chart id="rg" type="range" field="score" bins="5"></honua-chart>
        </honua-exploration>
      `;
      await flush();

      const exp = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
      const sc = document.querySelector<HTMLElement>("#sc")!;
      const rg = document.querySelector<HTMLElement>("#rg")!;

      // Scatterplot renders all 9 points + per-widget controls
      const pts = sc.querySelectorAll<SVGCircleElement>("circle[data-scatter-idx]");
      expect(pts).toHaveLength(9);
      expect(sc.querySelector("[data-wc-vis]")).not.toBeNull();
      expect(sc.querySelector("[data-wc-menu]")).not.toBeNull();

      // Clicking a point selects the feature in ExplorationContext
      pts[2].dispatchEvent(new MouseEvent("click", { bubbles: true }));
      expect(exp.context.getSnapshot().selectedFeatureId).toBe("biv-2");

      // follow-extent narrows visible scatter points
      exp.context.setExtent([-156.51, 20.8, -156.45, 20.85]);
      await flush();
      expect(sc.querySelectorAll("circle[data-scatter-idx]").length).toBeLessThan(9);
      expect(sc.querySelector('[data-scope-badge="in-view"]')).not.toBeNull();

      // Range brush renders histogram bars + dual-thumb sliders and cross-filters context
      expect(rg.querySelectorAll(".honua-range-bar")).toHaveLength(5);
      const minSlider = rg.querySelector<HTMLInputElement>('input[data-range-thumb="min"]')!;
      const maxSlider = rg.querySelector<HTMLInputElement>('input[data-range-thumb="max"]')!;
      expect(minSlider).not.toBeNull();
      expect(maxSlider).not.toBeNull();

      minSlider.value = "30";
      maxSlider.value = "70";
      minSlider.dispatchEvent(new Event("input", { bubbles: true }));
      await flush();

      const snap = exp.context.getSnapshot();
      const clause = snap.filterClauses["chart:rg"];
      expect(clause?.expr).toEqual({
        op: "and",
        exprs: [
          { op: "gte", field: "score", value: 30 },
          { op: "lte", field: "score", value: 70 },
        ],
      });
      expect(snap.features.every((f) => Number(f.properties?.score) >= 30 && Number(f.properties?.score) <= 70)).toBe(
        true,
      );
      expect(snap.features).toHaveLength(5);
    } finally {
      unregisterHonuaSource("r7-scatter");
    }
  });
});
