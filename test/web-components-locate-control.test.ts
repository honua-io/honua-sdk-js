// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { haversineMeters } from "../src/core/terrain-elevation.js";
import {
  HonuaLocateControlElement,
  createHonuaWebComponentController,
  sortFeaturesByDistance,
} from "../src/web-components/index.js";
import type { HonuaLocateChangeDetail, HonuaLocatePositionDetail } from "../src/web-components/index.js";

describe("<honua-locate-control> localization", () => {
  it("renders caller-supplied labels and messages for a configured location", () => {
    const element = new HonuaLocateControlElement();
    element.setAttribute("label", "Standort");
    element.setAttribute("latitude", "21.31");
    element.setAttribute("longitude", "-157.87");
    element.messages = {
      actionLabel: "Standort verwenden",
      status: { idle: "Bereit" },
      initial: "Die gemeinsame Kartenansicht wird zentriert.",
    };
    document.body.append(element);

    expect(element.shadowRoot?.querySelector("h2")?.textContent).toBe("Standort");
    expect(element.shadowRoot?.querySelector("button[data-locate]")?.textContent).toBe("Standort verwenden");
    expect(element.shadowRoot?.querySelector(".control-panel__bar span")?.textContent).toBe("Bereit");
    expect(element.shadowRoot?.querySelector("p[role='status']")?.textContent).toBe(
      "Die gemeinsame Kartenansicht wird zentriert.",
    );
  });

  it("renders a localized unsupported state", () => {
    const element = new HonuaLocateControlElement();
    element.setAttribute("latitude", "not-a-coordinate");
    element.setAttribute("longitude", "not-a-coordinate");
    element.messages = {
      actionLabel: "Standort verwenden",
      status: { unsupported: "Nicht verfügbar" },
      unavailable: "Geolokalisierung ist nicht verfügbar.",
    };
    document.body.append(element);

    expect(element.shadowRoot?.querySelector("button[data-locate]")?.hasAttribute("disabled")).toBe(true);
    expect(element.shadowRoot?.querySelector(".control-panel__bar span")?.textContent).toBe("Nicht verfügbar");
    expect(element.shadowRoot?.querySelector("p[role='status']")?.textContent).toBe(
      "Geolokalisierung ist nicht verfügbar.",
    );
  });
});

interface FixCallbacks {
  readonly success: PositionCallback;
  readonly failure: PositionErrorCallback | null | undefined;
}

function fakeGeolocation() {
  const pending: FixCallbacks[] = [];
  const watches = new Map<number, FixCallbacks>();
  let nextWatchId = 1;
  const geolocation = {
    getCurrentPosition: vi.fn((success: PositionCallback, failure?: PositionErrorCallback | null) => {
      pending.push({ success, failure });
    }),
    watchPosition: vi.fn((success: PositionCallback, failure?: PositionErrorCallback | null) => {
      const id = nextWatchId;
      nextWatchId += 1;
      watches.set(id, { success, failure });
      return id;
    }),
    clearWatch: vi.fn((id: number) => {
      watches.delete(id);
    }),
  };
  return {
    geolocation,
    watches,
    resolveCurrent(longitude: number, latitude: number, accuracy: number): void {
      pending.shift()?.success(fix(longitude, latitude, accuracy));
    },
    rejectCurrent(code: number, message = ""): void {
      pending.shift()?.failure?.(positionError(code, message));
    },
    emitWatch(longitude: number, latitude: number, accuracy: number): void {
      for (const watch of watches.values()) watch.success(fix(longitude, latitude, accuracy));
    },
    failWatch(code: number): void {
      for (const watch of [...watches.values()]) watch.failure?.(positionError(code, ""));
    },
  };
}

function fix(longitude: number, latitude: number, accuracy: number): GeolocationPosition {
  return {
    coords: { longitude, latitude, accuracy } as GeolocationCoordinates,
    timestamp: 1_780_000_000_000,
  } as GeolocationPosition;
}

function positionError(code: number, message: string): GeolocationPositionError {
  return { code, message, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 } as GeolocationPositionError;
}

function fakeOverlayMap() {
  const sources = new Map<string, { data: unknown; setData(data: unknown): void }>();
  const layers = new Map<string, { id: string; type: string; source: string }>();
  return {
    sources,
    layers,
    addSource(id: string, source: unknown) {
      const entry = {
        data: (source as { data: unknown }).data,
        setData(data: unknown) {
          entry.data = data;
        },
      };
      sources.set(id, entry);
    },
    getSource: (id: string) => sources.get(id),
    addLayer(layer: unknown) {
      const typed = layer as { id: string; type: string; source: string };
      layers.set(typed.id, typed);
    },
    getLayer: (id: string) => layers.get(id),
    removeLayer: (id: string) => {
      layers.delete(id);
    },
    removeSource: (id: string) => {
      sources.delete(id);
    },
  };
}

type OverlayFeature = { geometry: { type: string; coordinates: unknown }; properties: Record<string, unknown> };

function overlayFeatures(map: ReturnType<typeof fakeOverlayMap>): OverlayFeature[] {
  const [source] = map.sources.values();
  return ((source?.data as { features?: OverlayFeature[] } | undefined)?.features ?? []) as OverlayFeature[];
}

