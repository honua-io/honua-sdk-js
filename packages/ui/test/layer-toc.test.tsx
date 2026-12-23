// @vitest-environment jsdom
import {
  HONUA_ELEMENT_ATTRIBUTES,
  type HonuaExplorationElement,
  type HonuaMapElement,
  defineHonuaElements,
  registerHonuaSource,
  unregisterHonuaSource,
} from "@honua/ui";
import type { Feature, Point, Polygon } from "geojson";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const PRIMARY_POINTS: Feature<Point, Record<string, unknown>>[] = [
  {
    type: "Feature",
    id: "p-1",
    geometry: { type: "Point", coordinates: [-156.4, 20.85] },
    properties: { name: "North", zone: "R-1", height: 24 },
  },
  {
    type: "Feature",
    id: "p-2",
    geometry: { type: "Point", coordinates: [-156.2, 20.95] },
    properties: { name: "East", zone: "AG", height: 12 },
  },
];

const FLOOD_POLY: Feature<Polygon, Record<string, unknown>> = {
  type: "Feature",
  id: "fz-1",
  geometry: {
    type: "Polygon",
    coordinates: [
      [
        [-156.6, 20.7],
        [-156.5, 20.7],
        [-156.5, 20.8],
        [-156.6, 20.8],
        [-156.6, 20.7],
      ],
    ],
  },
  properties: { name: "Zone AE" },
};

const SHELTER_PT: Feature<Point, Record<string, unknown>> = {
  type: "Feature",
  id: "sh-1",
  geometry: { type: "Point", coordinates: [-156.48, 20.88] },
  properties: { name: "Central Shelter" },
};

function attachMockMapLibre(mapEl: HonuaMapElement) {
  const sources = new Map<string, any>();
  const layers = new Map<string, any>();
  const setPaintProperty = vi.fn();
  const moveLayer = vi.fn();
  Object.assign(mapEl as any, {
    svgMode: false,
    ready: true,
    iLd: true,
    lBm: "paper",
    ml: {
      getStyle: () => ({
        layers: [{ id: "place-labels", type: "symbol", layout: { "text-field": ["get", "name"] } }],
      }),
      getSource: (id: string) => sources.get(id),
      addSource: (id: string, spec: any) => sources.set(id, { ...spec, setData: vi.fn() }),
      removeSource: (id: string) => sources.delete(id),
      getLayer: (id: string) => layers.get(id),
      addLayer: (spec: any) => layers.set(spec.id, spec),
      removeLayer: (id: string) => layers.delete(id),
      setLayoutProperty: vi.fn(),
      setPaintProperty,
      moveLayer,
      fitBounds: vi.fn(),
      on: vi.fn(),
      remove: vi.fn(),
    },
  });
  return { setPaintProperty, moveLayer };
}

const TEST_LAYERS = [
  {
    id: "flood-zones",
    label: "Flood Zones",
    visible: true,
    kind: "zone" as const,
    color: "#f2555a",
    group: "Hazards",
    description: "100-year coastal floodplain",
    features: [FLOOD_POLY],
    legendItems: [
      { label: "Zone AE", color: "#f2555a" },
      { label: "Zone X", color: "#f59e0b" },
    ],
  },
  {
    id: "tsunami-zones",
    label: "Tsunami Evacuation",
    visible: true,
    kind: "overlay" as const,
    color: "#0ea5e9",
    group: "Hazards",
    features: [FLOOD_POLY],
  },
  {
    id: "shelters",
    label: "Emergency Shelters",
    visible: true,
    kind: "overlay" as const,
    color: "#157a4f",
    group: "Response",
    features: [SHELTER_PT],
  },
];

beforeEach(() => {
  defineHonuaElements();
  registerHonuaSource("toc-sites", { features: PRIMARY_POINTS, colorField: "zone", layers: TEST_LAYERS });
});

afterEach(() => {
  document.body.innerHTML = "";
  unregisterHonuaSource("toc-sites");
  vi.restoreAllMocks();
});

