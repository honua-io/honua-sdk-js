import { afterEach, beforeEach, expect, vi } from "vitest";

import {
  type HonuaAddDataChangeDetail,
  type HonuaSessionFile,
  createHonuaWebComponentController,
  defineHonuaWebComponents,
} from "../../src/web-components/index.js";

export const POINTS = JSON.stringify({
  type: "FeatureCollection",
  features: [{ type: "Feature", geometry: { type: "Point", coordinates: [-157.8, 21.3] }, properties: {} }],
});

export function file(name: string, text: string): HonuaSessionFile {
  return {
    name,
    size: text.length,
    text: async () => text,
    arrayBuffer: async () => new TextEncoder().encode(text).buffer as ArrayBuffer,
  };
}

export function fakeMap() {
  const sources = new Map<string, unknown>();
  const layers = new Map<string, Record<string, unknown>>();
  return {
    sources,
    layers,
    addSource: vi.fn((id: string, source: unknown) => sources.set(id, source)),
    getSource: vi.fn((id: string) => sources.get(id)),
    removeSource: vi.fn((id: string) => sources.delete(id)),
    addLayer: vi.fn((layer: Record<string, unknown>) => layers.set(String(layer.id), layer)),
    getLayer: vi.fn((id: string) => layers.get(id)),
    removeLayer: vi.fn((id: string) => layers.delete(id)),
    setLayoutProperty: vi.fn(),
    setPaintProperty: vi.fn(),
  };
}

export function shadow(element: HTMLElement): ShadowRoot {
  if (!element.shadowRoot) throw new Error("missing shadow root");
  return element.shadowRoot;
}

/** Reset the document before each test and fail it when anything logged console.error or console.warn. */
export function expectQuietConsoleAndFreshDocument(): void {
  let consoleError: ReturnType<typeof vi.spyOn>;
  let consoleWarn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    document.body.replaceChildren();
    defineHonuaWebComponents();
    consoleError = vi.spyOn(console, "error");
    consoleWarn = vi.spyOn(console, "warn");
  });
  afterEach(() => {
    expect(consoleError).not.toHaveBeenCalled();
    expect(consoleWarn).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
}

export function mountAddData() {
  const map = fakeMap();
  const controller = createHonuaWebComponentController({ layers: [{ id: "roads", title: "Roads", visible: true }] });
  const element = document.createElement("honua-add-data");
  element.map = map;
  element.controller = controller;
  const changes: HonuaAddDataChangeDetail[] = [];
  element.addEventListener("honua-add-data-change", (event) => changes.push(event.detail));
  document.body.append(element);
  return { element, map, controller, changes };
}
