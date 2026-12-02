// @vitest-environment jsdom

import { afterEach, expect, it, vi } from "vitest";

import { type BoxSelectMap, createBoxSelectInteraction } from "../src/map/box-select.js";
import { type SyncableMap, syncMaps } from "../src/map/sync-maps.js";

function createFakeContainer(): HTMLDivElement {
  const container = document.createElement("div");
  container.getBoundingClientRect = () =>
    ({
      left: 10,
      top: 20,
      width: 400,
      height: 300,
      right: 410,
      bottom: 320,
      x: 10,
      y: 20,
      toJSON: () => ({}),
    }) as DOMRect;
  document.body.append(container);
  return container;
}

function createFakeBoxMap(container: HTMLDivElement) {
  let dragPanEnabled = true;
  const queryRenderedFeatures = vi.fn(() => [
    { id: "f-1", properties: { name: "Parcel A" }, layer: { id: "parcels" } },
  ]);
  const fitBounds = vi.fn();
  const map: BoxSelectMap = {
    getContainer: () => container,
    unproject: ([x, y]) => ({ lng: -158 + x * 0.01, lat: 22 - y * 0.01 }),
    queryRenderedFeatures,
    fitBounds,
    dragPan: {
      disable: () => {
        dragPanEnabled = false;
      },
      enable: () => {
        dragPanEnabled = true;
      },
      isEnabled: () => dragPanEnabled,
    },
  };
  return { map, queryRenderedFeatures, fitBounds, isDragPanEnabled: () => dragPanEnabled };
}

function pointerEvent(type: string, init: { clientX: number; clientY: number; shiftKey?: boolean }): MouseEvent {
  return new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...init });
}

interface FakeSyncMap extends SyncableMap {
  readonly moveCount: () => number;
  readonly jumpCalls: number;
  setCamera(camera: { center: [number, number]; zoom: number; bearing: number; pitch: number }): void;
}

function createFakeSyncMap(initial: {
  center: [number, number];
  zoom: number;
  bearing?: number;
  pitch?: number;
}): FakeSyncMap {
  let state = { center: initial.center, zoom: initial.zoom, bearing: initial.bearing ?? 0, pitch: initial.pitch ?? 0 };
  const handlers = new Set<() => void>();
  let jumps = 0;
  const emit = () => {
    for (const handler of handlers) handler();
  };
  return {
    getCenter: () => ({ lng: state.center[0], lat: state.center[1] }),
    getZoom: () => state.zoom,
    getBearing: () => state.bearing,
    getPitch: () => state.pitch,
    jumpTo(patch) {
      jumps += 1;
      state = { ...state, ...patch };
      emit();
    },
    on(event, listener) {
      if (event === "move") handlers.add(listener as () => void);
    },
    off(event, listener) {
      if (event === "move") handlers.delete(listener as () => void);
    },
    moveCount: () => handlers.size,
    get jumpCalls() {
      return jumps;
    },
    setCamera(next) {
      state = { ...next };
      emit();
    },
  };
}

afterEach(() => {
  document.body.innerHTML = "";
});

it("createBoxSelectInteraction selects intersecting features on Shift-drag and restores dragPan", () => {
  const container = createFakeContainer();
  const { map, queryRenderedFeatures, isDragPanEnabled } = createFakeBoxMap(container);
  const onSelect = vi.fn();
  const handle = createBoxSelectInteraction(map, { mode: "select", layers: ["parcels"], onSelect });

  container.dispatchEvent(pointerEvent("pointerdown", { clientX: 30, clientY: 40, shiftKey: true }));
  expect(isDragPanEnabled()).toBe(false);
  expect(container.querySelector("[data-honua-box-select-marquee]")).not.toBeNull();
  document.dispatchEvent(pointerEvent("pointermove", { clientX: 110, clientY: 120, shiftKey: true }));
  document.dispatchEvent(pointerEvent("pointerup", { clientX: 110, clientY: 120, shiftKey: true }));

  expect(isDragPanEnabled()).toBe(true);
  expect(container.querySelector("[data-honua-box-select-marquee]")).toBeNull();
  expect(queryRenderedFeatures).toHaveBeenCalledWith(
    [
      [20, 20],
      [100, 100],
    ],
    { layers: ["parcels"] },
  );
  expect(onSelect).toHaveBeenCalledTimes(1);
  expect(onSelect.mock.calls[0]?.[0].features).toHaveLength(1);
  handle[Symbol.dispose]();
});

