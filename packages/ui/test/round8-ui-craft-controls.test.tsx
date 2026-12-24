// @vitest-environment jsdom
import { filter } from "@honua/sdk";
import { captureMapSnapshot } from "@honua/sdk/map-snapshot";
import {
  HONUA_ELEMENT_ATTRIBUTES,
  type HonuaExplorationElement,
  type HonuaMapElement,
  defineHonuaElements,
  registerHonuaSource,
  unregisterHonuaSource,
} from "@honua/ui";
import type { Feature, Point } from "geojson";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { findSafeOverlayRect } from "../src/elements/map.js";

const SAMPLE_FEATURES: Feature<Point, Record<string, unknown>>[] = Array.from({ length: 9 }, (_, i) => ({
  type: "Feature",
  id: `biv-${i}`,
  geometry: { type: "Point", coordinates: [-156.5 + i * 0.02, 20.8 + i * 0.01] },
  properties: { name: `Site ${i + 1}`, score: (i + 1) * 10, acres: (i + 1) * 2, zone: i % 2 === 0 ? "R-1" : "AG" },
}));

const flush = () => new Promise((r) => setTimeout(r, 0));

function makeRect(box: { left: number; top: number; width: number; height: number }): DOMRect {
  return {
    ...box,
    right: box.left + box.width,
    bottom: box.top + box.height,
    x: box.left,
    y: box.top,
    toJSON: () => ({}),
  } as DOMRect;
}

function attachMockMapLibre(mapEl: HonuaMapElement) {
  const state = { pitch: 0 };
  const sources = new Map<string, any>();
  const layers = new Map<string, any>();
  const onPitch = (opts: any) => {
    if (typeof opts?.pitch === "number") state.pitch = opts.pitch;
  };
  Object.assign(mapEl as any, {
    svgMode: false,
    ready: true,
    iLd: true,
    lBm: "paper",
    ml: {
      easeTo: vi.fn(onPitch),
      jumpTo: vi.fn(onPitch),
      flyTo: vi.fn(onPitch),
      getPitch: () => state.pitch,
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
    },
  });
  return state;
}

function spyCanvasText() {
  const fillText = vi.fn();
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
        fillRect: vi.fn(),
        strokeRect: vi.fn(),
        fillText,
        drawImage: vi.fn(),
        measureText: (s: string) => ({ width: s.length * 6 }),
      });
      (el as any).toDataURL = () => "data:image/png;base64,iVBORw0KGgo=";
    }
    return el;
  }) as typeof document.createElement);
  return fillText;
}

beforeEach(() => {
  defineHonuaElements();
  registerHonuaSource("r8-sample", { features: SAMPLE_FEATURES, colorField: "zone" });
});

afterEach(() => {
  document.body.innerHTML = "";
  unregisterHonuaSource("r8-sample");
  vi.restoreAllMocks();
});

it("composites active legend into PNG snapshots with or without <honua-legend> and honors legend: false", async () => {
  const fillText = spyCanvasText();
  document.body.innerHTML = `<honua-exploration source="r8-sample"><honua-map basemap="paper" preset="choropleth" field="score" breaks="30,60" unit="pts"></honua-map><honua-export formats="png" title="Score Map"></honua-export></honua-exploration>`;
  await flush();
  const mapEl = document.querySelector<HonuaMapElement>("honua-map")!;
  document.querySelector<HTMLButtonElement>('[data-export-format="png"]')?.click();
  await vi.waitFor(() => expect(fillText).toHaveBeenCalledWith("Score Map", expect.any(Number), expect.any(Number)));
  const texts = fillText.mock.calls.map((c) => String(c[0]));
  expect(texts.some((t) => t.includes("< 30 pts"))).toBe(true);
  expect(texts.some((t) => t.includes("≥ 60 pts"))).toBe(true);

  fillText.mockClear();
  const legendEl = document.createElement("honua-legend");
  legendEl.setAttribute("title", "Watershed Index");
  document.querySelector("honua-exploration")!.appendChild(legendEl);
  await flush();
  captureMapSnapshot(mapEl, { title: "Score Map" });
  expect(fillText.mock.calls.map((c) => String(c[0])).some((t) => t.includes("Watershed Index"))).toBe(true);

  fillText.mockClear();
  captureMapSnapshot(mapEl, { title: "Clean Map", legend: false });
  expect(fillText.mock.calls.map((c) => String(c[0])).some((t) => t.includes("Watershed Index"))).toBe(false);
});

