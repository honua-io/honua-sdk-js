// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { createExplorationContext } from "../src/exploration/index.js";
import {
  type Flyover,
  type FlyoverCameraTarget,
  type FlyoverGestureEvent,
  createFlyoverLiveRegion,
  createFlyoverPlayer,
  flyoverFromBookmarks,
  flyoverToBookmarks,
} from "../src/scene-workspace/index.js";
import { defineHonuaWebComponents } from "../src/web-components/index.js";

const TOUR: Flyover = {
  id: "harbor-tour",
  stops: [
    {
      id: "pier",
      label: "Pier",
      caption: "Fuel pier and cranes.",
      dwellMs: 1000,
      viewport: { center: [-157.87, 21.31], zoom: 16, pitch: 60, bearing: 20 },
    },
    { id: "channel", label: "Channel", dwellMs: 2000, viewport: { center: [-157.88, 21.3], zoom: 15 } },
    { id: "reef", label: "Reef", caption: "Exposed at low tide.", viewport: { center: [-157.86, 21.29], zoom: 14 } },
  ],
};

type GestureListener = (event?: { readonly originalEvent?: unknown }) => void;

function fakeCamera() {
  const listeners = new Map<FlyoverGestureEvent, Set<GestureListener>>();
  const camera = {
    flyTo: vi.fn(),
    jumpTo: vi.fn(),
    on: (type: FlyoverGestureEvent, listener: GestureListener) =>
      listeners.set(type, (listeners.get(type) ?? new Set()).add(listener)),
    off: (type: FlyoverGestureEvent, listener: GestureListener) => listeners.get(type)?.delete(listener),
  } satisfies FlyoverCameraTarget;
  const emit = (type: FlyoverGestureEvent, event?: { originalEvent?: unknown }) => {
    for (const listener of listeners.get(type) ?? []) listener(event);
  };
  const listenerCount = () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0);
  return { camera, emit, listenerCount };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("flyover: plays each stop in order with its flight and dwell, then ends", () => {
  const { camera } = fakeCamera();
  const player = createFlyoverPlayer({
    flyover: TOUR,
    camera,
    flightMs: 500,
    defaultDwellMs: 3000,
    prefersReducedMotion: () => false,
  });
  const statuses: string[] = [];
  player.subscribe((state) => statuses.push(`${state.status}:${state.index}`));
  player.play();
  expect(camera.flyTo).toHaveBeenLastCalledWith({
    center: [-157.87, 21.31],
    zoom: 16,
    pitch: 60,
    bearing: 20,
    duration: 500,
  });
  vi.advanceTimersByTime(1499);
  expect(player.state.index).toBe(0);
  vi.advanceTimersByTime(1);
  expect(player.state.stop?.id).toBe("channel");
  vi.advanceTimersByTime(2500);
  expect(player.state.stop?.id).toBe("reef");
  vi.advanceTimersByTime(3500);
  expect(statuses).toEqual(["playing:0", "playing:1", "playing:2", "ended:2"]);
  player.play();
  expect(player.state).toMatchObject({ status: "playing", index: 0 });
  player.dispose();
});

it("flyover: any user gesture pauses the tour; its own camera moves do not; resume carries on", () => {
  const { camera, emit } = fakeCamera();
  const player = createFlyoverPlayer({ flyover: TOUR, camera, flightMs: 100, prefersReducedMotion: () => false });
  player.play();
  emit("zoomstart");
  emit("rotatestart", {});
  expect(player.state.status).toBe("playing");
  emit("dragstart", { originalEvent: new Event("pointerdown") });
  expect(player.state).toMatchObject({ status: "paused", pausedBy: "gesture", index: 0 });
  vi.advanceTimersByTime(60_000);
  expect(player.state.index).toBe(0);
  player.resume();
  expect(camera.flyTo).toHaveBeenCalledTimes(2);
  emit("wheel");
  expect(player.state.status).toBe("paused");
  player.play();
  vi.advanceTimersByTime(1100);
  expect(player.state).toMatchObject({ status: "playing", index: 1 });
  player.pause();
  expect(player.state.pausedBy).toBe("user");
  player.dispose();
});

it("flyover: reduced motion replaces each flight with a cut", () => {
  const { camera } = fakeCamera();
  const player = createFlyoverPlayer({ flyover: TOUR, camera, flightMs: 4000, prefersReducedMotion: () => true });
  player.play();
  expect(camera.jumpTo).toHaveBeenCalledWith({ center: [-157.87, 21.31], zoom: 16, pitch: 60, bearing: 20 });
  expect(camera.flyTo).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1000);
  expect(player.state.stop?.id).toBe("channel");
  expect(camera.jumpTo).toHaveBeenCalledTimes(2);
  player.dispose();
});

it("flyover: follows the media query for reduced motion by default", () => {
  const matchMedia = vi.fn(() => ({ matches: true }));
  vi.stubGlobal("matchMedia", matchMedia);
  const { camera } = fakeCamera();
  const player = createFlyoverPlayer({ flyover: TOUR, camera });
  player.jumpTo("reef");
  expect(matchMedia).toHaveBeenCalledWith("(prefers-reduced-motion: reduce)");
  expect(camera.jumpTo).toHaveBeenCalledTimes(1);
  player.dispose();
  vi.unstubAllGlobals();
});

