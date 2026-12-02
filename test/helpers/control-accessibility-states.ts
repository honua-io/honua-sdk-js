/**
 * Browser fixture for the demo-lineup accessibility scan: mounts each control
 * in its default, open, error and empty states, in the light or dark theme.
 * Bundled by `test/playwright/control-accessibility.spec.mjs`; no test runner
 * imports, so it runs in a plain page.
 */

import type { Result } from "../../src/contract/types.js";
import { defineHonuaBasemapSwitcher } from "../../src/controls/basemap-switcher.js";
import { defineHonuaCatalogPicker } from "../../src/controls/catalog-picker-element.js";
import type { HonuaCatalogPicker } from "../../src/controls/catalog-picker.js";
import { HonuaCatalogPicker as CatalogPicker } from "../../src/controls/catalog-picker.js";
import { defineHonuaDataExport } from "../../src/controls/data-export-element.js";
import { defineHonuaFilterBuilder } from "../../src/controls/filter-builder-element.js";
import { defineHonuaSwipeControl } from "../../src/controls/swipe-control.js";
import { createTemporalPlayback } from "../../src/map/temporal-playback.js";
import {
  type HonuaApplicationThemeTokens,
  mountHonuaApplication,
} from "../../src/web-components/application-context.js";
import { createHonuaWebComponentController, defineHonuaWebComponents } from "../../src/web-components/index.js";
import * as chrome from "./control-accessibility-chrome.js";
import { CLASSIC_SCANNED_CONTROLS, CLASSIC_STATES_WITHOUT_A_FIXTURE } from "./control-accessibility-classic.js";
import * as controls from "./control-accessibility-controls.js";
import {
  DAY,
  FILTER_FIELDS,
  ORIGIN,
  POINTS,
  SCHOOLS,
  START,
  append,
  catalogRecords,
  chartModel,
  filterRows,
  indicatorStatistic,
  overlayMap,
  sessionFile,
  settle,
} from "./control-accessibility-data.js";
import { featureEditor, featureInspection } from "./control-accessibility-editing.js";
import * as kit from "./control-accessibility-kit.js";
import * as probes from "./control-accessibility-probes.js";
import { coordinateConversion, featureTableRecords, mountBoundedTable } from "./control-accessibility-records.js";
import { SCENE_SCANNED_CONTROLS } from "./control-accessibility-scene-states.js";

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

function filterBuilder(state: ControlState): Mount {
  return async (host) => {
    const control = append<HTMLElement & { draft?: unknown; distinctValues?: unknown }>(host, "honua-filter-builder");
    control.distinctValues = async () => [];
    control.draft = { ownerId: "zoning", sourceId: "parcels", fields: FILTER_FIELDS, rows: filterRows(state) };
    await settle();
    return control;
  };
}

function chart(state: ControlState, kind: "bar" | "line" | "pie" = "bar"): Mount {
  return async (host) => {
    const control = append<HTMLElement & { chartModel?: unknown }>(host, "honua-chart", { label: "Parcels by zone" });
    control.chartModel = chartModel(state, kind);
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
  ...kit.KIT_STATES_WITHOUT_A_FIXTURE,
  ...chrome.CHROME_STATES_WITHOUT_A_FIXTURE,
  ...controls.CONTROL_STATES_WITHOUT_A_FIXTURE,
  ...CLASSIC_STATES_WITHOUT_A_FIXTURE,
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
  "web-components.feature-inspection": featureInspection,
  "web-components.feature-editor": featureEditor,
  "web-components.map": kit.map,
  "web-components.layer-list": kit.layerList,
  "web-components.legend": kit.legend,
  "web-components.feature-table": kit.featureTable,
  "web-components.search": kit.search,
  "web-components.editor": kit.editor,
  "web-components.basemap-control": kit.basemapControl,
  "web-components.measure-control": kit.measureControl,
  "web-components.sketch-control": kit.sketchControl,
  "web-components.print-export": kit.printExport,
  "web-components.map-status": kit.mapStatus,
  "web-components.action-panel": kit.actionPanel,
  "web-components.zoom": chrome.zoom,
  "web-components.home": chrome.home,
  "web-components.scale-bar": chrome.scaleBar,
  "web-components.compass": chrome.compass,
  "web-components.fullscreen": chrome.fullscreen,
  "web-components.attribution": chrome.attribution,
  "web-components.feature-pager": chrome.featurePager,
  "web-components.attachments": chrome.attachments,
  "web-components.scale-range": chrome.scaleRange,
  "web-components.directions": chrome.directions,
  "controls.data-export": controls.dataExport,
  "controls.basemap-switcher": controls.basemapSwitcher,
  ...SCENE_SCANNED_CONTROLS,
  "web-components.coordinate-conversion": coordinateConversion,
  "web-components.feature-table-records": featureTableRecords,
  ...CLASSIC_SCANNED_CONTROLS,
};

/** Apply the theme once, on the container, through the application mount path; every control inherits it. */
async function applyTheme(theme: ControlTheme, host: HTMLElement): Promise<void> {
  document.documentElement.style.colorScheme = theme;
  document.body.style.background = theme === "dark" ? (DARK_THEME.background ?? "") : "#ffffff";
  document.body.style.color = theme === "dark" ? (DARK_THEME.foreground ?? "") : "#172033";
  if (theme === "dark") await mountHonuaApplication({ host, register: false, theme: DARK_THEME });
}

async function mountControl(id: string, state: ControlState, theme: ControlTheme): Promise<void> {
  const mount = SCANNED_CONTROLS[id];
  if (!mount) throw new Error(`No accessibility fixture for ${id}`);
  await mountInto(mount(state), theme);
}

/** Mount a line or pie chart with its marks, for the scans that bars get through `mountControl`. */
async function mountChartKind(kind: "line" | "pie", theme: ControlTheme): Promise<void> {
  await mountInto(chart("default", kind), theme);
}

async function mountInto(mount: Mount, theme: ControlTheme): Promise<void> {
  const host = document.querySelector<HTMLElement>("main") ?? document.body;
  host.replaceChildren();
  const element = await mount(host);
  element.setAttribute("data-scanned", "");
  await applyTheme(theme, host);
  await settle();
}

defineHonuaWebComponents();
defineHonuaCatalogPicker();
defineHonuaFilterBuilder();
defineHonuaSwipeControl();
defineHonuaDataExport();
defineHonuaBasemapSwitcher();
(globalThis as { honuaAccessibilityFixture?: unknown }).honuaAccessibilityFixture = {
  mountControl,
  mountChartKind,
  mountBoundedTable,
  controlIds: Object.keys(SCANNED_CONTROLS),
  statesWithoutAFixture: STATES_WITHOUT_A_FIXTURE,
  ...probes,
};
