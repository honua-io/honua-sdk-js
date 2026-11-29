/**
 * Browser fixture for the demo-lineup accessibility scan: mounts each control
 * in its default, open, error and empty states, in the light or dark theme.
 * Bundled by `test/playwright/control-accessibility.spec.mjs`; no test runner
 * imports, so it runs in a plain page.
 */

import type { Result } from "../../src/contract/types.js";
import { defineHonuaCatalogPicker } from "../../src/controls/catalog-picker-element.js";
import type { HonuaCatalogPicker } from "../../src/controls/catalog-picker.js";
import { HonuaCatalogPicker as CatalogPicker } from "../../src/controls/catalog-picker.js";
import { defineHonuaFilterBuilder } from "../../src/controls/filter-builder-element.js";
import { defineHonuaSwipeControl } from "../../src/controls/swipe-control.js";
import { createTemporalPlayback } from "../../src/map/temporal-playback.js";
import {
  type HonuaApplicationThemeTokens,
  mountHonuaApplication,
} from "../../src/web-components/application-context.js";
import { createHonuaWebComponentController, defineHonuaWebComponents } from "../../src/web-components/index.js";
import * as probes from "./control-accessibility-probes.js";

export type ControlState = "default" | "open" | "error" | "empty";
export type ControlTheme = "light" | "dark";

export const DARK_THEME: HonuaApplicationThemeTokens = {
  background: "#0f172a",
  surface: "#1e293b",
  foreground: "#e2e8f0",
  muted: "#a3b1c6",
  border: "#64748b",
  accent: "#93c5fd",
  accentForeground: "#0f172a",
  danger: "#fca5a5",
  colorScheme: "dark",
};

type Mount = (host: HTMLElement) => Promise<HTMLElement>;

const DAY = 24 * 60 * 60 * 1000;
const START = Date.parse("2026-06-01T00:00:00Z");
const ORIGIN = [-157.858, 21.306] as const;
const SCHOOLS: Result["features"] = [
  { attributes: { id: 1, name: "Far School" }, geometry: { x: -157.84, y: 21.306 } },
  { attributes: { id: 2, name: "Near School" }, geometry: { type: "Point", coordinates: [-157.857, 21.306] } },
];
const POINTS = JSON.stringify({
  type: "FeatureCollection",
  features: [{ type: "Feature", geometry: { type: "Point", coordinates: [-157.8, 21.3] }, properties: {} }],
});

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 30));
}

function append<T extends HTMLElement>(host: HTMLElement, tag: string, attributes: Record<string, string> = {}): T {
  const element = document.createElement(tag) as T;
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  host.append(element);
  return element;
}

function overlayMap() {
  const sources = new Map<string, unknown>();
  const layers = new Map<string, unknown>();
  return {
    addSource: (id: string, source: unknown) => sources.set(id, source),
    getSource: (id: string) => sources.get(id),
    removeSource: (id: string) => sources.delete(id),
    addLayer: (layer: { id: string }) => layers.set(layer.id, layer),
    getLayer: (id: string) => layers.get(id),
    removeLayer: (id: string) => layers.delete(id),
    setLayoutProperty: () => undefined,
    setPaintProperty: () => undefined,
  };
}

function sessionFile(name: string, text: string) {
  return {
    name,
    size: text.length,
    text: async () => text,
    arrayBuffer: async () => new TextEncoder().encode(text).buffer as ArrayBuffer,
  };
}

function timeSlider(state: ControlState): Mount {
  return async (host) => {
    const slider = append<HTMLElement & { playback?: unknown; histogram?: unknown }>(host, "honua-time-slider", {
      label: "Incident time",
    });
    if (state === "empty") return slider;
    if (state === "error") {
      slider.setAttribute("unavailable-reason", "This layer has no time field.");
      return slider;
    }
    slider.playback = createTemporalPlayback({
      extent: [START, START + 14 * DAY],
      windowMs: DAY,
      apply: () => undefined,
    });
    if (state === "open") {
      slider.setAttribute("window-presets", "1d,2d,all");
      slider.histogram = Array.from({ length: 7 }, (_, index) => ({
        start: START + index * 2 * DAY,
        end: START + (index + 1) * 2 * DAY,
        count: index + 1,
      }));
    }
    return slider;
  };
}

function locate(state: ControlState): Mount {
  return async (host) => {
    const coordinates: Record<string, string> =
      state === "error" || state === "empty" ? {} : { latitude: "21.3", longitude: "-157.86", zoom: "12" };
    const control = append<HTMLElement & { controller?: unknown }>(host, "honua-locate-control", {
      label: "Find my location",
      ...coordinates,
    });
    if (state !== "empty") control.controller = createHonuaWebComponentController({});
    if (state === "open" || state === "error") {
      control.shadowRoot?.querySelector<HTMLButtonElement>("button")?.click();
      await settle();
    }
    return control;
  };
}

