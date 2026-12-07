/**
 * Accessibility fixture mount for `<honua-measurement>` (`web-components.measurement`),
 * backed by a MapLibre-shaped map double that accepts click/dblclick drawing handlers
 * and GeoJSON sketch overlays.
 */

import type { HonuaMeasurementElement } from "../../src/web-components/measurement.js";
import { append, settle } from "./control-accessibility-data.js";
import type { ControlState, Mount } from "./control-accessibility-theme.js";

export interface MeasurementMapDouble {
  on(type: string, listener: (event?: unknown) => void): void;
  off(type: string, listener: (event?: unknown) => void): void;
  emit(type: string, event?: unknown): void;
  click(lng: number, lat: number): void;
  dblclick(lng: number, lat: number): void;
  doubleClickZoom: { isEnabled(): boolean; disable(): void; enable(): void };
  addSource(id: string, source: { data?: unknown }): void;
  getSource(id: string): { data?: unknown; setData(next: unknown): void } | undefined;
  removeSource(id: string): void;
  addLayer(layer: { id: string }): void;
  getLayer(id: string): unknown;
  removeLayer(id: string): void;
}

export function createMeasurementMap(): MeasurementMapDouble {
  const listeners = new Map<string, Set<(event?: unknown) => void>>();
  const sources = new Map<string, { data?: unknown; setData(next: unknown): void }>();
  const layers = new Map<string, unknown>();
  let zoomEnabled = true;

  const map: MeasurementMapDouble = {
    on(type, listener) {
      const set = listeners.get(type) ?? new Set();
      set.add(listener);
      listeners.set(type, set);
    },
    off(type, listener) {
      listeners.get(type)?.delete(listener);
    },
    emit(type, event) {
      for (const listener of listeners.get(type) ?? []) listener(event);
    },
    click(lng, lat) {
      map.emit("click", { lngLat: { lng, lat } });
    },
    dblclick(lng, lat) {
      map.emit("dblclick", { lngLat: { lng, lat }, preventDefault: () => undefined });
    },
    doubleClickZoom: {
      isEnabled: () => zoomEnabled,
      disable: () => {
        zoomEnabled = false;
      },
      enable: () => {
        zoomEnabled = true;
      },
    },
    addSource(id, source) {
      const stored = {
        data: source.data,
        setData(next: unknown) {
          stored.data = next;
        },
      };
      sources.set(id, stored);
    },
    getSource: (id) => sources.get(id),
    removeSource: (id) => {
      sources.delete(id);
    },
    addLayer: (layer) => {
      layers.set(layer.id, layer);
    },
    getLayer: (id) => layers.get(id),
    removeLayer: (id) => {
      layers.delete(id);
    },
  };
  return map;
}

export function measurement(state: ControlState): Mount {
  return async (host) => {
    const control = append<HonuaMeasurementElement>(host, "honua-measurement", { label: "Measure" });
    if (state === "empty") return control;
    const map = createMeasurementMap();
    control.map = map;
    if (state === "open") {
      control.shadowRoot?.querySelector<HTMLButtonElement>("button[data-measure-mode='distance']")?.click();
      map.click(-157.858, 21.307);
      map.click(-157.848, 21.307);
    }
    if (state === "error") {
      control.shadowRoot?.querySelector<HTMLButtonElement>("button[data-measure-mode='area']")?.click();
      map.click(-157.86, 21.3);
      map.click(-157.85, 21.31);
      map.click(-157.85, 21.3);
      map.click(-157.86, 21.31);
    }
    await settle();
    return control;
  };
}
