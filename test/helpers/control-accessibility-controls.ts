/**
 * Accessibility fixture mounts for the framework-neutral data export and
 * basemap switcher controls.
 */

import { append, settle } from "./control-accessibility-data.js";
import type { ControlState } from "./control-accessibility-states.js";

type Mount = (host: HTMLElement) => Promise<HTMLElement>;

const PARCEL_ROWS = [
  { id: 1, attributes: { name: "Lot 1", zone: "R1" }, geometry: { type: "Point", coordinates: [-157.86, 21.3] } },
  { id: 2, attributes: { name: "Lot 2", zone: "C2" }, geometry: { type: "Point", coordinates: [-157.85, 21.31] } },
];

export function dataExport(state: ControlState): Mount {
  return async (host) => {
    const control = append<HTMLElement & { rows?: unknown; fields?: unknown; maxRows?: number }>(
      host,
      "honua-data-export",
      { label: "Export parcels" },
    );
    control.fields = ["name", "zone"];
    control.rows = state === "empty" ? [] : PARCEL_ROWS;
    if (state === "error") control.maxRows = 1;
    if (state === "error" || state === "open")
      control.shadowRoot?.querySelector<HTMLButtonElement>("button[data-format='csv']")?.click();
    await settle();
    return control;
  };
}

const BASES = [
  { id: "streets", label: "Streets", kind: "vector", sources: {}, layers: [] },
  { id: "imagery", label: "Imagery", kind: "raster", sources: {}, layers: [] },
  { id: "topographic", label: "Topographic", kind: "vector", sources: {}, layers: [] },
];

export function basemapSwitcher(state: ControlState): Mount {
  return async (host) => {
    const control = append<HTMLElement & { bases?: unknown; value?: string }>(host, "honua-basemap-switcher", {
      label: "Basemaps",
    });
    control.bases = state === "empty" ? [] : BASES;
    if (state === "open") control.value = "imagery";
    await settle();
    return control;
  };
}

export const CONTROL_STATES_WITHOUT_A_FIXTURE: Readonly<Record<string, Partial<Record<ControlState, string>>>> = {
  "controls.basemap-switcher": {
    error:
      "The basemap switcher has no failure state: it renders the bases it is given as radio buttons, or an empty group without them.",
  },
};