function swipe(state: ControlState): Mount {
  return async (host) => {
    const container = append<HTMLDivElement>(host, "div");
    container.style.cssText = "position:relative;inline-size:320px;block-size:160px;";
    const top = append<HTMLDivElement>(container, "div");
    top.style.cssText = "position:absolute;inset:0;";
    const control = append<HTMLElement & { topMap?: unknown; position?: number }>(container, "honua-swipe-control", {
      label: "Compare plans",
      "top-label": "Adopted plan",
      "bottom-label": "Proposed plan",
    });
    if (state === "empty") return control;
    control.topMap = { getContainer: () => top };
    if (state === "open") control.position = 30;
    return control;
  };
}

function indicatorStatistic(state: ControlState) {
  const artifact = {
    kind: "aggregate",
    title: "Open inspections",
    measure: { label: "Open inspections", precision: 0 },
    marks: [{ value: state === "empty" ? null : 42 }],
  };
  const status = state === "error" ? "error" : state === "open" ? "loading" : "ready";
  return {
    status,
    ...(status === "ready" ? { artifact } : {}),
    ...(status === "error" ? { error: new Error("statistic failed") } : {}),
    subscribe: () => () => undefined,
  };
}

function indicator(state: ControlState): Mount {
  return async (host) => {
    const control = append<HTMLElement & { statistic?: unknown }>(host, "honua-indicator", {
      label: "Open inspections",
    });
    control.statistic = indicatorStatistic(state);
    return control;
  };
}

function nearbyLayers(state: ControlState) {
  const features = state === "empty" ? [] : SCHOOLS;
  return [
    {
      id: "schools",
      title: "Schools",
      source: {
        async query(): Promise<Result> {
          if (state === "error") throw new Error("query failed");
          return { features, exceededTransferLimit: false };
        },
      },
    },
  ];
}

function nearby(state: ControlState): Mount {
  return async (host) => {
    const control = append<HTMLElement & { layers?: unknown; origin?: unknown }>(host, "honua-nearby", {
      label: "Nearby schools",
    });
    control.layers = nearbyLayers(state);
    control.origin = ORIGIN;
    await settle();
    if (state === "open") control.shadowRoot?.querySelector<HTMLButtonElement>("button")?.focus();
    return control;
  };
}

function addData(state: ControlState): Mount {
  return async (host) => {
    const control = append<
      HTMLElement & { map?: unknown; controller?: unknown; addFile?(file: unknown): Promise<unknown> }
    >(host, "honua-add-data", { label: "Add data" });
    if (state === "empty") return control;
    control.map = overlayMap();
    control.controller = createHonuaWebComponentController({});
    if (state === "open") await control.addFile?.(sessionFile("parks.geojson", POINTS));
    if (state === "error") await control.addFile?.(sessionFile("broken.geojson", "{"));
    return control;
  };
}

function bookmarks(state: ControlState): Mount {
  return async (host) => {
    const viewport = { center: [-157.86, 21.3], zoom: 12 };
    const list =
      state === "empty"
        ? "[]"
        : JSON.stringify([
            { id: "downtown", label: "Downtown", viewport },
            { id: "harbor", label: "Harbor", viewport },
          ]);
    const control = append<HTMLElement & { controller?: unknown }>(host, "honua-bookmarks", {
      label: "Bookmarks",
      bookmarks: list,
    });
    control.controller = createHonuaWebComponentController({});
    if (state === "open") control.shadowRoot?.querySelector<HTMLButtonElement>("button")?.focus();
    return control;
  };
}

function catalogRecords(query: string) {
  if (query === "empty") return { features: [] };
  if (query === "error") throw new Error("catalog failed");
  return {
    features: ["Parcels", "Zoning"].map((title) => ({
      id: title,
      properties: { title, description: `${title} layer`, themes: ["Planning"], formats: ["GeoJSON"] },
    })),
  };
}

async function searchCatalog(control: HTMLElement, query: string): Promise<void> {
  const input = control.shadowRoot?.querySelector<HTMLInputElement>("input[type=search]");
  if (!input) return;
  input.value = query;
  input.form?.requestSubmit();
  await settle();
}

function catalogPicker(state: ControlState): Mount {
  return async (host) => {
    const control = append<HTMLElement & { picker?: HonuaCatalogPicker }>(host, "honua-catalog-picker");
    control.picker = new CatalogPicker({
      collectionId: "datasets",
      facets: ["theme", "format"],
      client: { searchOgcRecords: async (options: { q?: string }) => catalogRecords(options.q ?? "") } as never,
      resolve: async () => undefined,
    });
    if (state === "open") await searchCatalog(control, "parcels");
    if (state === "error") await searchCatalog(control, "error");
    if (state === "empty") await searchCatalog(control, "empty");
    return control;
  };
}

const FILTER_FIELDS = [
  { name: "acres", label: "Acres", type: "number" },
  {
    name: "zone",
    label: "Zone",
    type: "string",
    domain: [
      { value: "R1", label: "Residential" },
      { value: "C2", label: "Commercial" },
    ],
  },
];

function filterRows(state: ControlState) {
  if (state === "empty") return [];
  if (state === "open") return [{ field: "zone", operator: "in", values: ["R1"] }];
  if (state === "error") return [{ field: "acres", operator: "between", values: ["40", "2"] }];
  return [{ field: "zone", operator: "eq", value: "R1" }];
}