it("places popups with zero overlap against floating panels and widget bars", async () => {
  const storyRect = { left: 12, top: 56, width: 310, height: 420 };
  const placed = findSafeOverlayRect(
    { width: 1280, height: 720 },
    { width: 240, height: 160 },
    { obstacles: [storyRect, { left: 360, top: 12, width: 480, height: 40 }], anchor: [180, 200] },
  );
  expect(placed.overlapArea).toBe(0);
  expect(placed.left).toBeGreaterThanOrEqual(storyRect.left + storyRect.width);

  document.body.innerHTML = `<honua-exploration source="r8-sample" layout="canvas" drawer-toggle visibility-toggle><honua-map basemap="paper" popup-fields="name,score" popup-title="{name}"></honua-map><aside slot="left" class="honua-panel" id="story-card">Story</aside></honua-exploration>`;
  await flush();
  const exp = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
  const mapEl = document.querySelector<HonuaMapElement>("honua-map")!;
  const popupEl = mapEl.querySelector<HTMLElement>(".honua-map-popup")!;
  vi.spyOn(mapEl.querySelector<HTMLElement>(".honua-map-shell")!, "getBoundingClientRect").mockReturnValue(
    makeRect({ left: 0, top: 0, width: 1280, height: 720 }),
  );
  vi.spyOn(document.querySelector<HTMLElement>("#story-card")!, "getBoundingClientRect").mockReturnValue(
    makeRect(storyRect),
  );
  vi.spyOn(popupEl, "getBoundingClientRect").mockReturnValue(makeRect({ left: 0, top: 0, width: 240, height: 160 }));
  exp.context.selectFeature(SAMPLE_FEATURES[0], { openDrawer: false });
  await flush();
  const [left, top] = [Number.parseFloat(popupEl.style.left), Number.parseFloat(popupEl.style.top)];
  const ov =
    Math.max(0, Math.min(left + 240, 322) - Math.max(left, 12)) *
    Math.max(0, Math.min(top + 160, 476) - Math.max(top, 56));
  expect(ov).toBe(0);
});

it("auto-pitches extrusion maps and retains explicit pitch overrides across subsequent renders", async () => {
  document.body.innerHTML = `<honua-exploration source="r8-sample"><honua-map basemap="paper"></honua-map></honua-exploration>`;
  await flush();
  const exp = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
  const state = attachMockMapLibre(document.querySelector<HonuaMapElement>("honua-map")!);

  exp.context.setVisualization({ kind: "extrusion", heightField: "score", heightScale: 10 });
  await flush();
  expect(state.pitch).toBeGreaterThanOrEqual(45);

  exp.context.setVisualization({ kind: "choropleth", field: "score", breaks: [30, 60] });
  await flush();
  expect(state.pitch).toBe(0);

  exp.context.setVisualization({ kind: "extrusion", heightField: "score", heightScale: 10 });
  await flush();
  exp.context.setCamera({ center: [-156.5, 20.82], zoom: 11, pitch: 0, duration: 0 });
  await flush();
  expect(state.pitch).toBe(0);

  exp.context.setSearch("Site 2");
  await flush();
  expect(state.pitch).toBe(0);
});

it("toggles opt-in drawer-toggle and visibility-toggle controls cleanly", async () => {
  document.body.innerHTML = `<honua-exploration source="r8-sample" layout="canvas"><honua-map></honua-map><aside slot="left" class="honua-panel">Story</aside></honua-exploration>`;
  await flush();
  expect(document.querySelector(".honua-widget-bar")).toBeNull();

  const exp = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
  exp.setAttribute("drawer-toggle", "");
  exp.setAttribute("visibility-toggle", "");
  exp.querySelector<HTMLButtonElement>('[data-honua-toggle="left"]')!.click();
  expect(exp.hasAttribute("data-collapsed-left")).toBe(true);
  exp.querySelector<HTMLButtonElement>('[data-honua-toggle="widgets"]')!.click();
  expect(exp.hasAttribute("data-widgets-hidden")).toBe(true);
});

