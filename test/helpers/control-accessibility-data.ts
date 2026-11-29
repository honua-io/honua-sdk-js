/**
 * Data and small DOM helpers the accessibility fixture mounts controls with.
 */

import type { Result } from "../../src/contract/types.js";
import type { ControlState } from "./control-accessibility-states.js";

export const DAY = 24 * 60 * 60 * 1000;
export const START = Date.parse("2026-06-01T00:00:00Z");
export const ORIGIN = [-157.858, 21.306] as const;
export const SCHOOLS: Result["features"] = [
  { attributes: { id: 1, name: "Far School" }, geometry: { x: -157.84, y: 21.306 } },
  { attributes: { id: 2, name: "Near School" }, geometry: { type: "Point", coordinates: [-157.857, 21.306] } },
];
export const POINTS = JSON.stringify({
  type: "FeatureCollection",
  features: [{ type: "Feature", geometry: { type: "Point", coordinates: [-157.8, 21.3] }, properties: {} }],
});

export function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 30));
}

export function append<T extends HTMLElement>(
  host: HTMLElement,
  tag: string,
  attributes: Record<string, string> = {},
): T {
  const element = document.createElement(tag) as T;
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  host.append(element);
  return element;
}

export function overlayMap() {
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

export function sessionFile(name: string, text: string) {
  return {
    name,
    size: text.length,
    text: async () => text,
    arrayBuffer: async () => new TextEncoder().encode(text).buffer as ArrayBuffer,
  };
}

export function indicatorStatistic(state: ControlState) {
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

export function catalogRecords(query: string) {
  if (query === "empty") return { features: [] };
  if (query === "error") throw new Error("catalog failed");
  return {
    features: ["Parcels", "Zoning"].map((title) => ({
      id: title,
      properties: { title, description: `${title} layer`, themes: ["Planning"], formats: ["GeoJSON"] },
    })),
  };
}

export const FILTER_FIELDS = [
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

export function filterRows(state: ControlState) {
  if (state === "empty") return [];
  if (state === "open") return [{ field: "zone", operator: "in", values: ["R1"] }];
  if (state === "error") return [{ field: "acres", operator: "between", values: ["40", "2"] }];
  return [{ field: "zone", operator: "eq", value: "R1" }];
}

export function chartModel(state: ControlState, kind: "bar" | "line" | "pie" = "bar") {
  if (state === "empty") return { id: "zones", title: "Parcels by zone", kind: "bar", status: "ready", data: [] };
  if (state === "error")
    return { id: "zones", title: "Parcels by zone", kind: "bar", status: "error", message: "Chart query failed." };
  return {
    id: "zones",
    title: "Parcels by zone",
    kind,
    status: "ready",
    data: [
      { label: "Residential", value: 120 },
      { label: "Commercial", value: 45 },
    ],
  };
}
