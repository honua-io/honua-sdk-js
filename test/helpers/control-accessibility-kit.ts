/**
 * Accessibility fixture mounts for the controller-driven kit controls: the
 * map, its panels and its chrome, in their default, open, error and empty
 * states.
 */

import { createHonuaApplicationContext } from "../../src/web-components/application-context.js";
import { createHonuaWebComponentController } from "../../src/web-components/index.js";
import type { CreateHonuaWebComponentControllerOptions } from "../../src/web-components/types.js";
import { append, settle } from "./control-accessibility-data.js";
import type { ControlState } from "./control-accessibility-states.js";

type Mount = (host: HTMLElement) => Promise<HTMLElement>;
type Kit = HTMLElement & Record<string, unknown>;

const PARCELS = [
  { id: 1, sourceId: "parcels", title: "Lot 1", attributes: { name: "Lot 1", zone: "R1", acres: 2 } },
  { id: 2, sourceId: "parcels", title: "Lot 2", attributes: { name: "Lot 2", zone: "C2", acres: 5 } },
];

const MAP_STATE: CreateHonuaWebComponentControllerOptions = {
  status: "ready",
  layers: [
    { id: "parcels", title: "Parcels", sourceId: "parcels", visible: true, opacity: 1 },
    { id: "zoning", title: "Zoning", sourceId: "zoning", visible: false, opacity: 0.6 },
    { id: "streets", title: "Streets", type: "background", visible: true, metadata: { basemap: true } },
    { id: "imagery", title: "Imagery", type: "background", visible: false, metadata: { basemap: true } },
  ],
  legend: [
    { id: "residential", label: "Residential", color: "#1d4ed8", layerId: "parcels" },
    { id: "commercial", label: "Commercial", color: "#b42318", layerId: "parcels" },
  ],
  viewport: { center: [-157.86, 21.3], zoom: 12 },
  featuresBySource: { parcels: PARCELS },
  fieldsBySource: { parcels: ["name", "zone", "acres"] },
  searchFields: ["name"],
};

function mapController(overrides: CreateHonuaWebComponentControllerOptions = {}) {
  return createHonuaWebComponentController({ ...MAP_STATE, ...overrides });
}

function kitElement(host: HTMLElement, tag: string): Kit {
  return append<Kit>(host, tag, { label: tag.replace("honua-", "").replace("-", " ") });
}

async function settled(control: Kit): Promise<Kit> {
  await settle();
  return control;
}

function inShadow<T extends Element>(control: HTMLElement, selector: string): T | null {
  return control.shadowRoot?.querySelector<T>(selector) ?? null;
}

export function map(state: ControlState): Mount {
  return async (host) => {
    const control = kitElement(host, "honua-map");
    if (state === "error") control.setAttribute("package-url", "https://example.invalid/map.json");
    if (state === "default" || state === "open") control.controller = mapController();
    if (state === "open") inShadow<HTMLButtonElement>(control, "[data-zoom='in']")?.click();
    return settled(control);
  };
}

export function layerList(state: ControlState): Mount {
  return async (host) => {
    const control = kitElement(host, "honua-layer-list");
    control.controller = mapController(state === "empty" ? { layers: [] } : {});
    if (state === "open") inShadow<HTMLInputElement>(control, "input[type='checkbox']")?.click();
    return settled(control);
  };
}

export function legend(state: ControlState): Mount {
  return async (host) => {
    const control = kitElement(host, "honua-legend");
    if (state === "open") control.setAttribute("include-hidden", "");
    control.controller = mapController(state === "empty" ? { legend: [] } : {});
    return settled(control);
  };
}

export function featureTable(state: ControlState): Mount {
  return async (host) => {
    const control = kitElement(host, "honua-feature-table");
    control.setAttribute("source", "parcels");
    control.setAttribute("fields", "name,zone,acres");
    control.controller = mapController(state === "empty" ? { featuresBySource: { parcels: [] } } : {});
    if (state === "error") control.applicationContext = createHonuaApplicationContext({ status: "failed" });
    if (state === "open") inShadow<HTMLButtonElement>(control, "button[data-sort-field]")?.click();
    return settled(control);
  };
}

async function submitSearch(control: HTMLElement, query: string): Promise<void> {
  const input = inShadow<HTMLInputElement>(control, "input[name='q']");
  if (!input) return;
  input.value = query;
  input.form?.requestSubmit();
  await settle();
}

