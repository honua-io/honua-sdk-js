// @vitest-environment jsdom

import { afterEach, expect, it, vi } from "vitest";

import type { Source } from "../src/contract/types.js";
import { createHonua } from "../src/kernel/index.js";
import { type DataToMapLibreMap, mountSource } from "../src/map/data-to-map-bridge.js";
import {
  type FeatureOverlayPointerEvent,
  type FeatureOverlaysMap,
  attachFeatureOverlays,
} from "../src/map/feature-overlays.js";

function createFakeOverlayMap() {
  const container = document.createElement("div");
  document.body.append(container);
  const canvas = { style: { cursor: "" } };
  const listeners = new Map<string, Set<(event: FeatureOverlayPointerEvent) => void>>();
  const key = (event: string, layerId: string) => `${event}:${layerId}`;
  const map: FeatureOverlaysMap = {
    getContainer: () => container,
    getCanvas: () => canvas,
    project: ([lng, lat]) => ({ x: (lng + 180) * 2, y: (90 - lat) * 2 }),
    on(event, layerId, fn) {
      const set = listeners.get(key(event, layerId)) ?? new Set();
      set.add(fn);
      listeners.set(key(event, layerId), set);
    },
    off(event, layerId, fn) {
      listeners.get(key(event, layerId))?.delete(fn);
    },
  };
  const emit = (event: string, layerId: string, payload: FeatureOverlayPointerEvent) => {
    for (const fn of listeners.get(key(event, layerId)) ?? []) fn(payload);
  };
  const listenerCount = () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0);
  return { map, container, canvas, emit, listenerCount };
}

afterEach(() => {
  document.body.innerHTML = "";
});

it("renders XSS-safe structured card popups and closes on Escape", () => {
  const { map, container, emit, listenerCount } = createFakeOverlayMap();
  const handle = attachFeatureOverlays(map, ["parcels-fill", "parcels-polygon-outline"], {
    popup: (feature) => ({
      title: String(feature.properties?.name ?? ""),
      fields: { Zone: "<img src=x onerror=alert(1)>", Acres: 4.5 },
    }),
  });

  emit("click", "parcels-fill", {
    point: { x: 120, y: 90 },
    features: [{ id: 1, properties: { name: "<b>Parcel 1</b>" } }],
  });
  const popup = container.querySelector("[data-honua-feature-popup]");
  expect(popup).not.toBeNull();
  expect(popup?.querySelector("h3")?.textContent).toBe("<b>Parcel 1</b>");
  expect(popup?.querySelector("img")).toBeNull();
  expect(popup?.textContent).toContain("<img src=x onerror=alert(1)>");

  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  expect(container.querySelector("[data-honua-feature-popup]")).toBeNull();

  handle[Symbol.dispose]();
  expect(listenerCount()).toBe(0);
});

it("supports plain string and custom DOM Node popups and suppresses null", () => {
  const { map, container, emit } = createFakeOverlayMap();
  const node = document.createElement("span");
  node.textContent = "Custom node";
  const modes: Array<string | Node | null> = ["Plain text", node, null];
  const renderer = vi.fn(() => modes.shift() ?? null);
  const handle = attachFeatureOverlays(map, ["sites"], { popup: renderer });

  emit("click", "sites", { lngLat: { lng: -157.8, lat: 21.3 }, features: [{ id: 1 }] });
  expect(container.querySelector("[data-honua-feature-popup]")?.textContent).toContain("Plain text");

  emit("click", "sites", { point: { x: 50, y: 60 }, features: [{ id: 2 }] });
  expect(container.querySelector("[data-honua-feature-popup] span")?.textContent).toBe("Custom node");

  emit("click", "sites", { point: { x: 50, y: 60 }, features: [{ id: 3 }] });
  expect(container.querySelector("[data-honua-feature-popup]")).toBeNull();
  handle.dispose();
});

