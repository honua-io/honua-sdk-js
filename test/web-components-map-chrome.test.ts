// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";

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

function createMockMapLibreMap(initialZoom = 10) {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const canvas = document.createElement("canvas");
  const container = document.createElement("div");
  Object.defineProperty(container, "clientWidth", { value: 800, configurable: true });
  Object.defineProperty(container, "clientHeight", { value: 600, configurable: true });
  let zoom = initialZoom;
  const zoomIn = vi.fn(() => {
    zoom += 1;
    emit("zoom");
  });
  const zoomOut = vi.fn(() => {
    zoom -= 1;
    emit("zoom");
  });

  function emit(event: string): void {
    for (const listener of [...(listeners.get(event) ?? [])]) listener();
  }

  const map = {
    getCanvas: () => canvas,
    getContainer: () => container,
    zoomIn,
    zoomOut,
    getZoom: () => zoom,
    getMinZoom: () => 0,
    getMaxZoom: () => 20,
    getCenter: () => ({ lng: -157.86, lat: 21.3 }),
    getStyle: () => ({ sources: { parcels: { attribution: "Honua GIS" } } }),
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
    emit,
    activeListeners(): ListenerEntry[] {
      const out: ListenerEntry[] = [];
      for (const [event, bucket] of listeners.entries()) {
        for (const listener of bucket) out.push({ event, listener });
      }
      return out;
    },
  };
  return map;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("HonuaChromeElement lifecycle & map teardown", () => {
  it("removes all map listeners on disconnectedCallback and detaches from the previous map on reassignment", () => {
    const mapA = createMockMapLibreMap(10);
    const mapB = createMockMapLibreMap(14);

    const zoom = document.createElement("honua-zoom") as HonuaZoomElement;
    const scale = document.createElement("honua-scale-bar") as HonuaScaleBarElement;
    const fullscreen = document.createElement("honua-fullscreen") as HonuaFullscreenElement;
    const attribution = document.createElement("honua-attribution") as HonuaAttributionElement;
    attribution.attributions = ["City Data"];

    document.body.append(zoom, scale, fullscreen, attribution);
    zoom.map = mapA as never;
    scale.map = mapA as never;
    fullscreen.map = mapA as never;
    attribution.map = mapA as never;

    expect(mapA.activeListeners().length).toBeGreaterThanOrEqual(4);
    expect(scale.shadowRoot?.querySelector(".maplibregl-ctrl-scale")?.textContent).toMatch(/\b(m|km)\b/);
    expect(attribution.shadowRoot?.querySelector(".maplibregl-ctrl-attrib-inner")?.textContent).toBe(
      "City Data | Honua GIS",
    );

    zoom.shadowRoot?.querySelector<HTMLButtonElement>(".maplibregl-ctrl-zoom-in")?.click();
    expect(mapA.zoomIn).toHaveBeenCalledTimes(1);

    // Reassign to mapB: every listener on mapA must be detached before mapB is bound.
    zoom.map = mapB as never;
    scale.map = mapB as never;
    fullscreen.map = mapB as never;
    attribution.map = mapB as never;

    expect(mapA.activeListeners()).toEqual([]);
    expect(mapB.activeListeners().length).toBeGreaterThanOrEqual(4);

    zoom.shadowRoot?.querySelector<HTMLButtonElement>(".maplibregl-ctrl-zoom-out")?.click();
    expect(mapB.zoomOut).toHaveBeenCalledTimes(1);

    // Unmount from DOM: disconnectedCallback must detach every listener on mapB.
    zoom.remove();
    scale.remove();
    fullscreen.remove();
    attribution.remove();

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
});
