// @vitest-environment jsdom

import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { haversineMeters } from "../src/core/terrain-elevation.js";
import {
  HonuaLocateControlElement,
  createHonuaWebComponentController,
  sortFeaturesByDistance,
} from "../src/web-components/index.js";
import type { HonuaLocateChangeDetail, HonuaLocatePositionDetail } from "../src/web-components/index.js";

const FIX_TIMESTAMP = 1_780_000_000_000;
const PERMISSION_DENIED = 1;
const POSITION_UNAVAILABLE = 2;
const TIMEOUT = 3;
const HONOLULU = [-157.86, 21.3] as const;

interface FixCallbacks {
  readonly success: PositionCallback;
  readonly failure: PositionErrorCallback | null | undefined;
}

function fix(longitude: number, latitude: number, accuracy: number): GeolocationPosition {
  return { coords: { longitude, latitude, accuracy }, timestamp: FIX_TIMESTAMP } as GeolocationPosition;
}

function positionError(code: number, message = ""): GeolocationPositionError {
  return { code, message, PERMISSION_DENIED, POSITION_UNAVAILABLE, TIMEOUT } as GeolocationPositionError;
}

/** Geolocation whose answers the test delivers by hand. */
class FakeGeolocation {
  readonly pending: FixCallbacks[] = [];
  readonly watches = new Map<number, FixCallbacks>();
  #nextWatchId = 1;
  readonly getCurrentPosition = vi.fn((success: PositionCallback, failure?: PositionErrorCallback | null) => {
    this.pending.push({ success, failure });
  });
  readonly watchPosition = vi.fn((success: PositionCallback, failure?: PositionErrorCallback | null) => {
    const id = this.#nextWatchId;
    this.#nextWatchId += 1;
    this.watches.set(id, { success, failure });
    return id;
  });
  readonly clearWatch = vi.fn((id: number) => {
    this.watches.delete(id);
  });

  resolveCurrent(longitude: number, latitude: number, accuracy: number): void {
    this.pending.shift()?.success(fix(longitude, latitude, accuracy));
  }

  rejectCurrent(code: number, message?: string): void {
    this.pending.shift()?.failure?.(positionError(code, message));
  }

  emitWatch(longitude: number, latitude: number, accuracy: number): void {
    for (const watch of [...this.watches.values()]) watch.success(fix(longitude, latitude, accuracy));
  }

  failWatch(code: number): void {
    for (const watch of [...this.watches.values()]) watch.failure?.(positionError(code));
  }
}

type OverlayFeature = { geometry: { type: string; coordinates: unknown } };

/** The style surface the marker overlay uses, recording sources and layers. */
class FakeOverlayMap {
  readonly sources = new Map<string, { data: unknown; setData(data: unknown): void }>();
  readonly layers = new Map<string, { id: string; type: string }>();

  addSource(id: string, source: unknown): void {
    const entry = {
      data: (source as { data: unknown }).data,
      setData(data: unknown) {
        entry.data = data;
      },
    };
    this.sources.set(id, entry);
  }

  getSource = (id: string) => this.sources.get(id);
  addLayer = (layer: unknown) => {
    const typed = layer as { id: string; type: string };
    this.layers.set(typed.id, typed);
  };
  getLayer = (id: string) => this.layers.get(id);
  removeLayer = (id: string) => this.layers.delete(id);
  removeSource = (id: string) => this.sources.delete(id);

  features(): OverlayFeature[] {
    const [source] = this.sources.values();
    return (source?.data as { features?: OverlayFeature[] } | undefined)?.features ?? [];
  }
}

let geo: FakeGeolocation;

beforeEach(() => {
  document.body.innerHTML = "";
  geo = new FakeGeolocation();
  Object.defineProperty(navigator, "geolocation", { configurable: true, value: geo });
});

afterEach(() => {
  Reflect.deleteProperty(navigator, "geolocation");
});

function mountLocate(attributes: Record<string, string> = {}): HonuaLocateControlElement {
  const element = new HonuaLocateControlElement();
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  element.controller = createHonuaWebComponentController({ viewport: { center: [0, 0], zoom: 2 } });
  document.body.append(element);
  return element;
}

function button(element: HonuaLocateControlElement): HTMLButtonElement {
  const node = element.shadowRoot?.querySelector<HTMLButtonElement>("button[data-locate]");
  if (!node) throw new Error("missing locate button");
  return node;
}

function statusText(element: HonuaLocateControlElement): string | null | undefined {
  return element.shadowRoot?.querySelector("p[role='status']")?.textContent;
}

function panelReason(element: HonuaLocateControlElement): string | null | undefined {
  return element.shadowRoot?.querySelector("section")?.getAttribute("data-locate-reason");
}

function collect<D>(element: HonuaLocateControlElement, name: string): D[] {
  const details: D[] = [];
  element.addEventListener(name, (event) => details.push((event as CustomEvent<D>).detail));
  return details;
}