it("preserves full visualization semantics across share URL round-trips", async () => {
  window.history.replaceState(null, "", window.location.pathname);
  document.body.innerHTML = `<honua-exploration source="r8-sample" layout="canvas" share-toggle><honua-map></honua-map></honua-exploration>`;
  await flush();
  const exp = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
  exp.context.setBasemap("dark");
  exp.context.setCamera({ center: [-156.45, 20.82], zoom: 11.5, pitch: 50, bearing: -16, duration: 0 });
  exp.context.setVisualization({
    kind: "heatmap",
    weightField: "score",
    radius: 50,
    intensity: 1.5,
    palette: "viridis",
  });
  exp.context.selectFeature(SAMPLE_FEATURES[2], { openDrawer: false });
  await flush();

  const url = exp.getShareUrl();
  expect(exp.getEmbedHtml(url)).toContain("allowfullscreen");
  window.history.replaceState(null, "", `${window.location.pathname}${new URL(url).hash}`);
  document.body.innerHTML = `<honua-exploration source="r8-sample" layout="canvas" share-toggle><honua-map></honua-map></honua-exploration>`;
  await flush();
  const snap = document.querySelector<HonuaExplorationElement>("honua-exploration")!.context.getSnapshot();
  expect(snap.visualization).toMatchObject({
    kind: "heatmap",
    weightField: "score",
    radius: 50,
    intensity: 1.5,
    palette: "viridis",
  });
  expect(snap.selectedFeatureId).toBe("biv-2");
  window.history.replaceState(null, "", window.location.pathname);
});

it("honors publish='none' and isolated in widget menus by hiding Clear filter", async () => {
  document.body.innerHTML = `<honua-exploration source="r8-sample" widget-controls><honua-legend id="leg-pub" title="Pub"></honua-legend><honua-legend id="leg-ro" title="RO" publish="none"></honua-legend><honua-indicator id="kpi-no-menu" stat="count" menu="false"></honua-indicator></honua-exploration>`;
  await flush();
  const exp = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
  exp.context.setFilter("chart:test", filter.eq("zone", "R-1"), { label: "Zone: R-1" });
  await flush();

  expect(document.querySelector("#kpi-no-menu [data-wc-menu]")).toBeNull();
  const legPub = document.querySelector<HTMLElement>("#leg-pub")!;
  const legRo = document.querySelector<HTMLElement>("#leg-ro")!;
  legRo.querySelector<HTMLButtonElement>("[data-wc-menu]")!.click();
  expect(legRo.querySelector('[data-wc-act="clear-filter"]')).toBeNull();

  legPub.querySelector<HTMLButtonElement>("[data-wc-menu]")!.click();
  const clearBtn = legPub.querySelector<HTMLButtonElement>('[data-wc-act="clear-filter"]');
  expect(clearBtn).not.toBeNull();
  clearBtn!.click();
  expect(exp.context.getSnapshot().filterClauses["chart:test"]).toBeUndefined();
});

it("renders scatter and range charts while preserving range <input> nodes during drag", async () => {
  expect(HONUA_ELEMENT_ATTRIBUTES["honua-chart"]).toContain("x-field");
  document.body.innerHTML = `<honua-exploration source="r8-sample"><honua-chart id="sc" type="scatter" x-field="acres" y-field="score" follow-extent></honua-chart><honua-chart id="rg" type="range" field="score" bins="5"></honua-chart></honua-exploration>`;
  await flush();
  const exp = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
  const sc = document.querySelector<HTMLElement>("#sc")!;
  const rg = document.querySelector<HTMLElement>("#rg")!;
  await vi.waitFor(() => {
    expect(sc.querySelector("[data-scatter-idx]")).not.toBeNull();
    expect(rg.querySelector("[data-range-thumb]")).not.toBeNull();
  });

  sc.querySelectorAll<SVGCircleElement>("circle[data-scatter-idx]")[2].dispatchEvent(
    new MouseEvent("click", { bubbles: true }),
  );
  expect(exp.context.getSnapshot().selectedFeatureId).toBe("biv-2");

  const minBefore = rg.querySelector<HTMLInputElement>('input[data-range-thumb="min"]')!;
  const maxBefore = rg.querySelector<HTMLInputElement>('input[data-range-thumb="max"]')!;
  minBefore.focus();
  minBefore.value = "30";
  maxBefore.value = "70";
  minBefore.dispatchEvent(new Event("input", { bubbles: true }));
  await flush();

  expect(rg.querySelector('input[data-range-thumb="min"]')).toBe(minBefore);
  expect(rg.querySelector('input[data-range-thumb="max"]')).toBe(maxBefore);
  expect(document.activeElement).toBe(minBefore);
  expect(exp.context.getSnapshot().features).toHaveLength(5);
});