it("renders hover tooltip with pointer cursor and cleans up on mouseleave and dispose", () => {
  const { map, container, canvas, emit, listenerCount } = createFakeOverlayMap();
  const handle = attachFeatureOverlays(map, ["incidents"], {
    tooltip: (feature) => (feature.properties?.label ? String(feature.properties.label) : null),
  });

  emit("mousemove", "incidents", {
    point: { x: 80, y: 60 },
    features: [{ id: 7, properties: { label: "Harbor alert <script>" } }],
  });
  const tip = container.querySelector("[data-honua-feature-tooltip]");
  expect(tip?.textContent).toBe("Harbor alert <script>");
  expect(tip?.querySelector("script")).toBeNull();
  expect(canvas.style.cursor).toBe("pointer");

  emit("mouseleave", "incidents", {});
  expect(container.querySelector("[data-honua-feature-tooltip]")).toBeNull();
  expect(canvas.style.cursor).toBe("");

  handle[Symbol.dispose]();
  expect(listenerCount()).toBe(0);
});

function createFakeMountableSource() {
  const { map: overlayMap, container, emit, listenerCount } = createFakeOverlayMap();
  const sources = new Map<string, unknown>();
  const layers = new Map<string, unknown>();
  const map = {
    ...overlayMap,
    getSource: (id: string) => sources.get(id),
    addSource: (id: string, spec: unknown) => void sources.set(id, spec),
    removeSource: (id: string) => void sources.delete(id),
    getLayer: (id: string) => layers.get(id),
    addLayer: (layer: unknown) => void layers.set(String((layer as { id: string }).id), layer),
    removeLayer: (id: string) => void layers.delete(id),
  } as unknown as DataToMapLibreMap;
  const source = {
    descriptor: {
      id: "hydrants",
      protocol: "ogc-features",
      capabilities: new Set(["query"]),
      locator: { url: "https://example.test/hydrants" },
    },
    capabilities: new Set(["query"]),
    queryAll: async () => ({
      features: [
        { id: 1, attributes: { label: "Hydrant 9" }, geometry: { type: "Point", coordinates: [-157.8, 21.3] } },
      ],
      exceededTransferLimit: false,
    }),
  } as unknown as Source<{ label: string }>;
  return { map, source, container, emit, listenerCount };
}

it("mountSource wires declarative popup and tooltip and disposes cleanly", async () => {
  const { map, source, container, emit, listenerCount } = createFakeMountableSource();
  const mounted = await mountSource(map, source, {
    featurePopup: (f) => ({ title: String(f.properties?.label ?? "") }),
    tooltip: (f) => String(f.properties?.label ?? ""),
  });
  const pointLayer = mounted.layerIds[0] ?? "";
  emit("mousemove", pointLayer, { point: { x: 40, y: 40 }, features: [{ id: 1, properties: { label: "Hydrant 9" } }] });
  expect(container.querySelector("[data-honua-feature-tooltip]")?.textContent).toBe("Hydrant 9");
  emit("click", pointLayer, { point: { x: 40, y: 40 }, features: [{ id: 1, properties: { label: "Hydrant 9" } }] });
  expect(container.querySelector("[data-honua-feature-popup] h3")?.textContent).toBe("Hydrant 9");

  mounted.dispose();
  expect(container.querySelector("[data-honua-feature-popup]")).toBeNull();
  expect(listenerCount()).toBe(0);
});

it("honua.mount forwards popup and tooltip via featureOverlays binder", async () => {
  const honua = createHonua({ baseUrl: "https://example.test" });
  const mountSpy = vi.fn(async (_target: unknown, _options: Record<string, unknown>) => ({
    id: "m-1",
    renderer: "maplibre" as const,
    raw: () => ({}),
    ready: Promise.resolve(),
    diagnostics: [],
    refresh: async () => undefined,
    dispose: async () => undefined,
    [Symbol.asyncDispose]: async () => undefined,
  }));
  const fakeConnection = {
    inspect: async () => ({ protocol: "ogc-features" as const, sources: [] }),
    source: () => ({ descriptor: { id: "s" }, capabilities: new Set(["query"]) }),
    mount: mountSpy,
    dispose: async () => undefined,
  };
  await honua.mount("#map", {
    source: fakeConnection as never,
    renderer: { kind: "maplibre" } as never,
    popup: (f) => String(f.properties?.name ?? ""),
    tooltip: (f) => String(f.properties?.name ?? ""),
  });
  const opts = mountSpy.mock.calls[0]?.[1]?.rendererOptions as { popup?: unknown; tooltip?: unknown } | undefined;
  expect(typeof opts?.popup).toBe("function");
  expect(typeof opts?.tooltip).toBe("function");
});