test("a single fix fires its accuracy and centers the controller", () => {
  const element = mountLocate({ zoom: "15" });
  const positions = collect<HonuaLocatePositionDetail>(element, "honua-locate-position");
  const changes = collect<HonuaLocateChangeDetail>(element, "honua-locate-change");
  button(element).click();
  geo.resolveCurrent(...HONOLULU, 25);

  const position = { longitude: HONOLULU[0], latitude: HONOLULU[1], accuracy: 25, timestamp: FIX_TIMESTAMP };
  expect(positions).toEqual([{ position, tracking: false }]);
  expect(changes.at(-1)).toMatchObject({ status: "ready", position });
  expect(element.position).toEqual(position);
  expect(element.controller?.getState().viewport).toMatchObject({ center: [...HONOLULU], zoom: 15 });
});

test("show-position draws a marker over an accuracy ring of the reported radius", () => {
  const element = mountLocate({ "show-position": "" });
  const map = new FakeOverlayMap();
  element.map = map;
  button(element).click();
  geo.resolveCurrent(...HONOLULU, 120);

  const [ring, point] = map.features();
  expect([ring?.geometry.type, point?.geometry.type]).toEqual(["Polygon", "Point"]);
  expect(point?.geometry.coordinates).toEqual([...HONOLULU]);
  const vertices = (ring?.geometry.coordinates as [number, number][][])[0] ?? [];
  expect(vertices.at(0)).toEqual(vertices.at(-1));
  for (const vertex of vertices) expect(haversineMeters(HONOLULU, vertex)).toBeCloseTo(120, 0);
  expect([...map.layers.values()].map((layer) => layer.type)).toEqual(["fill", "line", "circle"]);
});

test("no marker is drawn without show-position, and removing it clears the overlay", () => {
  const element = mountLocate();
  const map = new FakeOverlayMap();
  element.map = map;
  button(element).click();
  geo.resolveCurrent(...HONOLULU, 120);
  expect(map.sources.size).toBe(0);
  element.setAttribute("show-position", "");
  expect(map.sources.size).toBe(1);
  element.removeAttribute("show-position");
  expect(map.sources.size).toBe(0);
  expect(map.layers.size).toBe(0);
});

test("track turns the button into a pressed watch toggle", () => {
  const element = mountLocate({ track: "" });
  expect(button(element).textContent).toBe("Track location");
  expect(button(element).getAttribute("aria-pressed")).toBe("false");
  button(element).click();
  expect(geo.watchPosition).toHaveBeenCalledTimes(1);
  expect(element.tracking).toBe(true);
  expect(button(element).textContent).toBe("Stop tracking");
  expect(button(element).getAttribute("aria-pressed")).toBe("true");
  button(element).click();
  expect(geo.clearWatch).toHaveBeenCalledWith(1);
  expect(element.tracking).toBe(false);
  expect(button(element).textContent).toBe("Track location");
});

test("tracking centers on the first fix and then moves only the marker", () => {
  const element = mountLocate({ track: "", "show-position": "" });
  const map = new FakeOverlayMap();
  element.map = map;
  const positions = collect<HonuaLocatePositionDetail>(element, "honua-locate-position");
  button(element).click();
  geo.emitWatch(...HONOLULU, 30);
  expect(element.controller?.getState().viewport.center).toEqual([...HONOLULU]);

  element.controller?.setViewport({ center: [-157.8, 21.4], zoom: 12 });
  geo.emitWatch(-157.85, 21.31, 10);
  expect(element.controller?.getState().viewport.center).toEqual([-157.8, 21.4]);
  expect(positions.map((detail) => [detail.position.longitude, detail.tracking])).toEqual([
    [HONOLULU[0], true],
    [-157.85, true],
  ]);
  expect(map.features().at(-1)?.geometry.coordinates).toEqual([-157.85, 21.31]);
  expect(statusText(element)).toBe("Tracking location.");
});

test.each([
  [PERMISSION_DENIED, "denied", "Location permission was denied."],
  [POSITION_UNAVAILABLE, "unavailable", "Your position is unavailable."],
  [TIMEOUT, "timeout", "Locating timed out."],
])("geolocation error code %i renders a visible %s status", (code, reason, text) => {
  const element = mountLocate();
  const changes = collect<HonuaLocateChangeDetail>(element, "honua-locate-change");
  button(element).click();
  geo.rejectCurrent(code);
  expect(statusText(element)).toBe(text);
  expect(panelReason(element)).toBe(reason);
  expect(changes.at(-1)).toMatchObject({ status: "error", reason });
});

test("a denial prefers caller messages, then the browser's own text", () => {
  const localized = mountLocate();
  localized.messages = { denied: "Standortfreigabe verweigert." };
  button(localized).click();
  geo.rejectCurrent(PERMISSION_DENIED, "User denied Geolocation");
  expect(statusText(localized)).toBe("Standortfreigabe verweigert.");

  const browserText = mountLocate();
  button(browserText).click();
  geo.rejectCurrent(PERMISSION_DENIED, "User denied Geolocation");
  expect(statusText(browserText)).toBe("User denied Geolocation");
});

