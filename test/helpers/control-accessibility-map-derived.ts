/**
 * Separate browser accessibility fixture for the map-style-derived `controls`
 * implementations of `<honua-legend>` (`controls.legend`) and
 * `<honua-layer-list>` (`controls.layer-list`).
 *
 * These two elements share custom-element tag names with the canonical
 * controller-driven `web-components` kit elements, so they must be registered
 * and scanned on their own page with a style-bearing MapLibre map double.
 */

import { HonuaLayerListElement, defineHonuaLayerList } from "../../src/controls/layer-list.js";
import { HonuaLegendElement, defineHonuaLegend } from "../../src/controls/legend.js";
import type { HonuaLayerListOverlay, HonuaLegendSection } from "../../src/controls/types.js";
import { append, settle } from "./control-accessibility-data.js";
import * as probes from "./control-accessibility-probes.js";
import { type ControlState, type ControlTheme, type Mount, mountInto } from "./control-accessibility-theme.js";

interface StyleLayerSpec {
  type: string;
  paint?: Record<string, unknown>;
  layout?: Record<string, unknown>;
}

interface StyleMapDouble {
  layers: Record<string, StyleLayerSpec>;
  getLayer(id: string): unknown;
  getPaintProperty(layerId: string, name: string): unknown;
  getLayoutProperty(layerId: string, name: string): unknown;
  setLayoutProperty(layerId: string, name: string, value: unknown): void;
  on(type: string, listener: () => void): void;
  off(type: string, listener: () => void): void;
  emit(type: string): void;
}

function createStyleMap(): StyleMapDouble {
  const listeners = new Map<string, Set<() => void>>();
  const layers: Record<string, StyleLayerSpec> = {
    "zoning-districts": {
      type: "fill",
      paint: {
        "fill-color": [
          "match",
          ["get", "district"],
          "Residential",
          "#facc15",
          "Agricultural",
          "#84cc16",
          "Business",
          "#ef4444",
          "#cbd5e1",
        ],
        "fill-outline-color": "#475569",
      },
      layout: { visibility: "visible" },
    },
    "parcels-fill": { type: "fill", layout: { visibility: "visible" } },
    "parcels-outline": { type: "line", layout: { visibility: "visible" } },
    "incident-points": { type: "circle", layout: { visibility: "none" } },
  };
  return {
    layers,
    getLayer: (id) => layers[id],
    getPaintProperty: (layerId, name) => layers[layerId]?.paint?.[name],
    getLayoutProperty: (layerId, name) => layers[layerId]?.layout?.[name],
    setLayoutProperty(layerId, name, value) {
      const layer = layers[layerId];
      if (!layer) throw new Error(`Layer "${layerId}" does not exist.`);
      layer.layout = { ...layer.layout, [name]: value };
    },
    on(type, listener) {
      const set = listeners.get(type) ?? new Set();
      set.add(listener);
      listeners.set(type, set);
    },
    off(type, listener) {
      listeners.get(type)?.delete(listener);
    },
    emit(type) {
      for (const listener of listeners.get(type) ?? []) listener();
    },
  };
}

const EXPLICIT_SECTIONS: readonly HonuaLegendSection[] = [
  {
    title: "Infrastructure",
    entries: [
      { label: "Arterial road", color: "#2563eb", shape: "line" },
      { label: "School", color: { fill: "#16a34a", outline: "#14532d" }, shape: "circle" },
    ],
  },
];

function controlsLegend(state: ControlState): Mount {
  return async (host) => {
    const attrs: Record<string, string> =
      state === "empty"
        ? { heading: "Legend" }
        : {
            heading: "Legend",
            layer: "zoning-districts",
            "layer-title": "Zoning districts",
            "auto-refresh": "",
            ...(state === "open" ? { "follow-layer-visibility": "" } : {}),
          };
    const control = append<HonuaLegendElement>(host, "honua-legend", attrs);
    if (state !== "empty") {
      control.map = createStyleMap();
      if (state === "open") control.entries = EXPLICIT_SECTIONS;
    }
    await settle();
    return control;
  };
}

const SEEDED_OVERLAYS: readonly HonuaLayerListOverlay[] = [
  { id: "parcels", label: "Parcels", layers: ["parcels-fill", "parcels-outline"], attribution: "County GIS" },
  { id: "incidents", label: "Incidents", layers: ["incident-points"] },
];

const UNSEEDED_OVERLAY: HonuaLayerListOverlay = {
  id: "flood-zones",
  label: "Flood zones",
  layers: ["flood-zones-fill"],
};

function controlsLayerList(state: ControlState): Mount {
  return async (host) => {
    const control = append<HonuaLayerListElement>(host, "honua-layer-list", {
      label: "Map overlays",
      "auto-refresh": "",
    });
    control.map = createStyleMap();
    if (state === "empty") {
      control.overlays = [];
      await settle();
      return control;
    }
    control.overlays = state === "open" ? [...SEEDED_OVERLAYS, UNSEEDED_OVERLAY] : SEEDED_OVERLAYS;
    if (state === "open") {
      control.shadowRoot?.querySelector<HTMLInputElement>("input[data-overlay-id='incidents']")?.click();
    }
    await settle();
    return control;
  };
}

export const MAP_DERIVED_STATES_WITHOUT_A_FIXTURE: Readonly<Record<string, Partial<Record<ControlState, string>>>> = {
  "controls.legend": {
    error:
      "The map-derived legend has no rendered failure state: a failed style derivation records deriveError and keeps rendering explicit sections or the empty list.",
  },
  "controls.layer-list": {
    error:
      "The map-derived layer list has no failure state: overlays whose style layers are missing render disabled with a not-seeded badge, and an unreadable overlays attribute renders the empty group.",
  },
};

export const MAP_DERIVED_SCANNED_CONTROLS: Readonly<Record<string, (state: ControlState) => Mount>> = {
  "controls.legend": controlsLegend,
  "controls.layer-list": controlsLayerList,
};

async function mountControl(id: string, state: ControlState, theme: ControlTheme): Promise<void> {
  const mount = MAP_DERIVED_SCANNED_CONTROLS[id];
  if (!mount) throw new Error(`No map-derived accessibility fixture for ${id}`);
  await mountInto(mount(state), theme);
}

defineHonuaLegend();
defineHonuaLayerList();
if (customElements.get("honua-legend") !== HonuaLegendElement) {
  throw new Error("Expected map-derived HonuaLegendElement to own honua-legend on this scan page.");
}
if (customElements.get("honua-layer-list") !== HonuaLayerListElement) {
  throw new Error("Expected map-derived HonuaLayerListElement to own honua-layer-list on this scan page.");
}

(globalThis as { honuaAccessibilityFixture?: unknown }).honuaAccessibilityFixture = {
  mountControl,
  controlIds: Object.keys(MAP_DERIVED_SCANNED_CONTROLS),
  statesWithoutAFixture: MAP_DERIVED_STATES_WITHOUT_A_FIXTURE,
  ...probes,
};