it("renders collapsible layer groups, persists collapse state, and toggles whole groups", async () => {
  expect(HONUA_ELEMENT_ATTRIBUTES["honua-layer-list"]).toContain("allow-reorder");
  expect(HONUA_ELEMENT_ATTRIBUTES["honua-layer-list"]).toContain("show-opacity");
  expect(HONUA_ELEMENT_ATTRIBUTES["honua-layer-list"]).toContain("searchable");

  document.body.innerHTML = `<honua-exploration source="toc-sites"><honua-layer-list id="toc"></honua-layer-list></honua-exploration>`;
  await flush();
  const exp = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
  const toc = document.querySelector<HTMLElement>("#toc")!;

  const hazardGroup = toc.querySelector<HTMLElement>('[data-layer-group="Hazards"]')!;
  expect(hazardGroup.textContent).toContain("2/2");

  hazardGroup.querySelector<HTMLButtonElement>('[data-group-collapse="Hazards"]')!.click();
  expect(toc.querySelector('[data-layer-group="Hazards"] .honua-toc-group-body')?.hasAttribute("hidden")).toBe(true);

  exp.context.setSearch("North");
  await flush();
  expect(toc.querySelector('[data-layer-group="Hazards"] .honua-toc-group-body')?.hasAttribute("hidden")).toBe(true);

  toc.querySelector<HTMLButtonElement>('[data-group-toggle="Hazards"]')!.click();
  await flush();
  const hazardsAfterHide = exp.context.getSnapshot().layers.filter((l) => l.group === "Hazards");
  expect(hazardsAfterHide.every((l) => !l.visible)).toBe(true);
  expect(toc.querySelector('[data-layer-group="Hazards"]')?.textContent).toContain("0/2");

  toc.querySelector<HTMLButtonElement>('[data-group-toggle="Hazards"]')!.click();
  await flush();
  expect(
    exp.context
      .getSnapshot()
      .layers.filter((l) => l.group === "Hazards")
      .every((l) => l.visible),
  ).toBe(true);
});

it("updates layer opacity without losing slider focus and syncs paint opacity to <honua-map>", async () => {
  document.body.innerHTML = `<honua-exploration source="toc-sites"><honua-map id="m" basemap="paper"></honua-map><honua-layer-list id="toc"></honua-layer-list></honua-exploration>`;
  await flush();
  const exp = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
  const mapEl = document.querySelector<HonuaMapElement>("#m")!;
  const { setPaintProperty } = attachMockMapLibre(mapEl);
  exp.context.setLayerOpacity("flood-zones", 0.9);
  await flush();

  const toc = document.querySelector<HTMLElement>("#toc")!;
  toc.querySelector<HTMLButtonElement>('[data-layer-expand="flood-zones"]')!.click();
  const slider = toc.querySelector<HTMLInputElement>('input[data-layer-opacity="flood-zones"]')!;
  slider.focus();
  slider.value = "40";
  slider.dispatchEvent(new Event("input", { bubbles: true }));
  await flush();

  expect(exp.context.getSnapshot().layers.find((l) => l.id === "flood-zones")?.opacity).toBeCloseTo(0.4, 5);
  expect(toc.querySelector('input[data-layer-opacity="flood-zones"]')).toBe(slider);
  expect(document.activeElement).toBe(slider);
  expect(toc.querySelector('[data-opacity-readout="flood-zones"]')?.textContent).toBe("40%");
  expect(setPaintProperty).toHaveBeenCalledWith("honua-ctx-flood-zones-fill", "fill-opacity", expect.closeTo(0.072, 4));
  expect(setPaintProperty).toHaveBeenCalledWith("honua-ctx-flood-zones-line", "line-opacity", 0.4);

  exp.context.setVisualization({ kind: "extrusion", heightField: "height" });
  exp.context.setLayerOpacity("toc-sites", 0.5);
  await flush();
  expect(setPaintProperty).toHaveBeenCalledWith(
    "honua-primary-extrusion",
    "fill-extrusion-opacity",
    expect.closeTo(0.43, 4),
  );
});

it("reorders layers via up/down buttons and drag-and-drop and syncs MapLibre z-order below labels", async () => {
  document.body.innerHTML = `<honua-exploration source="toc-sites"><honua-map id="m" basemap="paper"></honua-map><honua-layer-list id="toc"></honua-layer-list></honua-exploration>`;
  await flush();
  const exp = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
  const { moveLayer } = attachMockMapLibre(document.querySelector<HonuaMapElement>("#m")!);
  const toc = document.querySelector<HTMLElement>("#toc")!;

  expect(exp.context.getSnapshot().layers.map((l) => l.id)).toEqual([
    "toc-sites",
    "flood-zones",
    "tsunami-zones",
    "shelters",
  ]);
  toc.querySelector<HTMLButtonElement>('[data-layer-move="up"][data-layer-target="flood-zones"]')!.click();
  await flush();
  expect(exp.context.getSnapshot().layers.map((l) => l.id)).toEqual([
    "flood-zones",
    "toc-sites",
    "tsunami-zones",
    "shelters",
  ]);
  expect(moveLayer).toHaveBeenCalledWith("honua-ctx-flood-zones-fill", "place-labels");
  expect(moveLayer).toHaveBeenCalledWith("honua-ctx-shelters-point", undefined);

  const srcItem = toc.querySelector<HTMLElement>('[data-toc-layer="shelters"]')!;
  const dstItem = toc.querySelector<HTMLElement>('[data-toc-layer="flood-zones"]')!;
  srcItem.dispatchEvent(new Event("dragstart", { bubbles: true }));
  dstItem.dispatchEvent(new Event("dragover", { bubbles: true, cancelable: true }));
  dstItem.dispatchEvent(new Event("drop", { bubbles: true, cancelable: true }));
  await flush();
  expect(exp.context.getSnapshot().layers[0].id).toBe("shelters");
});

