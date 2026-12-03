// @vitest-environment jsdom

import { afterEach, expect, it, vi } from "vitest";

import { getComponentCatalogEntry, registerComponent } from "../src/controls/index.js";
import { type BoxSelectMap, createBoxSelectInteraction } from "../src/map/box-select.js";
import { type SyncableMap, syncMaps } from "../src/map/sync-maps.js";
import {
  type HonuaBoxSelectElement,
  type HonuaOverviewMapElement,
  type HonuaOverviewMapTarget,
  type HonuaSplitMapElement,
  type HonuaZoomSliderElement,
  type HonuaZoomSliderMap,
  createHonuaWebComponentController,
} from "../src/web-components/index.js";

const mounted: HTMLElement[] = [];

afterEach(() => {
  for (const el of mounted.splice(0)) el.remove();
});

function mountElement<T extends HTMLElement>(tag: string, attrs: Record<string, string> = {}): T {
  const el = document.createElement(tag) as T;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  document.body.append(el);
  mounted.push(el);
  return el;
}

function createOverviewMapStub() {
  let bounds: [number, number, number, number] = [-160, 18, -154, 23];
  let center: [number, number] = [-157, 20.5];
  const handlers = new Map<string, Set<() => void>>();
  const map: HonuaOverviewMapTarget & {
    setBounds(next: [number, number, number, number]): void;
    listenerCount(): number;
  } = {
    getBounds: () => ({
      getWest: () => bounds[0],
      getSouth: () => bounds[1],
      getEast: () => bounds[2],
      getNorth: () => bounds[3],
    }),
    getCenter: () => ({ lng: center[0], lat: center[1] }),
    getZoom: () => 8,
    jumpTo: vi.fn(({ center: next }: { center: [number, number] }) => {
      center = next;
    }),
    on(event, fn) {
      const set = handlers.get(event) ?? new Set();
      set.add(fn as () => void);
      handlers.set(event, set);
    },
    off(event, fn) {
      handlers.get(event)?.delete(fn as () => void);
    },
    setBounds(next) {
      bounds = next;
      for (const fn of handlers.get("move") ?? []) fn();
    },
    listenerCount: () => [...handlers.values()].reduce((sum, set) => sum + set.size, 0),
  };
  return map;
}

function createZoomMapStub(initialZoom = 10) {
  let zoom = initialZoom;
  const handlers = new Set<() => void>();
  const map: HonuaZoomSliderMap & { pushZoom(next: number): void; listenerCount(): number } = {
    getZoom: () => zoom,
    getMinZoom: () => 2,
    getMaxZoom: () => 18,
    setZoom: vi.fn((next: number) => {
      zoom = next;
      for (const fn of handlers) fn();
    }),
    on(event, fn) {
      if (event === "zoom" || event === "zoomend") handlers.add(fn as () => void);
    },
    off(event, fn) {
      if (event === "zoom" || event === "zoomend") handlers.delete(fn as () => void);
    },
    pushZoom(next: number) {
      zoom = next;
      for (const fn of handlers) fn();
    },
    listenerCount: () => handlers.size,
  };
  return map;
}

function createSplitMapStub(
  initialZoom: number,
): SyncableMap & { emitMove(): void; listenerCount(): number; setZoomValue(z: number): void } {
  let center: [number, number] = [-157.85, 21.3];
  let zoom = initialZoom;
  const handlers = new Set<() => void>();
  const emitMove = () => {
    for (const fn of handlers) fn();
  };
  return {
    getCenter: () => ({ lng: center[0], lat: center[1] }),
    getZoom: () => zoom,
    getBearing: () => 0,
    getPitch: () => 0,
    jumpTo(patch) {
      if (patch.center) center = patch.center;
      if (patch.zoom !== undefined) zoom = patch.zoom;
      emitMove();
    },
    on(event, fn) {
      if (event === "move") handlers.add(fn as () => void);
    },
    off(event, fn) {
      if (event === "move") handlers.delete(fn as () => void);
    },
    emitMove,
    listenerCount: () => handlers.size,
    setZoomValue(next: number) {
      zoom = next;
      emitMove();
    },
  };
}

function createBoxSelectStub(): { container: HTMLDivElement; map: BoxSelectMap } {
  const container = document.createElement("div");
  container.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 300, height: 200, right: 300, bottom: 200, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
  document.body.append(container);
  mounted.push(container);
  const map: BoxSelectMap = {
    getContainer: () => container,
    unproject: ([x, y]) => ({ lng: -158 + x * 0.01, lat: 22 - y * 0.01 }),
    queryRenderedFeatures: () => [{ id: 42, properties: { name: "Lot 42" }, layer: { id: "parcels" } }],
    fitBounds: vi.fn(),
  };
  return { container, map };
}