test("a denied watch is cleared", () => {
  const element = mountLocate({ track: "" });
  button(element).click();
  geo.failWatch(PERMISSION_DENIED);
  expect(geo.clearWatch).toHaveBeenCalledWith(1);
  expect(element.tracking).toBe(false);
  expect(statusText(element)).toBe("Location permission was denied.");
});

test("tracking clears its error state when a fix arrives after a timeout", () => {
  const element = mountLocate({ track: "" });
  button(element).click();
  geo.emitWatch(...HONOLULU, 30);
  geo.failWatch(TIMEOUT);
  expect(panelReason(element)).toBe("timeout");
  geo.emitWatch(-157.85, 21.31, 30);
  expect(panelReason(element)).toBeNull();
  expect(element.shadowRoot?.querySelector(".control-panel__bar span")?.textContent).toBe("ready");
  expect(statusText(element)).toBe("Tracking location.");
});

test("calling locate() again replaces the running watch instead of leaking it", () => {
  const element = mountLocate({ track: "" });
  element.locate();
  element.locate();
  expect(geo.watchPosition).toHaveBeenCalledTimes(2);
  expect(geo.clearWatch).toHaveBeenCalledWith(1);
  expect([...geo.watches.keys()]).toEqual([2]);
  element.stopTracking();
  expect(geo.watches.size).toBe(0);
});

test("a fix that lands after disconnect changes nothing", () => {
  const element = mountLocate();
  const positions = collect<HonuaLocatePositionDetail>(element, "honua-locate-position");
  button(element).click();
  element.remove();
  geo.resolveCurrent(...HONOLULU, 25);
  expect(positions).toHaveLength(0);
  expect(element.position).toBeUndefined();
  expect(element.controller?.getState().viewport.center).toEqual([0, 0]);
});

test("disconnect stops the watch and removes the overlay", () => {
  const element = mountLocate({ track: "", "show-position": "" });
  const map = new FakeOverlayMap();
  element.map = map;
  button(element).click();
  geo.emitWatch(...HONOLULU, 30);
  expect(map.sources.size).toBe(1);
  element.remove();
  expect(geo.watches.size).toBe(0);
  expect(map.sources.size).toBe(0);
  expect(map.layers.size).toBe(0);
});

test("an assigned map stays bound across a detach and the marker returns on reattach", () => {
  const element = mountLocate({ "show-position": "" });
  const map = new FakeOverlayMap();
  element.map = map;
  button(element).click();
  geo.resolveCurrent(...HONOLULU, 25);
  element.remove();
  expect(map.sources.size).toBe(0);
  expect(element.map).toBe(map);
  document.body.append(element);
  expect(map.sources.size).toBe(1);
});

test("changing for moves the marker to the new target immediately", () => {
  const first = Object.assign(document.createElement("div"), { id: "first-map", map: new FakeOverlayMap() });
  const second = Object.assign(document.createElement("div"), { id: "second-map", map: new FakeOverlayMap() });
  document.body.append(first, second);
  const element = mountLocate({ for: "first-map", "show-position": "" });
  button(element).click();
  geo.resolveCurrent(...HONOLULU, 25);
  expect(first.map.sources.size).toBe(1);
  element.setAttribute("for", "second-map");
  expect(first.map.sources.size).toBe(0);
  expect(second.map.sources.size).toBe(1);
});

const FEATURES = [
  {
    id: "far-line",
    geometry: {
      type: "LineString",
      coordinates: [
        [-157.7, 21.3],
        [-157.6, 21.3],
      ],
    },
  },
  { id: "no-geometry" },
  { id: "near-geoservices", geometry: { x: -157.861, y: 21.3 } },
  { id: "mid-point", geometry: { type: "Point", coordinates: [-157.86, 21.32] } },
];

test("sortByDistance keeps input order with no distances before anything is located", () => {
  const element = mountLocate();
  const ranked = element.sortByDistance(FEATURES);
  expect(ranked.map((entry) => entry.feature.id)).toEqual(FEATURES.map((feature) => feature.id));
  expect(ranked.every((entry) => entry.distanceMeters === undefined)).toBe(true);
});

test("sortByDistance ranks features nearest first from the latest position", () => {
  const element = mountLocate();
  button(element).click();
  geo.resolveCurrent(...HONOLULU, 10);
  const ranked = element.sortByDistance(FEATURES);
  expect(ranked.map((entry) => entry.feature.id)).toEqual(["near-geoservices", "mid-point", "far-line", "no-geometry"]);
  expect(ranked[0]?.distanceMeters).toBeCloseTo(103.6, 0);
  expect(ranked[3]?.distanceMeters).toBeUndefined();
  expect(sortFeaturesByDistance(FEATURES, { longitude: -157.6, latitude: 21.3 })[0]?.feature.id).toBe("far-line");
});

test("sortFeaturesByDistance measures an antipodal vertex as half the circumference", () => {
  const [ranked] = sortFeaturesByDistance([{ geometry: { type: "Point", coordinates: [180, 0] } }], {
    longitude: 0,
    latitude: 0,
  });
  expect(ranked?.distanceMeters).toBeCloseTo(Math.PI * 6_371_000, -1);
});