it("createBoxSelectInteraction fits map bounds when activated in zoom mode without Shift", () => {
  const container = createFakeContainer();
  const { map, fitBounds } = createFakeBoxMap(container);
  const onZoom = vi.fn();
  const handle = createBoxSelectInteraction(map, { mode: "zoom", padding: 40, onZoom });
  handle.activate();

  container.dispatchEvent(pointerEvent("pointerdown", { clientX: 20, clientY: 30 }));
  document.dispatchEvent(pointerEvent("pointerup", { clientX: 120, clientY: 130 }));

  expect(fitBounds).toHaveBeenCalledTimes(1);
  expect(fitBounds.mock.calls[0]?.[1]).toEqual({ padding: 40 });
  expect(onZoom).toHaveBeenCalledTimes(1);
  handle.dispose();
});

it("createBoxSelectInteraction cancels active marquee on Escape and cleans up on dispose", () => {
  const container = createFakeContainer();
  const { map, isDragPanEnabled } = createFakeBoxMap(container);
  const onCancel = vi.fn();
  const handle = createBoxSelectInteraction(map, { onCancel });

  container.dispatchEvent(pointerEvent("pointerdown", { clientX: 30, clientY: 40, shiftKey: true }));
  expect(handle.dragging).toBe(true);
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

  expect(handle.dragging).toBe(false);
  expect(isDragPanEnabled()).toBe(true);
  expect(onCancel).toHaveBeenCalledTimes(1);

  handle.dispose();
  container.dispatchEvent(pointerEvent("pointerdown", { clientX: 30, clientY: 40, shiftKey: true }));
  expect(handle.dragging).toBe(false);
});

it("syncMaps synchronizes camera fields bidirectionally across 3 maps without echo loops", () => {
  const a = createFakeSyncMap({ center: [-157.85, 21.3], zoom: 11, bearing: 15, pitch: 30 });
  const b = createFakeSyncMap({ center: [0, 0], zoom: 2 });
  const c = createFakeSyncMap({ center: [10, 10], zoom: 4 });
  const handle = syncMaps([a, b, c]);

  expect(b.getZoom()).toBe(11);
  expect(c.getBearing?.()).toBe(15);
  expect(c.getPitch?.()).toBe(30);

  b.setCamera({ center: [-156.68, 20.87], zoom: 13, bearing: -20, pitch: 45 });
  expect(a.getCenter()).toEqual({ lng: -156.68, lat: 20.87 });
  expect(c.getZoom()).toBe(13);
  expect(a.jumpCalls).toBe(1);

  handle[Symbol.dispose]();
  expect(a.moveCount()).toBe(0);
  expect(b.moveCount()).toBe(0);
  expect(c.moveCount()).toBe(0);
});

it("syncMaps supports pause, resume, syncNow, and field filtering", () => {
  const a = createFakeSyncMap({ center: [-157.8, 21.3], zoom: 10, bearing: 0, pitch: 0 });
  const b = createFakeSyncMap({ center: [-157.8, 21.3], zoom: 10, bearing: 45, pitch: 60 });
  const handle = syncMaps([a, b], { fields: ["center", "zoom"], alignOnAttach: "none" });

  a.setCamera({ center: [-158.0, 21.4], zoom: 12, bearing: 90, pitch: 20 });
  expect(b.getZoom()).toBe(12);
  expect(b.getBearing?.()).toBe(45);

  handle.pause();
  expect(handle.active).toBe(false);
  a.setCamera({ center: [-159.0, 22.0], zoom: 8, bearing: 0, pitch: 0 });
  expect(b.getZoom()).toBe(12);

  handle.syncNow(0);
  expect(b.getZoom()).toBe(8);
  handle.resume();
  expect(handle.active).toBe(true);
  handle.dispose();
});
