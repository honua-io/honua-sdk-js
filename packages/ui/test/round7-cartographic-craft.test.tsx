// @vitest-environment jsdom
import type { VisualizationPreset } from "@honua/sdk";
import { captureMapSnapshot } from "@honua/sdk/map-snapshot";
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
} from "../src/cartography.js";
import { findFirstLabelLayerId } from "../src/elements/map.js";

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
    const grouped = groupCategoriesWithOverflow(BIVARIATE_FEATURES, "biv", {
      scopeFeatures: BIVARIATE_FEATURES,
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
    await vi.waitFor(() => expect(events.map((e) => e.format)).toContain("png"));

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
});