it("registers all four classic GIS controls in the canonical component catalog", async () => {
  for (const id of [
    "web-components.overview-map",
    "web-components.zoom-slider",
    "web-components.box-select",
    "web-components.split-map",
  ]) {
    expect(getComponentCatalogEntry(id)?.canonical).toBe(true);
    await expect(registerComponent(id)).resolves.toBeUndefined();
  }
});

it("mounts and disposes all four classic controls with zero console errors", () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  try {
    const elements = [
      mountElement("honua-overview-map"),
      mountElement("honua-zoom-slider"),
      mountElement("honua-box-select"),
      mountElement("honua-split-map"),
    ];
    for (const el of elements) {
      expect(el.shadowRoot?.querySelector("section")?.getAttribute("aria-label")).toBeTruthy();
    }
    for (const el of elements) el.remove();
    expect(error).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  } finally {
    error.mockRestore();
    warn.mockRestore();
  }
});

it("<honua-overview-map> renders synced extent box, toggles collapse, and re-centers on arrow keys", () => {
  const map = createOverviewMapStub();
  const el = mountElement<HonuaOverviewMapElement>("honua-overview-map", { label: "Inset" });
  el.map = map;

  const initialRect = el.shadowRoot?.querySelector("[data-extent-box]");
  const initialSvg = el.shadowRoot?.querySelector("svg");
  const initialX = initialRect?.getAttribute("x");
  map.setBounds([10, 40, 30, 55]);
  const updatedRect = el.shadowRoot?.querySelector("[data-extent-box]");
  expect(updatedRect).toBe(initialRect);
  expect(el.shadowRoot?.querySelector("svg")).toBe(initialSvg);
  expect(updatedRect?.getAttribute("x")).not.toBe(initialX);

  const navigated = vi.fn();
  el.addEventListener("honua-overview-navigate", navigated);
  el.shadowRoot
    ?.querySelector("[data-overview-canvas]")
    ?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  expect(navigated).toHaveBeenCalledTimes(1);
  expect(map.jumpTo).toHaveBeenCalledTimes(1);

  el.shadowRoot?.querySelector<HTMLButtonElement>("[data-overview-toggle]")?.click();
  expect(el.collapsed).toBe(true);
  expect(el.shadowRoot?.querySelector("[data-overview-canvas]")).toBeNull();

  el[Symbol.dispose]();
  expect(map.listenerCount()).toBe(0);
});

it("<honua-zoom-slider> supports keyboard stepping, two-way map sync, and clean disposal", () => {
  const map = createZoomMapStub(10);
  const el = mountElement<HonuaZoomSliderElement>("honua-zoom-slider", { step: "1", orientation: "horizontal" });
  el.map = map;

  const slider = el.shadowRoot?.querySelector<HTMLElement>('[role="slider"]');
  expect(slider?.getAttribute("aria-valuemin")).toBe("2");
  expect(slider?.getAttribute("aria-valuemax")).toBe("18");
  expect(slider?.getAttribute("aria-valuenow")).toBe("10");

  const changes = vi.fn();
  el.addEventListener("honua-zoom-change", changes);
  slider?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
  expect(el.zoom).toBe(11);
  expect(changes).toHaveBeenCalledTimes(1);

  el.shadowRoot
    ?.querySelector<HTMLElement>('[role="slider"]')
    ?.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
  expect(el.zoom).toBe(2);

  map.pushZoom(14);
  expect(el.shadowRoot?.querySelector('[role="slider"]')?.getAttribute("aria-valuenow")).toBe("14");

  el[Symbol.dispose]();
  expect(map.listenerCount()).toBe(0);
});

it("<honua-box-select> toggles mode and draw state, selects features, and updates controller selection", () => {
  const { container, map } = createBoxSelectStub();
  const controller = createHonuaWebComponentController({});
  const el = mountElement<HonuaBoxSelectElement>("honua-box-select");
  el.controller = controller;
  el.map = map;

  const onSelect = vi.fn();
  el.addEventListener("honua-box-select", onSelect);
  el.shadowRoot?.querySelector<HTMLButtonElement>("[data-box-toggle]")?.click();
  expect(el.active).toBe(true);

  container.dispatchEvent(new MouseEvent("pointerdown", { clientX: 10, clientY: 10, button: 0, bubbles: true }));
  document.dispatchEvent(new MouseEvent("pointerup", { clientX: 80, clientY: 80, button: 0, bubbles: true }));
  expect(onSelect).toHaveBeenCalledTimes(1);
  expect(el.lastSelection?.features).toHaveLength(1);
  expect(controller.getState().selection?.featureId).toBe(42);

  el.shadowRoot?.querySelector<HTMLButtonElement>('[data-box-mode="zoom"]')?.click();
  expect(el.mode).toBe("zoom");
  el[Symbol.dispose]();
});