describe("<honua-locate-control> position, tracking and failures", () => {
  let geo: ReturnType<typeof fakeGeolocation>;

  beforeEach(() => {
    document.body.innerHTML = "";
    geo = fakeGeolocation();
    Object.defineProperty(navigator, "geolocation", { configurable: true, value: geo.geolocation });
  });

  afterEach(() => {
    Reflect.deleteProperty(navigator, "geolocation");
  });

  function mountLocate(attributes: Record<string, string> = {}) {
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

  function collect<D>(element: HonuaLocateControlElement, name: string): D[] {
    const details: D[] = [];
    element.addEventListener(name, (event) => details.push((event as CustomEvent<D>).detail));
    return details;
  }

  it("emits the fix with its accuracy and centers the controller", () => {
    const element = mountLocate({ zoom: "15" });
    const positions = collect<HonuaLocatePositionDetail>(element, "honua-locate-position");
    const changes = collect<HonuaLocateChangeDetail>(element, "honua-locate-change");
    button(element).click();
    geo.resolveCurrent(-157.86, 21.3, 25);

    const position = { longitude: -157.86, latitude: 21.3, accuracy: 25, timestamp: 1_780_000_000_000 };
    expect(positions).toEqual([{ position, tracking: false }]);
    expect(changes.at(-1)).toMatchObject({ status: "ready", position });
    expect(element.position).toEqual(position);
    expect(element.controller?.getState().viewport).toMatchObject({ center: [-157.86, 21.3], zoom: 15 });
  });

  it("draws a marker and an accuracy ring only with show-position, and removes them on request", () => {
    const element = mountLocate();
    const map = fakeOverlayMap();
    element.map = map;
    button(element).click();
    geo.resolveCurrent(-157.86, 21.3, 120);
    expect(map.sources.size).toBe(0);

    element.setAttribute("show-position", "");
    const features = overlayFeatures(map);
    expect(features.map((feature) => feature.geometry.type)).toEqual(["Polygon", "Point"]);
    expect(features[1]?.geometry.coordinates).toEqual([-157.86, 21.3]);
    const ring = (features[0]?.geometry.coordinates as [number, number][][])[0] ?? [];
    expect(ring.at(0)).toEqual(ring.at(-1));
    for (const vertex of ring) {
      expect(haversineMeters([-157.86, 21.3], vertex)).toBeCloseTo(120, 0);
    }
    expect([...map.layers.values()].map((layer) => layer.type)).toEqual(["fill", "line", "circle"]);

    element.removeAttribute("show-position");
    expect(map.sources.size).toBe(0);
    expect(map.layers.size).toBe(0);
  });

  it("tracks the position: centers once, then moves only the marker, and stops on the second press", () => {
    const element = mountLocate({ track: "", "show-position": "" });
    const map = fakeOverlayMap();
    element.map = map;
    const positions = collect<HonuaLocatePositionDetail>(element, "honua-locate-position");
    expect(button(element).textContent).toBe("Track location");
    expect(button(element).getAttribute("aria-pressed")).toBe("false");

    button(element).click();
    expect(geo.geolocation.watchPosition).toHaveBeenCalledTimes(1);
    expect(element.tracking).toBe(true);
    expect(button(element).textContent).toBe("Stop tracking");
    expect(button(element).getAttribute("aria-pressed")).toBe("true");

    geo.emitWatch(-157.86, 21.3, 30);
    expect(element.controller?.getState().viewport.center).toEqual([-157.86, 21.3]);
    element.controller?.setViewport({ center: [-157.8, 21.4], zoom: 12 });
    geo.emitWatch(-157.85, 21.31, 10);
    expect(element.controller?.getState().viewport.center).toEqual([-157.8, 21.4]);
    expect(positions.map((detail) => [detail.position.longitude, detail.tracking])).toEqual([
      [-157.86, true],
      [-157.85, true],
    ]);
    expect(overlayFeatures(map).at(-1)?.geometry.coordinates).toEqual([-157.85, 21.31]);
    expect(statusText(element)).toBe("Tracking location.");

    button(element).click();
    expect(geo.geolocation.clearWatch).toHaveBeenCalledWith(1);
    expect(element.tracking).toBe(false);
    expect(button(element).textContent).toBe("Track location");
  });

  it.each([
    [1, "denied", "Location permission was denied."],
    [2, "unavailable", "Your position is unavailable."],
    [3, "timeout", "Locating timed out."],
  ])("renders a visible status for geolocation error code %i (%s)", (code, reason, text) => {
    const element = mountLocate();
    const changes = collect<HonuaLocateChangeDetail>(element, "honua-locate-change");
    button(element).click();
    geo.rejectCurrent(code);
    expect(statusText(element)).toBe(text);
    expect(element.shadowRoot?.querySelector("section")?.getAttribute("data-locate-reason")).toBe(reason);
    expect(changes.at(-1)).toMatchObject({ status: "error", reason });
  });

  it("prefers caller messages, then the browser's own text, for a denial", () => {
    const localized = mountLocate();
    localized.messages = { denied: "Standortfreigabe verweigert." };
    button(localized).click();
    geo.rejectCurrent(1, "User denied Geolocation");
    expect(statusText(localized)).toBe("Standortfreigabe verweigert.");

    const browserText = mountLocate();
    button(browserText).click();
    geo.rejectCurrent(1, "User denied Geolocation");
    expect(statusText(browserText)).toBe("User denied Geolocation");
  });

  it("clears the watch when tracking is denied", () => {
    const element = mountLocate({ track: "" });
    button(element).click();
    geo.failWatch(1);
    expect(geo.geolocation.clearWatch).toHaveBeenCalledWith(1);
    expect(element.tracking).toBe(false);
    expect(statusText(element)).toBe("Location permission was denied.");
  });

  it("stops the watch and removes its overlay on disconnect", () => {
    const element = mountLocate({ track: "", "show-position": "" });
    const map = fakeOverlayMap();
    element.map = map;
    button(element).click();
    geo.emitWatch(-157.86, 21.3, 30);
    expect(map.sources.size).toBe(1);
    element.remove();
    expect(geo.watches.size).toBe(0);
    expect(map.sources.size).toBe(0);
    expect(map.layers.size).toBe(0);
  });

  it("replaces a running watch when locate() is called again, so no watch is left behind", () => {
    const element = mountLocate({ track: "" });
    element.locate();
    element.locate();
    expect(geo.geolocation.watchPosition).toHaveBeenCalledTimes(2);
    expect(geo.geolocation.clearWatch).toHaveBeenCalledWith(1);
    expect([...geo.watches.keys()]).toEqual([2]);
    element.stopTracking();
    expect(geo.watches.size).toBe(0);
  });

  it("ignores a fix that lands after the control disconnected", () => {
    const element = mountLocate();
    const positions = collect<HonuaLocatePositionDetail>(element, "honua-locate-position");
    button(element).click();
    element.remove();
    geo.resolveCurrent(-157.86, 21.3, 25);
    expect(positions).toHaveLength(0);
    expect(element.position).toBeUndefined();
    expect(element.controller?.getState().viewport.center).toEqual([0, 0]);
  });

  it("clears the error state when tracking recovers after a timeout", () => {
    const element = mountLocate({ track: "" });
    button(element).click();
    geo.emitWatch(-157.86, 21.3, 30);
    geo.failWatch(3);
    expect(element.shadowRoot?.querySelector("section")?.getAttribute("data-locate-reason")).toBe("timeout");
    geo.emitWatch(-157.85, 21.31, 30);
    expect(element.shadowRoot?.querySelector("section")?.hasAttribute("data-locate-reason")).toBe(false);
    expect(element.shadowRoot?.querySelector(".control-panel__bar span")?.textContent).toBe("ready");
    expect(statusText(element)).toBe("Tracking location.");
  });

  it("keeps an assigned map across a detach and redraws the marker on reattach", () => {
    const element = mountLocate({ "show-position": "" });
    const map = fakeOverlayMap();
    element.map = map;
    button(element).click();
    geo.resolveCurrent(-157.86, 21.3, 25);
    expect(map.sources.size).toBe(1);
    element.remove();
    expect(map.sources.size).toBe(0);
    expect(element.map).toBe(map);
    document.body.append(element);
    expect(map.sources.size).toBe(1);
  });

  it("moves the marker to the new for target immediately", () => {
    const first = Object.assign(document.createElement("div"), { id: "first-map", map: fakeOverlayMap() });
    const second = Object.assign(document.createElement("div"), { id: "second-map", map: fakeOverlayMap() });
    document.body.append(first, second);
    const element = mountLocate({ for: "first-map", "show-position": "" });
    button(element).click();
    geo.resolveCurrent(-157.86, 21.3, 25);
    expect(first.map.sources.size).toBe(1);
    element.setAttribute("for", "second-map");
    expect(first.map.sources.size).toBe(0);
    expect(second.map.sources.size).toBe(1);
  });

  it("sorts features by distance from the latest position", () => {
    const element = mountLocate();
    const features = [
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
    expect(element.sortByDistance(features).map((entry) => entry.distanceMeters)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    button(element).click();
    geo.resolveCurrent(-157.86, 21.3, 10);

    const ranked = element.sortByDistance(features);
    expect(ranked.map((entry) => entry.feature.id)).toEqual([
      "near-geoservices",
      "mid-point",
      "far-line",
      "no-geometry",
    ]);
    expect(ranked[0]?.distanceMeters).toBeCloseTo(103.6, 0);
    expect(ranked[3]?.distanceMeters).toBeUndefined();
    expect(sortFeaturesByDistance(features, { longitude: -157.6, latitude: 21.3 })[0]?.feature.id).toBe("far-line");
  });

  it("measures antipodal vertices as finite half-circumference distances", () => {
    const [ranked] = sortFeaturesByDistance([{ geometry: { type: "Point", coordinates: [180, 0] } }], {
      longitude: 0,
      latitude: 0,
    });
    expect(ranked?.distanceMeters).toBeCloseTo(Math.PI * 6_371_000, -1);
  });
});