it("marks a dragged layer and the one below it, also after new data", async () => {
  document.body.innerHTML = `<honua-exploration source="toc-sites"><honua-layer-list></honua-layer-list></honua-exploration>`;
  await flush();
  const { context } = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
  const row = (id: string) => document.querySelector<HTMLElement>(`[data-toc-layer="${id}"]`)!;
  const drag = (id: string, type: string) =>
    row(id).dispatchEvent(new Event(type, { bubbles: true, cancelable: true }));
  const marked = () => [row("shelters").matches(".is-dragging"), row("flood-zones").matches(".is-drag-over")];
  drag("shelters", "dragstart");
  drag("flood-zones", "dragover");
  expect(marked()).toEqual([true, true]);
  context.setLayerOpacity("tsunami-zones", 0.5);
  await flush();
  expect(marked()).toEqual([true, true]);
  drag("flood-zones", "dragleave");
  expect(marked()).toEqual([true, false]);
  drag("flood-zones", "dragover");
  drag("shelters", "dragend");
  expect(marked()).toEqual([false, false]);
});

it("zooms camera bounds to overlay and primary layer extents via zoomToLayer", async () => {
  document.body.innerHTML = `<honua-exploration source="toc-sites"><honua-layer-list id="toc"></honua-layer-list></honua-exploration>`;
  await flush();
  const exp = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
  const toc = document.querySelector<HTMLElement>("#toc")!;

  toc.querySelector<HTMLButtonElement>('[data-layer-zoom="flood-zones"]')!.click();
  await flush();
  expect(exp.context.getSnapshot().camera).toMatchObject({
    bounds: [-156.6, 20.7, -156.5, 20.8],
    duration: 550,
  });

  toc.querySelector<HTMLButtonElement>('[data-layer-zoom="toc-sites"]')!.click();
  await flush();
  expect(exp.context.getSnapshot().camera).toMatchObject({
    bounds: [-156.4, 20.85, -156.2, 20.95],
    duration: 550,
  });
});

it("renders inline legendItems and description, filters when searchable, and keeps input[data-layer-id] working", async () => {
  document.body.innerHTML = `<honua-exploration source="toc-sites"><honua-layer-list id="toc" searchable></honua-layer-list></honua-exploration>`;
  await flush();
  const exp = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
  const toc = document.querySelector<HTMLElement>("#toc")!;

  toc.querySelector<HTMLButtonElement>('[data-layer-expand="flood-zones"]')!.click();
  const details = toc.querySelector<HTMLElement>('[data-layer-details="flood-zones"]')!;
  expect(details.textContent).toContain("100-year coastal floodplain");
  expect(details.textContent).toContain("Zone AE");
  expect(details.textContent).toContain("Zone X");

  const searchIn = toc.querySelector<HTMLInputElement>("input[data-toc-search]")!;
  searchIn.focus();
  searchIn.value = "Shelter";
  searchIn.dispatchEvent(new Event("input", { bubbles: true }));
  expect(document.activeElement).toBe(searchIn);
  expect(toc.querySelectorAll("[data-toc-layer]")).toHaveLength(1);
  expect(toc.querySelector('[data-toc-layer="shelters"]')).not.toBeNull();

  const legacyCb = toc.querySelector<HTMLInputElement>('input[data-layer-id="shelters"]')!;
  legacyCb.checked = false;
  legacyCb.dispatchEvent(new Event("change", { bubbles: true }));
  await flush();
  expect(exp.context.getSnapshot().layers.find((l) => l.id === "shelters")?.visible).toBe(false);

  toc.querySelector<HTMLButtonElement>('[data-layer-toggle="shelters"]')!.click();
  await flush();
  expect(exp.context.getSnapshot().layers.find((l) => l.id === "shelters")?.visible).toBe(true);
});

