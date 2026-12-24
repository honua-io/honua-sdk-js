// @vitest-environment jsdom
import { filter } from "@honua/sdk";
import { type HonuaExplorationElement, defineHonuaElements } from "@honua/ui";
import type { Feature, Point } from "geojson";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const OWN_STYLE = "https://tiles.example.org/own.json";
const OTHER_STYLE = "https://elsewhere.example.net/style.json";
const NOT_A_COLOR = "red; margin: 1px";

const parcels: Feature<Point>[] = ["A", "B", "B"].map((zone, id) => ({
  type: "Feature",
  id,
  geometry: { type: "Point", coordinates: [id, 0] },
  properties: { zone },
}));

const hashOf = (link: Readonly<Record<string, unknown>>) =>
  `#${new URLSearchParams(
    Object.entries(link).map(([key, value]) => [key, typeof value === "string" ? value : JSON.stringify(value)]),
  )}`;

function follow(link: Readonly<Record<string, unknown>>): void {
  window.history.replaceState(null, "", hashOf(link));
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

function openPage(link: Readonly<Record<string, unknown>>, content = ""): HonuaExplorationElement {
  window.history.replaceState(null, "", hashOf(link));
  document.body.innerHTML = `<honua-exploration sync-url>${content}</honua-exploration>`;
  return document.querySelector<HonuaExplorationElement>("honua-exploration")!;
}

beforeEach(() => defineHonuaElements());
afterEach(() => {
  document.body.innerHTML = "";
  window.history.replaceState(null, "", window.location.pathname);
  vi.restoreAllMocks();
});

const basemapOf = (basemap: string, content?: string) => openPage({ basemap }, content).context.getSnapshot().basemap;

describe("the basemap of a shared link", () => {
  it.each(["dark", "Satellite", "light", "none"])("can be the built-in basemap %s", (name) => {
    expect(basemapOf(name)).toBe(name);
  });

  it.each([OTHER_STYLE, "//elsewhere.example.net/style.json", "/style.json", "constructor"])(
    "stays the one of the application when the link names %s",
    (address) => {
      expect(basemapOf(address)).toBe("daylight");
      expect(basemapOf(address, `<honua-map basemap="${OWN_STYLE}"></honua-map>`)).toBe(OWN_STYLE);
    },
  );

  it.each([
    `<honua-map basemap="${OWN_STYLE}"></honua-map>`,
    `<honua-map basemap-switcher="paper, ${OWN_STYLE}"></honua-map>`,
    `<honua-basemap-switcher presets="paper, ${OWN_STYLE}"></honua-basemap-switcher>`,
    `<honua-story><honua-story-step basemap="${OWN_STYLE}"></honua-story-step></honua-story>`,
  ])("can be a style that the page offers in %s", (content) => {
    expect(basemapOf(OWN_STYLE, content)).toBe(OWN_STYLE);
  });
});

describe("the basemap that a shared link names", () => {
  it.each([
    `<honua-basemap-switcher for="main" presets="paper, ${OWN_STYLE}"></honua-basemap-switcher>`,
    `<honua-map exploration="main" basemap-switcher="paper, ${OWN_STYLE}"></honua-map>`,
  ])("can be a style that is offered beside the exploration in %s", (content) => {
    window.history.replaceState(null, "", hashOf({ basemap: OWN_STYLE }));
    document.body.innerHTML = `${content}<honua-exploration id="main" sync-url></honua-exploration>`;
    const dashboard = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
    expect(dashboard.context.getSnapshot().basemap).toBe(OWN_STYLE);
  });

  it("can be a style that is offered inside a web component of the application", () => {
    window.history.replaceState(null, "", hashOf({ basemap: OWN_STYLE }));
    const host = document.body.appendChild(document.createElement("div"));
    const root = host.attachShadow({ mode: "open" });
    const switcher = `<honua-basemap-switcher presets="paper, ${OWN_STYLE}"></honua-basemap-switcher>`;
    root.innerHTML = `<honua-exploration sync-url>${switcher}</honua-exploration>`;
    const dashboard = root.querySelector<HonuaExplorationElement>("honua-exploration")!;
    expect(dashboard.context.getSnapshot().basemap).toBe(OWN_STYLE);
  });

  it("can be a style of an element that the page has not read yet", () => {
    vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
    const dashboard = openPage({ basemap: OWN_STYLE });
    dashboard.innerHTML = `<honua-basemap-switcher presets="${OWN_STYLE}"></honua-basemap-switcher>`;
    document.dispatchEvent(new Event("DOMContentLoaded"));
    expect(dashboard.context.getSnapshot().basemap).toBe(OWN_STYLE);
  });
});

const styleOf = (viz: unknown) => openPage({ viz }).context.getSnapshot().visualization;

describe("the style of a shared link", () => {
  it("keeps valid colors", () => {
    const viz = {
      kind: "categorical",
      field: "zone",
      categories: { A: "#0b7285", B: "rebeccapurple", C: "rgb(10 20 30 / 50%)", D: "hsla(120deg, 50%, 50%, 0.4)" },
      palette: ["#fff", "#11223344"],
      nullColor: "transparent",
      opacity: 0.5,
    };
    expect(styleOf(viz)).toEqual(viz);
  });

  it.each([NOT_A_COLOR, "not-a-color", "#12345", "url(a.png)", "var(--x)", "inherit", 7])(
    "leaves out the color %s",
    (color) => {
      const colors = { otherColor: color, nullColor: color, fallbackColor: color, palette: ["#fff", color] };
      const preset = { kind: "categorical", field: "zone", ...colors, categories: { A: color, B: "#0b7285" } };
      expect(styleOf(preset)).toEqual({ kind: "categorical", field: "zone", categories: { B: "#0b7285" } });
      expect(styleOf({ kind: "cluster", color })).toEqual({ kind: "cluster" });
    },
  );
});

describe("the style that a shared link describes", () => {
  it("leaves out numbers and names of another type", () => {
    const viz = { kind: "choropleth", field: "zone", breaks: [1, "2"], opacity: "1", classes: null, unit: {} };
    expect(styleOf(viz)).toEqual({ kind: "choropleth", field: "zone" });
  });

  it.each([null, "choropleth", { kind: "other" }, { kind: 1 }])("is ignored when it is %j", (viz) => {
    expect(styleOf(viz)).toBeNull();
  });

  it("colors a legend only with colors", async () => {
    const viz = { kind: "categorical", field: "zone", categories: { A: NOT_A_COLOR, B: "#0b7285" } };
    const dashboard = openPage({ viz }, "<honua-legend></honua-legend>");
    dashboard.setFeatures(parcels, "parcels");
    await new Promise((done) => setTimeout(done, 30));
    const swatches = [...dashboard.querySelectorAll<HTMLElement>(".honua-swatch")];
    expect(swatches.length).toBeGreaterThan(1);
    for (const { style } of swatches) expect(style.margin).toBe("");
  });
});

describe("the filters of a shared link", () => {
  const everything = filter.isNotNull("zone");
  const inZoneA = filter.eq("zone", "A");

  function openFiltered() {
    const dashboard = openPage({});
    dashboard.setFeatures(parcels, "parcels");
    dashboard.context.setFilter("base", inZoneA);
    dashboard.context.setFilter("district", inZoneA, { pinned: true });
    dashboard.context.setSpatialFilter("draw", { type: "Point", coordinates: [0, 0] }, { pinned: true });
    return dashboard.context;
  }

  it("leave the base filter and the pinned filters of the application unchanged", () => {
    const context = openFiltered();
    const { filterClauses } = context.getSnapshot();
    const owners = ["base", "district", ["base"], ["district"]];
    follow({ filters: owners.map((ownerId) => ({ ownerId, expr: everything })), draw: "0,0;5,0;5,5" });
    expect(context.getSnapshot().filterClauses).toEqual(filterClauses);
  });

  it("are added to those of the application", () => {
    const context = openFiltered();
    follow({ filters: [{ ownerId: "legend", expr: everything, label: "All" }] });
    expect(Object.keys(context.getSnapshot().filterClauses)).toEqual(["base", "district", "draw", "legend"]);
  });
});