export function search(state: ControlState): Mount {
  return async (host) => {
    const control = kitElement(host, "honua-search");
    control.controller = mapController();
    if (state === "error") {
      control.geocoder = {
        forwardGeocode: async () => {
          throw new Error("geocoder offline");
        },
      };
      await submitSearch(control, "Kapiolani");
    }
    if (state === "open") await submitSearch(control, "Lot");
    if (state === "empty") await submitSearch(control, "No such parcel");
    return settled(control);
  };
}

const EDITABLE = { canCreate: true, canUpdate: true, canDelete: true, readOnly: false };

export function editor(state: ControlState): Mount {
  return async (host) => {
    const control = kitElement(host, "honua-editor");
    if (state === "empty") return settled(control);
    const status = state === "error" ? "error" : "ready";
    const controller = mapController({ editor: { sourceId: "parcels", status, capabilities: EDITABLE } });
    if (state === "open") controller.selectFeature({ sourceId: "parcels", featureId: 1, feature: PARCELS[0] });
    control.controller = controller;
    return settled(control);
  };
}

export function basemapControl(state: ControlState): Mount {
  return async (host) => {
    const control = kitElement(host, "honua-basemap-control");
    const layers = MAP_STATE.layers?.filter((layer) => state !== "empty" || !layer.metadata?.basemap);
    control.controller = mapController({ layers });
    if (state === "open") inShadow<HTMLButtonElement>(control, "button[aria-pressed='false']")?.click();
    return settled(control);
  };
}

const MEASURE_PROVIDER = { startMode: () => ({ mode: "distance", status: "ready", value: 1250, unit: "m" }) };
const SKETCH_PROVIDER = { startMode: () => undefined };

export function measureControl(state: ControlState): Mount {
  return async (host) => {
    const control = kitElement(host, "honua-measure-control");
    const provider = state === "error" ? {} : { measurementGeometry: MEASURE_PROVIDER };
    if (state !== "empty") control.controller = mapController(provider as CreateHonuaWebComponentControllerOptions);
    if (state === "open") inShadow<HTMLButtonElement>(control, "[data-measure-mode='distance']")?.click();
    return settled(control);
  };
}

export function sketchControl(state: ControlState): Mount {
  return async (host) => {
    const control = kitElement(host, "honua-sketch-control");
    const provider = state === "error" ? {} : { sketchGeometry: SKETCH_PROVIDER };
    if (state !== "empty") control.controller = mapController(provider as CreateHonuaWebComponentControllerOptions);
    if (state === "open") inShadow<HTMLButtonElement>(control, "button[aria-pressed='false']")?.click();
    return settled(control);
  };
}

export function printExport(state: ControlState): Mount {
  return async (host) => {
    const control = kitElement(host, "honua-print-export");
    if (state !== "empty") control.controller = mapController();
    if (state === "open") inShadow<HTMLButtonElement>(control, "[data-export-kind='print']")?.click();
    if (state === "error") inShadow<HTMLButtonElement>(control, "[data-export-kind='snapshot']")?.click();
    return settled(control);
  };
}

export function mapStatus(state: ControlState): Mount {
  return async (host) => {
    const control = kitElement(host, "honua-map-status");
    if (state === "default") control.controller = mapController();
    return settled(control);
  };
}

const ACTIONS = [
  { id: "report", label: "Report an issue" },
  { id: "share", label: "Share this view" },
  { id: "archive", label: "Archive", disabled: true },
];

export function actionPanel(state: ControlState): Mount {
  return async (host) => {
    const control = kitElement(host, "honua-action-panel");
    if (state !== "empty") control.setAttribute("actions", JSON.stringify(ACTIONS));
    control.controller = mapController();
    return settled(control);
  };
}

/** States a kit control does not have, with the reason. */
export const KIT_STATES_WITHOUT_A_FIXTURE: Readonly<Record<string, Partial<Record<ControlState, string>>>> = {
  "web-components.layer-list": {
    error: "The layer list has no failure state: it lists the layers it is given, or says there are none.",
  },
  "web-components.legend": {
    error: "The legend has no failure state: it lists the entries it is given, or says there are none.",
  },
  "web-components.basemap-control": {
    error:
      "The basemap control has no failure state: with fewer than two basemap layers it renders its unavailable message, which the empty state covers.",
  },
  "web-components.map-status": {
    open: "The map status bar has no panel to open: it shows the scale, the attribution and a fullscreen button.",
    error: "The map status bar has no failure state: without a map it shows the default scale and attribution.",
  },
  "web-components.action-panel": {
    open: "The action panel has no panel to open: it lists its actions as buttons.",
    error: "The action panel has no failure state: an unreadable actions attribute renders the empty state.",
  },
};