it("flyover: jumps to a stop by id or index, keeping a playing tour playing", () => {
  const { camera } = fakeCamera();
  const player = createFlyoverPlayer({ flyover: TOUR, camera, flightMs: 0, prefersReducedMotion: () => false });
  player.jumpTo("channel");
  expect(player.state).toMatchObject({ status: "paused", index: 1 });
  vi.advanceTimersByTime(60_000);
  expect(player.state.index).toBe(1);
  player.play();
  player.jumpTo(2);
  expect(player.state).toMatchObject({ status: "playing", index: 2 });
  expect(() => player.jumpTo("nowhere")).toThrow(RangeError);
  expect(() => player.jumpTo(3)).toThrow(RangeError);
  player.dispose();
});

it("flyover: publishes the current stop and caption to exploration state and announces it", () => {
  const exploration = createExplorationContext({ datasetId: "harbor", sourceIds: [] });
  const host = document.createElement("div");
  document.body.append(host);
  const region = createFlyoverLiveRegion(host);
  const { camera, listenerCount } = fakeCamera();
  const player = createFlyoverPlayer({
    flyover: TOUR,
    camera,
    exploration,
    announce: region.announce,
    prefersReducedMotion: () => true,
  });
  player.jumpTo("reef");
  expect(exploration.state.tourStop).toEqual({
    tourId: "harbor-tour",
    stopId: "reef",
    index: 2,
    count: 3,
    label: "Reef",
    caption: "Exposed at low tide.",
  });
  expect(region.element.getAttribute("role")).toBe("status");
  expect(region.element.getAttribute("aria-live")).toBe("polite");
  expect(region.element.textContent).toBe("Stop 3 of 3: Reef. Exposed at low tide.");
  player.jumpTo("channel");
  expect(region.element.textContent).toBe("Stop 2 of 3: Channel.");
  player.dispose();
  expect(exploration.state.tourStop).toBeUndefined();
  expect(listenerCount()).toBe(0);
  region.remove();
  expect(host.childElementCount).toBe(0);
});

it("flyover: saves to and loads from the bookmark format honua-bookmarks lists", () => {
  defineHonuaWebComponents();
  const json = JSON.stringify(flyoverToBookmarks(TOUR));
  expect(flyoverFromBookmarks("harbor-tour", json)).toEqual(TOUR);
  const bookmarks = document.createElement("honua-bookmarks");
  bookmarks.setAttribute("bookmarks", json);
  document.body.append(bookmarks);
  const labels = [...(bookmarks.shadowRoot?.querySelectorAll("button[data-bookmark-id]") ?? [])].map((b) =>
    b.textContent?.trim(),
  );
  expect(labels).toEqual(["Pier", "Channel", "Reef"]);
  const plain = flyoverFromBookmarks("plain", [
    { id: "home", label: "Home", viewport: { center: [-157.8, 21.3], zoom: 12 } },
  ]);
  expect(plain.stops[0]).toEqual({ id: "home", label: "Home", viewport: { center: [-157.8, 21.3], zoom: 12 } });
  bookmarks.remove();
});

it("flyover: rejects tours that cannot play", () => {
  const { camera } = fakeCamera();
  expect(() => createFlyoverPlayer({ flyover: { id: "empty", stops: [] }, camera })).toThrow(RangeError);
  const twice = { id: "twice", stops: [TOUR.stops[0]!, TOUR.stops[0]!] };
  expect(() => createFlyoverPlayer({ flyover: twice, camera })).toThrow(/unique/);
  expect(() => flyoverFromBookmarks("bad", { stops: [] })).toThrow(TypeError);
  expect(() => flyoverFromBookmarks("bad", [{ id: "a", label: "A" }])).toThrow(TypeError);
  const offWorld = [{ id: "a", label: "A", viewport: { center: [0, 95], zoom: 3 } }];
  expect(() => flyoverFromBookmarks("bad", offWorld)).toThrow(RangeError);
});

it("flyover: pausing mid-flight stops the camera, and a pause from an arrival listener holds the tour", () => {
  const { camera } = fakeCamera();
  const stop = vi.fn();
  const player = createFlyoverPlayer({
    flyover: TOUR,
    camera: { ...camera, stop },
    flightMs: 500,
    prefersReducedMotion: () => false,
  });
  player.play();
  player.pause();
  expect(stop).toHaveBeenCalledTimes(1);
  const holding = createFlyoverPlayer({ flyover: TOUR, camera, flightMs: 0, prefersReducedMotion: () => false });
  holding.subscribe((state) => {
    if (state.status === "playing") holding.pause();
  });
  holding.play();
  vi.advanceTimersByTime(60_000);
  expect(holding.state).toMatchObject({ status: "paused", index: 0 });
  const disposing = createFlyoverPlayer({
    flyover: TOUR,
    camera,
    announce: () => disposing.dispose(),
    prefersReducedMotion: () => true,
  });
  disposing.play();
  vi.advanceTimersByTime(60_000);
  expect(disposing.state.index).toBe(0);
  expect(camera.jumpTo).toHaveBeenCalledTimes(1);
  player.dispose();
  holding.dispose();
});