function filterBuilder(state: ControlState): Mount {
  return async (host) => {
    const control = append<HTMLElement & { draft?: unknown; distinctValues?: unknown }>(host, "honua-filter-builder");
    control.distinctValues = async () => [];
    control.draft = { ownerId: "zoning", sourceId: "parcels", fields: FILTER_FIELDS, rows: filterRows(state) };
    await settle();
    return control;
  };
}

function chartModel(state: ControlState) {
  if (state === "empty") return { id: "zones", title: "Parcels by zone", kind: "bar", status: "ready", data: [] };
  if (state === "error")
    return { id: "zones", title: "Parcels by zone", kind: "bar", status: "error", message: "Chart query failed." };
  return {
    id: "zones",
    title: "Parcels by zone",
    kind: "bar",
    status: "ready",
    data: [
      { label: "Residential", value: 120 },
      { label: "Commercial", value: 45 },
    ],
  };
}

function chart(state: ControlState): Mount {
  return async (host) => {
    const control = append<HTMLElement & { chartModel?: unknown }>(host, "honua-chart", { label: "Parcels by zone" });
    control.chartModel = chartModel(state);
    if (state === "open") control.shadowRoot?.querySelector<HTMLButtonElement>("[data-chart-mark]")?.click();
    return control;
  };
}

function exploration(state: ControlState): Mount {
  return async (host) => {
    if (state === "default" || state === "open") (await chart(state)(host)).setAttribute("exploration", "scan-view");
    const context = append<HTMLElement & { interactions?: unknown }>(host, "honua-exploration", { id: "scan-view" });
    if (state === "error") context.interactions = "not a block";
    return context;
  };
}

function sunStudy(state: ControlState): Mount {
  return async (host) => {
    const place = { longitude: "-157.8583", latitude: "21.3069", date: "2026-06-21" };
    const attributes: Record<string, Record<string, string>> = {
      default: { ...place, "time-zone": "Pacific/Honolulu", time: "15:00" },
      open: { ...place, "time-zone": "Pacific/Honolulu", time: "23:00" },
      error: { ...place, "time-zone": "Not/A_Zone", time: "15:00" },
      empty: {},
    };
    return append<HTMLElement>(host, "honua-sun-study", { label: "Sun and shadows", ...attributes[state] });
  };
}

/** States a control does not have, with the reason; the scan skips exactly these. */
export const STATES_WITHOUT_A_FIXTURE: Readonly<Record<string, Partial<Record<ControlState, string>>>> = {
  "controls.swipe-control": {
    error:
      "The swipe control has no failure state: it clips the map it is given, or renders the empty state without one.",
  },
  "web-components.bookmarks": {
    error: "Bookmarks have no failure state: an unreadable bookmarks attribute renders the empty state.",
  },
};

/** Every scanned control, by catalog id, with a mount for each state. */
export const SCANNED_CONTROLS: Readonly<Record<string, (state: ControlState) => Mount>> = {
  "web-components.time-slider": timeSlider,
  "web-components.locate-control": locate,
  "controls.swipe-control": swipe,
  "web-components.indicator": indicator,
  "web-components.nearby": nearby,
  "web-components.add-data": addData,
  "web-components.bookmarks": bookmarks,
  "controls.catalog-picker": catalogPicker,
  "controls.filter-builder": filterBuilder,
  "web-components.chart": chart,
  "web-components.exploration": exploration,
  "web-components.sun-study": sunStudy,
};

/** Apply the theme through the application mount path, which writes the tokens onto each control host. */
async function applyTheme(theme: ControlTheme, host: HTMLElement): Promise<void> {
  document.documentElement.style.colorScheme = theme;
  document.body.style.background = theme === "dark" ? (DARK_THEME.background ?? "") : "#ffffff";
  document.body.style.color = theme === "dark" ? (DARK_THEME.foreground ?? "") : "#172033";
  if (theme === "light") return;
  const controls = [...host.querySelectorAll<HTMLElement>("*")].filter((element) =>
    element.localName.startsWith("honua-"),
  );
  await Promise.all(
    controls.map((control) => mountHonuaApplication({ host: control, register: false, theme: DARK_THEME })),
  );
}

async function mountControl(id: string, state: ControlState, theme: ControlTheme): Promise<void> {
  const mount = SCANNED_CONTROLS[id];
  if (!mount) throw new Error(`No accessibility fixture for ${id}`);
  const host = document.querySelector<HTMLElement>("main") ?? document.body;
  host.replaceChildren();
  const element = await mount(state)(host);
  element.setAttribute("data-scanned", "");
  await applyTheme(theme, host);
  await settle();
}

defineHonuaWebComponents();
defineHonuaCatalogPicker();
defineHonuaFilterBuilder();
defineHonuaSwipeControl();
(globalThis as { honuaAccessibilityFixture?: unknown }).honuaAccessibilityFixture = {
  mountControl,
  controlIds: Object.keys(SCANNED_CONTROLS),
  statesWithoutAFixture: STATES_WITHOUT_A_FIXTURE,
  ...probes,
};