it("<honua-split-map> syncs two maps, toggles pause/resume, and cleans up on dispose", () => {
  const left = createSplitMapStub(12);
  const right = createSplitMapStub(5);
  const el = mountElement<HonuaSplitMapElement>("honua-split-map", {
    "primary-label": "Before",
    "secondary-label": "After",
  });
  el.connect(left, right);

  expect(right.getZoom()).toBe(12);
  const toggled = vi.fn();
  el.addEventListener("honua-split-sync-change", toggled);

  el.shadowRoot?.querySelector<HTMLButtonElement>("[data-split-sync]")?.click();
  expect(el.synced).toBe(false);
  expect(toggled).toHaveBeenCalledTimes(1);

  left.setZoomValue(15);
  expect(right.getZoom()).toBe(12);

  el.shadowRoot?.querySelector<HTMLButtonElement>("[data-split-align]")?.click();
  expect(right.getZoom()).toBe(15);

  el[Symbol.dispose]();
  expect(left.listenerCount()).toBe(0);
  expect(right.listenerCount()).toBe(0);
});

it("<honua-zoom-slider> preserves the track target across continuous pointer drag", () => {
  const map = createZoomMapStub(4);
  const el = mountElement<HonuaZoomSliderElement>("honua-zoom-slider", { min: "0", max: "20" });
  el.map = map;
  const track = el.shadowRoot?.querySelector<HTMLElement>("[data-zoom-slider]");
  expect(track).not.toBeNull();
  vi.spyOn(track!, "getBoundingClientRect").mockReturnValue({
    top: 0,
    left: 0,
    width: 24,
    height: 100,
    right: 24,
    bottom: 100,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
  track!.dispatchEvent(new MouseEvent("pointerdown", { clientY: 50, bubbles: true }));
  expect(el.shadowRoot?.querySelector("[data-zoom-slider]")).toBe(track);
  expect(el.zoom).toBe(10);
  document.dispatchEvent(new MouseEvent("pointermove", { clientY: 25, bubbles: true }));
  expect(el.zoom).toBe(15);
  document.dispatchEvent(new MouseEvent("pointerup", { clientY: 25, bubbles: true }));
  el[Symbol.dispose]();
});

it("<honua-box-select> stores feature source and sourceLayer instead of layer id in controller selection", () => {
  const { container, map } = createBoxSelectStub();
  map.queryRenderedFeatures = () => [
    { id: 77, source: "parcels-src", sourceLayer: "parcels_v1", layer: { id: "parcels-fill" }, properties: { a: 1 } },
  ];
  const controller = createHonuaWebComponentController({});
  const el = mountElement<HonuaBoxSelectElement>("honua-box-select");
  el.controller = controller;
  el.map = map;
  el.shadowRoot?.querySelector<HTMLButtonElement>("[data-box-toggle]")?.click();
  container.dispatchEvent(new MouseEvent("pointerdown", { clientX: 5, clientY: 5, button: 0, bubbles: true }));
  document.dispatchEvent(new MouseEvent("pointerup", { clientX: 60, clientY: 60, button: 0, bubbles: true }));
  expect(controller.getState().selection).toMatchObject({
    sourceId: "parcels-src",
    sourceLayer: "parcels_v1",
    featureId: 77,
  });
  el[Symbol.dispose]();
});

it("createBoxSelectInteraction cancels and restores dragPan on pointercancel", () => {
  const { container, map } = createBoxSelectStub();
  const enable = vi.fn();
  const disable = vi.fn();
  const onCancel = vi.fn();
  const handle = createBoxSelectInteraction(
    { ...map, dragPan: { isEnabled: () => true, enable, disable } },
    { onCancel },
  );
  handle.activate();

  container.dispatchEvent(new MouseEvent("pointerdown", { clientX: 5, clientY: 5, button: 0, bubbles: true }));
  expect(handle.dragging).toBe(true);
  expect(disable).toHaveBeenCalledTimes(1);

  document.dispatchEvent(new Event("pointercancel", { bubbles: true }));
  expect(handle.dragging).toBe(false);
  expect(enable).toHaveBeenCalledTimes(1);
  expect(onCancel).toHaveBeenCalledTimes(1);
  handle[Symbol.dispose]();
});

it("syncMaps suppresses async echoes from a zoom-clamped follower without looping", () => {
  const leader = createSplitMapStub(18);
  let clampedZoom = 10;
  const listeners = new Set<() => void>();
  const followerJump = vi.fn((opts: { zoom?: number }) => {
    if (opts.zoom !== undefined) clampedZoom = Math.min(14, opts.zoom);
  });
  const follower: SyncableMap = {
    getCenter: () => ({ lng: -157.85, lat: 21.3 }),
    getZoom: () => clampedZoom,
    getBearing: () => 0,
    getPitch: () => 0,
    jumpTo: followerJump,
    on: (_ev, fn) => listeners.add(fn),
    off: (_ev, fn) => listeners.delete(fn),
  };
  const handle = syncMaps([leader, follower]);
  expect(clampedZoom).toBe(14);
  for (const fn of listeners) fn();
  expect(leader.getZoom()).toBe(18);
  expect(followerJump).toHaveBeenCalledTimes(1);
  handle[Symbol.dispose]();
});