it("keeps the buttons and the slider of a layer while other things change", async () => {
  document.body.innerHTML = `<honua-exploration source="toc-sites"><honua-layer-list id="toc"></honua-layer-list></honua-exploration>`;
  await flush();
  const { context } = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
  const toc = document.querySelector<HTMLElement>("#toc")!;
  toc.querySelector<HTMLButtonElement>('[data-layer-expand="flood-zones"]')!.click();
  const part = (selector: string) => toc.querySelector<HTMLInputElement>(selector)!;
  const [eye, slider] = ['[data-layer-toggle="flood-zones"]', '[data-layer-opacity="flood-zones"]'].map(part);
  slider.focus();
  context.toggleLayer("shelters", false);
  context.setLayerOpacity("flood-zones", 0.4);
  await flush();
  expect(part('[data-layer-toggle="flood-zones"]')).toBe(eye);
  expect(document.activeElement).toBe(slider);
  expect(slider.value).toBe("40");
  expect(toc.querySelector('[data-opacity-readout="flood-zones"]')?.textContent).toBe("40%");
});

it("normalizes padded layer group names when toggling visibility", async () => {
  document.body.innerHTML = `<honua-exploration source="toc-sites"><honua-layer-list id="toc"></honua-layer-list></honua-exploration>`;
  await flush();
  const exp = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
  const toc = document.querySelector<HTMLElement>("#toc")!;
  exp.context.registerLayer({
    id: "storm-surge",
    label: "Storm Surge",
    visible: true,
    kind: "overlay",
    group: " Hazards ",
    features: [FLOOD_POLY],
  });
  await flush();
  expect(exp.context.getSnapshot().layers.find((l) => l.id === "storm-surge")?.group).toBe("Hazards");
  toc.querySelector<HTMLButtonElement>('[data-group-toggle="Hazards"]')!.click();
  await flush();
  expect(exp.context.getSnapshot().layers.find((l) => l.id === "storm-surge")?.visible).toBe(false);
  exp.context.showLayerGroup(" Hazards ");
  await flush();
  expect(exp.context.getSnapshot().layers.find((l) => l.id === "storm-surge")?.visible).toBe(true);
});

it("disables and blocks zoom-to-layer when camera publishing is disallowed", async () => {
  document.body.innerHTML = `<honua-exploration source="toc-sites"><honua-layer-list id="toc" publish="layers"></honua-layer-list></honua-exploration>`;
  await flush();
  const exp = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
  const zoomBtn = document.querySelector<HTMLButtonElement>('#toc [data-layer-zoom="flood-zones"]')!;
  expect(zoomBtn.disabled).toBe(true);
  zoomBtn.disabled = false;
  zoomBtn.click();
  await flush();
  expect(exp.context.getSnapshot().camera).toBeNull();
});

it("orders primary and overlay groups consistently in SVG fallback mode", async () => {
  document.body.innerHTML = `<honua-exploration source="toc-sites"><honua-map id="m" basemap="paper"></honua-map></honua-exploration>`;
  await flush();
  const exp = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
  const mapEl = document.querySelector<HonuaMapElement>("#m")!;
  const readSvgOrder = () =>
    [...mapEl.querySelectorAll<SVGGElement>("svg g[data-honua-layer]")].map((g) => g.dataset.honuaLayer);

  expect(readSvgOrder()).toEqual(["shelters", "tsunami-zones", "flood-zones", "toc-sites"]);
  exp.context.reorderLayer("flood-zones", 0);
  await flush();
  expect(readSvgOrder()).toEqual(["shelters", "tsunami-zones", "toc-sites", "flood-zones"]);
});

it("invalidates MapLibre layer-order cache when rebuilding primary layers for a preset switch", async () => {
  document.body.innerHTML = `<honua-exploration source="toc-sites"><honua-map id="m" basemap="paper"></honua-map></honua-exploration>`;
  await flush();
  const exp = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
  const { moveLayer } = attachMockMapLibre(document.querySelector<HonuaMapElement>("#m")!);
  exp.context.reorderLayer("flood-zones", 0);
  await flush();
  moveLayer.mockClear();

  exp.context.setVisualization({ kind: "proportional-symbol", field: "height" });
  await flush();
  expect(moveLayer).toHaveBeenCalledWith("honua-ctx-flood-zones-fill", "place-labels");
});
