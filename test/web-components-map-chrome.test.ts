// @vitest-environment jsdom

import { afterEach, expect, it, vi } from "vitest";

import {
  type HonuaAttributionElement,
  type HonuaFullscreenElement,
  type HonuaScaleBarElement,
  type HonuaZoomElement,
  defineHonuaWebComponents,
} from "../src/web-components/index.js";
import { escapeAttributeValue } from "../src/web-components/labelled-section.js";

defineHonuaWebComponents();

interface ListenerEntry {
  readonly event: string;
  readonly listener: (...args: unknown[]) => void;
}

function createListenerRegistry() {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  return {
    on(event: string, listener: (...args: unknown[]) => void) {
      let bucket = listeners.get(event);
      if (!bucket) {
        bucket = new Set();
        listeners.set(event, bucket);
      }
      bucket.add(listener);
    },
    off(event: string, listener: (...args: unknown[]) => void) {
      listeners.get(event)?.delete(listener);
    },
    emit(event: string): void {
      for (const listener of [...(listeners.get(event) ?? [])]) listener();
    },
    activeListeners(): ListenerEntry[] {
      const out: ListenerEntry[] = [];
      for (const [event, bucket] of listeners.entries()) {
        for (const listener of bucket) out.push({ event, listener });
      }
      return out;
    },
  };
}

function createMockMapLibreMap(initialZoom = 10) {
  const registry = createListenerRegistry();
  const canvas = document.createElement("canvas");
  const container = document.createElement("div");
  Object.defineProperty(container, "clientWidth", { value: 800, configurable: true });
  Object.defineProperty(container, "clientHeight", { value: 600, configurable: true });
  let zoom = initialZoom;
  const zoomIn = vi.fn(() => {
    zoom += 1;
    registry.emit("zoom");
  });
  const zoomOut = vi.fn(() => {
    zoom -= 1;
    registry.emit("zoom");
  });

  return {
    getCanvas: () => canvas,
    getContainer: () => container,
    zoomIn,
    zoomOut,
    getZoom: () => zoom,
    getMinZoom: () => 0,
    getMaxZoom: () => 20,
    getCenter: () => ({ lng: -157.86, lat: 21.3 }),
    getStyle: () => ({ sources: { parcels: { attribution: "Honua GIS" } } }),
    ...registry,
  };
}

function mountChromeElements(map: ReturnType<typeof createMockMapLibreMap>) {
  const zoom = document.createElement("honua-zoom") as HonuaZoomElement;
  const scale = document.createElement("honua-scale-bar") as HonuaScaleBarElement;
  const fullscreen = document.createElement("honua-fullscreen") as HonuaFullscreenElement;
  const attribution = document.createElement("honua-attribution") as HonuaAttributionElement;
  attribution.attributions = ["City Data"];
  document.body.append(zoom, scale, fullscreen, attribution);
  for (const el of [zoom, scale, fullscreen, attribution]) el.map = map as never;
  return { zoom, scale, fullscreen, attribution };
}

afterEach(() => {
  document.body.replaceChildren();
});

it("removes all map listeners on disconnectedCallback and detaches from the previous map on reassignment", () => {
  const mapA = createMockMapLibreMap(10);
  const mapB = createMockMapLibreMap(14);
  const { zoom, scale, fullscreen, attribution } = mountChromeElements(mapA);

  expect(mapA.activeListeners().length).toBeGreaterThanOrEqual(4);
  expect(scale.shadowRoot?.querySelector(".maplibregl-ctrl-scale")?.textContent).toMatch(/\b(m|km)\b/);
  expect(attribution.shadowRoot?.querySelector(".maplibregl-ctrl-attrib-inner")?.textContent).toBe(
    "City Data | Honua GIS",
  );
  zoom.shadowRoot?.querySelector<HTMLButtonElement>(".maplibregl-ctrl-zoom-in")?.click();
  expect(mapA.zoomIn).toHaveBeenCalledTimes(1);

  for (const el of [zoom, scale, fullscreen, attribution]) el.map = mapB as never;
  expect(mapA.activeListeners()).toEqual([]);
  expect(mapB.activeListeners().length).toBeGreaterThanOrEqual(4);
  zoom.shadowRoot?.querySelector<HTMLButtonElement>(".maplibregl-ctrl-zoom-out")?.click();
  expect(mapB.zoomOut).toHaveBeenCalledTimes(1);

  for (const el of [zoom, scale, fullscreen, attribution]) el.remove();
  expect(mapB.activeListeners()).toEqual([]);
});

it("removes fullscreenchange document listener on disconnectedCallback", () => {
  const addSpy = vi.spyOn(document, "addEventListener");
  const removeSpy = vi.spyOn(document, "removeEventListener");
  const map = createMockMapLibreMap(10);
  const fullscreen = document.createElement("honua-fullscreen") as HonuaFullscreenElement;
  document.body.append(fullscreen);
  fullscreen.map = map as never;

  const addedFullscreen = addSpy.mock.calls.filter(([type]) => type === "fullscreenchange");
  expect(addedFullscreen).toHaveLength(1);

  fullscreen.remove();
  const removedFullscreen = removeSpy.mock.calls.filter(([type]) => type === "fullscreenchange");
  expect(removedFullscreen).toHaveLength(1);
  expect(removedFullscreen[0]?.[1]).toBe(addedFullscreen[0]?.[1]);

  addSpy.mockRestore();
  removeSpy.mockRestore();
});

it("does not attach listeners while disconnected and re-attaches cleanly upon reconnect", () => {
  const map = createMockMapLibreMap(8);
  const zoom = document.createElement("honua-zoom") as HonuaZoomElement;
  zoom.map = map as never;
  expect(map.activeListeners()).toEqual([]);

  document.body.append(zoom);
  expect(map.activeListeners()).toHaveLength(1);

  zoom.remove();
  expect(map.activeListeners()).toEqual([]);

  document.body.append(zoom);
  expect(map.activeListeners()).toHaveLength(1);

  zoom.map = undefined;
  expect(map.activeListeners()).toEqual([]);
});

it("escapes &, <, >, double quotes, and single quotes in labelled-section attribute values", () => {
  expect(escapeAttributeValue(`A & B <tag attr="1" alt='2'>`)).toBe(
    "A &amp; B &lt;tag attr=&quot;1&quot; alt=&#39;2&#39;&gt;",
  );
});

it("treats a map container inside a shadow root as fullscreen and exits on the next click", () => {
  const map = createMockMapLibreMap(10);
  const shadowHost = document.createElement("div");
  const shadowRoot = shadowHost.attachShadow({ mode: "open" });
  shadowRoot.append(map.getContainer());
  document.body.append(shadowHost);
  Object.defineProperty(shadowRoot, "fullscreenElement", { value: map.getContainer(), configurable: true });
  Object.defineProperty(document, "fullscreenElement", { value: shadowHost, configurable: true });
  const exitFullscreen = vi.fn(async () => undefined);
  Object.defineProperty(document, "exitFullscreen", { value: exitFullscreen, configurable: true });

  try {
    const fullscreen = document.createElement("honua-fullscreen") as HonuaFullscreenElement;
    document.body.append(fullscreen);
    fullscreen.map = map as never;
    document.dispatchEvent(new Event("fullscreenchange"));

    const button = fullscreen.shadowRoot?.querySelector<HTMLButtonElement>("button");
    expect(button?.getAttribute("aria-label")).toBe("Exit fullscreen");
    button?.click();
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
  } finally {
    Reflect.deleteProperty(document, "fullscreenElement");
    Reflect.deleteProperty(document, "exitFullscreen");
  }
});
