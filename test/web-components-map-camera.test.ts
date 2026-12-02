// @vitest-environment jsdom

import { afterEach, expect, it, vi } from "vitest";

import {
  type HonuaMapCameraTarget,
  type HonuaMapContextMenuDetail,
  type HonuaMapElement,
  type HonuaMapMoveDetail,
  createHonuaWebComponentController,
} from "../src/web-components/index.js";

const mounted: HTMLElement[] = [];

afterEach(() => {
  for (const el of mounted.splice(0)) el.remove();
});

function createCameraMapStub() {
  let center: [number, number] = [-157.85, 21.3];
  let zoom = 11;
  const handlers = new Map<string, Set<(...args: unknown[]) => void>>();
  const applyCamera = (opts: Record<string, unknown>) => {
    if (Array.isArray(opts.center)) center = opts.center as [number, number];
    if (typeof opts.zoom === "number") zoom = opts.zoom;
  };
  const map: HonuaMapCameraTarget & { emit(event: string, payload?: unknown): void; listenerCount(): number } = {
    jumpTo: vi.fn(applyCamera),
    flyTo: vi.fn(applyCamera),
    fitBounds: vi.fn(),
    zoomIn: vi.fn(() => {
      zoom += 1;
    }),
    zoomOut: vi.fn(() => {
      zoom -= 1;
    }),
    getCenter: () => ({ lng: center[0], lat: center[1] }),
    getZoom: () => zoom,
    getBearing: () => 15,
    getPitch: () => 30,
    getBounds: () => ({ getWest: () => -158.1, getSouth: () => 21.1, getEast: () => -157.6, getNorth: () => 21.5 }),
    resize: vi.fn(),
    on: (event, fn) => void (handlers.get(event) ?? handlers.set(event, new Set()).get(event))?.add(fn),
    off: (event, fn) => void handlers.get(event)?.delete(fn),
    emit: (event, payload) => {
      for (const fn of handlers.get(event) ?? []) fn(payload);
    },
    listenerCount: () => [...handlers.values()].reduce((sum, set) => sum + set.size, 0),
  };
  return map;
}

it("<honua-map> exposes renderer-agnostic camera methods delegating to the live map", () => {
  const el = document.createElement("honua-map") as HonuaMapElement;
  document.body.append(el);
  mounted.push(el);
  const map = createCameraMapStub();
  el.map = map;

  el.setView([-156.68, 20.87], 13);
  expect(el.getCenter()).toEqual([-156.68, 20.87]);
  expect(el.getZoom()).toBe(13);

  el.flyTo({ center: [-157.82, 21.27], zoom: 15, bearing: -35, pitch: 60 });
  expect(map.flyTo).toHaveBeenCalledWith({ center: [-157.82, 21.27], zoom: 15, bearing: -35, pitch: 60 });

  el.fitBounds([-158.2, 21.1, -157.5, 21.6], { padding: 32, maxZoom: 16 });
  expect(map.fitBounds).toHaveBeenCalledWith(
    [
      [-158.2, 21.1],
      [-157.5, 21.6],
    ],
    { padding: 32, maxZoom: 16 },
  );
  expect(el.getBounds()).toEqual([-158.1, 21.1, -157.6, 21.5]);

  el.zoomIn();
  expect(el.getZoom()).toBe(16);
  el.zoomOut();
  expect(el.getZoom()).toBe(15);

  el.resize();
  expect(map.resize).toHaveBeenCalledTimes(1);
});

it("<honua-map> forwards move, moveend, zoom, zoomend, and contextmenu events and cleans up on disconnect", () => {
  const el = document.createElement("honua-map") as HonuaMapElement;
  document.body.append(el);
  mounted.push(el);
  const map = createCameraMapStub();
  el.map = map;

  const seen: string[] = [];
  let lastMove: HonuaMapMoveDetail | undefined;
  let lastContext: HonuaMapContextMenuDetail | undefined;
  for (const name of ["honua-map-move", "honua-map-moveend", "honua-map-zoom", "honua-map-zoomend"] as const) {
    el.addEventListener(name, (event) => {
      seen.push(name);
      lastMove = (event as CustomEvent<HonuaMapMoveDetail>).detail;
    });
  }
  el.addEventListener("honua-map-contextmenu", (event) => {
    seen.push("honua-map-contextmenu");
    lastContext = (event as CustomEvent<HonuaMapContextMenuDetail>).detail;
  });

  map.emit("move");
  map.emit("moveend");
  map.emit("zoom");
  map.emit("zoomend");
  map.emit("contextmenu", { lngLat: { lng: -157.85, lat: 21.3 }, point: { x: 100, y: 200 } });

  expect(seen).toEqual([
    "honua-map-move",
    "honua-map-moveend",
    "honua-map-zoom",
    "honua-map-zoomend",
    "honua-map-contextmenu",
  ]);
  expect(lastMove).toMatchObject({ center: [-157.85, 21.3], zoom: 11, bearing: 15, pitch: 30 });
  expect(lastContext).toEqual({ lngLat: [-157.85, 21.3], point: [100, 200] });

  el.remove();
  expect(map.listenerCount()).toBe(0);
});

it("<honua-map> camera methods fall back cleanly to the controller when headless", () => {
  const el = document.createElement("honua-map") as HonuaMapElement;
  el.controller = createHonuaWebComponentController();
  document.body.append(el);
  mounted.push(el);

  el.setView([-157.8, 21.3], 9);
  expect(el.getCenter()).toEqual([-157.8, 21.3]);
  expect(el.getZoom()).toBe(9);
  el.zoomIn();
  expect(el.getZoom()).toBe(10);
  el.zoomOut();
  expect(el.getZoom()).toBe(9);
  expect(el.getBounds()).toBeUndefined();
});

it("<honua-map> live camera animations avoid mid-flight replay and sync controller on moveend", () => {
  const el = document.createElement("honua-map") as HonuaMapElement;
  const controller = createHonuaWebComponentController();
  const spy = vi.spyOn(controller, "setViewport");
  el.controller = controller;
  document.body.append(el);
  mounted.push(el);
  const map = createCameraMapStub();
  el.map = map;

  el.flyTo({ center: [-157.82, 21.27], zoom: 14, duration: 800 });
  expect(map.flyTo).toHaveBeenCalledTimes(1);
  expect(spy).not.toHaveBeenCalled();

  map.emit("moveend");
  expect(controller.getState().viewport).toMatchObject({ center: [-157.82, 21.27], zoom: 14 });

  controller.selectFeature({ sourceId: "parcels", featureId: 7 });
  expect(controller.getState().viewport).toMatchObject({ center: [-157.82, 21.27], zoom: 14 });
});
