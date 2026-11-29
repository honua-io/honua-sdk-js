// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Query } from "../src/contract/types.js";
import {
  type HonuaNearbyChangeDetail,
  type HonuaNearbyElement,
  type HonuaNearbySelectDetail,
  defineHonuaWebComponents,
} from "../src/web-components/index.js";
import { ORIGIN, SCHOOLS, featureSource, flush, routing } from "./helpers/nearby-fixtures.js";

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

function mount(): HonuaNearbyElement {
  const element = document.createElement("honua-nearby");
  element.layers = [{ id: "schools", title: "Schools", source: featureSource(SCHOOLS), titleField: "name" }];
  document.body.append(element);
  return element;
}

function shadow(element: HTMLElement): ShadowRoot {
  if (!element.shadowRoot) throw new Error("missing shadow root");
  return element.shadowRoot;
}

it("<honua-nearby>: searches from a geocode selection and states that distances are straight-line without routing", async () => {
  const element = mount();
  const changes: HonuaNearbyChangeDetail[] = [];
  element.addEventListener("honua-nearby-change", (event) => changes.push(event.detail));
  expect(shadow(element).querySelector("[part=status]")?.textContent).toBe("Choose a place to see what is nearby.");

  document.dispatchEvent(
    new CustomEvent("honua-geocode-select", { detail: { candidate: { longitude: ORIGIN[0], latitude: ORIGIN[1] } } }),
  );
  expect(shadow(element).querySelector("section")?.getAttribute("aria-busy")).toBe("true");
  expect(shadow(element).querySelector("section")?.getAttribute("aria-label")).toBe("Nearby");
  expect(shadow(element).querySelector("[part=status]")?.getAttribute("role")).toBe("status");
  expect(shadow(element).querySelector("[part=status]")?.getAttribute("aria-live")).toBe("polite");
  await flush();
  expect(changes.at(-1)?.status).toBe("ready");
  expect(shadow(element).querySelector("[part=status]")?.textContent).toBe(
    "Straight-line distances; no routing provider is configured.",
  );
  const buttons = [...shadow(element).querySelectorAll("button[part=result]")].map((button) => button.textContent);
  expect(buttons).toEqual(["Near School · 104 m", "Far School · 1.9 km"]);
});

it("<honua-nearby>: follows map clicks only when configured to", async () => {
  const element = mount();
  document.dispatchEvent(new CustomEvent("honua-map-click", { detail: { lngLat: ORIGIN } }));
  await flush();
  expect(element.status).toBe("idle");
  element.setAttribute("origin-events", "click");
  document.dispatchEvent(new CustomEvent("honua-map-click", { detail: { lngLat: ORIGIN } }));
  await flush();
  expect(element.status).toBe("ready");
});

it("<honua-nearby>: selects a result: emits the event, fills the directions control and draws the route", async () => {
  const element = mount();
  const map = { addSource: vi.fn(), getSource: vi.fn(), addLayer: vi.fn(), getLayer: vi.fn(), removeLayer: vi.fn() };
  const directions = { route: undefined as unknown };
  element.map = map;
  element.directions = directions as never;
  element.routing = routing(["route"]);
  element.origin = ORIGIN;
  await flush();
  expect(shadow(element).querySelector("[part=status]")?.textContent).toBe(
    "Ranked by straight-line distance; times are travel time.",
  );

  const selections: HonuaNearbySelectDetail[] = [];
  element.addEventListener("honua-nearby-select", (event) => selections.push(event.detail));
  shadow(element).querySelector<HTMLButtonElement>("button[part=result]")?.click();
  expect(selections).toHaveLength(1);
  expect(selections[0]?.result.title).toBe("Near School");
  expect(directions.route).toMatchObject({
    summary: "Near School · 104 m · 10 min",
    polyline: { type: "LineString" },
  });
  expect(map.addSource).toHaveBeenCalledWith(
    expect.stringMatching(/^honua-nearby-\d+-route$/),
    expect.objectContaining({ type: "geojson" }),
  );
});

it("<honua-nearby>: requests travel-time areas when isochrone minutes are set and reports them", async () => {
  const element = mount();
  const provider = routing();
  element.routing = provider;
  element.setAttribute("isochrone-minutes", "5, 10");
  const changes: HonuaNearbyChangeDetail[] = [];
  element.addEventListener("honua-nearby-change", (event) => changes.push(event.detail));
  element.origin = ORIGIN;
  await flush();
  expect(provider.isochrone).toHaveBeenCalledWith(expect.objectContaining({ minutes: [5, 10] }));
  expect(changes.at(-1)?.isochrones).toHaveLength(1);

  provider.isochrone.mockRejectedValueOnce(new Error("no isochrones"));
  element.origin = [ORIGIN[0], ORIGIN[1] + 0.0001];
  await flush();
  expect(changes.at(-1)?.status).toBe("ready");
  expect(changes.at(-1)?.isochroneError).toBeInstanceOf(Error);
});

it("<honua-nearby>: reports an invalid origin and a failing layer without throwing", async () => {
  const element = mount();
  element.origin = [999, 0];
  await flush();
  expect(element.status).toBe("error");
  expect(shadow(element).querySelector("[role=alert]")?.textContent).toBe("Nearby features could not be found.");

  element.layers = [{ id: "broken", title: "Hydrants", source: { query: () => Promise.reject(new Error("down")) } }];
  element.origin = ORIGIN;
  await flush();
  expect(shadow(element).querySelector("[part=layer-error]")?.textContent).toBe("Hydrants could not be searched.");
});

it("<honua-nearby>: renders caller messages in German", async () => {
  const element = mount();
  element.setAttribute("locale", "de-DE");
  element.messages = {
    label: "In der Nähe",
    idle: "Ort wählen.",
    searching: "Suche …",
    distanceOnly: "Luftlinie; kein Routing konfiguriert.",
    empty: "Nichts in der Nähe.",
    error: () => "Suche fehlgeschlagen.",
    layerError: (title) => `${title} nicht durchsuchbar.`,
  };
  expect(shadow(element).querySelector("h3")?.textContent).toBe("In der Nähe");
  expect(shadow(element).querySelector("[part=status]")?.textContent).toBe("Ort wählen.");
  element.origin = ORIGIN;
  expect(shadow(element).querySelector("[part=status]")?.textContent).toBe("Suche …");
  await flush();
  expect(shadow(element).querySelector("[part=status]")?.textContent).toBe("Luftlinie; kein Routing konfiguriert.");
  expect(shadow(element).querySelector("button[part=result]")?.textContent).toBe("Near School · 104 m");
  element.layers = [];
  await flush();
  expect(shadow(element).querySelector("[part=status]")?.textContent).toBe("Nichts in der Nähe.");
});

it("<honua-nearby>: releases its origin listeners, aborts the search and removes its overlays on disconnect", async () => {
  const element = mount();
  const removeLayer = vi.fn();
  const removeSource = vi.fn();
  element.map = { getLayer: () => ({}), getSource: () => ({}), removeLayer, removeSource };
  let signal: AbortSignal | undefined;
  element.layers = [
    {
      id: "slow",
      title: "Slow",
      source: {
        query: (request) => {
          signal = request?.signal;
          return new Promise(() => undefined);
        },
      },
    },
  ];
  element.origin = ORIGIN;
  await flush();
  element.remove();
  expect(signal?.aborted).toBe(true);
  expect(removeSource).toHaveBeenCalledWith(expect.stringMatching(/^honua-nearby-\d+-route$/));
  expect(removeSource).toHaveBeenCalledWith(expect.stringMatching(/^honua-nearby-\d+-isochrone$/));

  document.dispatchEvent(
    new CustomEvent("honua-geocode-select", { detail: { candidate: { longitude: 1, latitude: 2 } } }),
  );
  expect(element.origin).toEqual(ORIGIN);
  document.body.append(element);
  document.dispatchEvent(
    new CustomEvent("honua-geocode-select", { detail: { candidate: { longitude: 1, latitude: 2 } } }),
  );
  expect(element.origin).toEqual([1, 2]);
  element.remove();
});

it("<honua-nearby>: starts no search while detached and searches again on reconnect", async () => {
  const requests: Query[] = [];
  const element = document.createElement("honua-nearby");
  element.layers = [{ id: "schools", title: "Schools", source: featureSource(SCHOOLS, requests) }];
  element.origin = ORIGIN;
  await flush();
  expect(requests).toHaveLength(0);
  document.body.append(element);
  await flush();
  expect(requests).toHaveLength(1);
  expect(element.status).toBe("ready");
  element.remove();
});

it("<honua-nearby>: keeps overlays per instance and falls back to the default locale for an invalid tag", async () => {
  const first = mount();
  const second = mount();
  const removed: string[] = [];
  const map = {
    getLayer: () => ({}),
    getSource: () => ({}),
    removeLayer: () => undefined,
    removeSource: (id: string) => removed.push(id),
  };
  first.map = map;
  second.map = map;
  removed.length = 0;
  first.remove();
  expect(new Set(removed.map((id) => id.split("-")[2])).size).toBe(1);
  second.setAttribute("locale", "en_US");
  second.origin = ORIGIN;
  await flush();
  expect(shadow(second).querySelector("button[part=result]")?.textContent).toBe("Near School · 104 m");
});

it("<honua-nearby>: emits exactly one selection per click after repeated renders", async () => {
  const element = mount();
  element.origin = ORIGIN;
  await flush();
  for (let index = 0; index < 5; index += 1) element.setAttribute("label", `Nearby ${index}`);
  const selections: HonuaNearbySelectDetail[] = [];
  element.addEventListener("honua-nearby-select", (event) => selections.push(event.detail));
  shadow(element).querySelector<HTMLButtonElement>("button[part=result]")?.click();
  expect(selections).toHaveLength(1);
});

it("<honua-nearby>: reports a route the map rejects on the selection instead of throwing", async () => {
  const element = mount();
  element.map = {
    getSource: () => undefined,
    addSource: () => {
      throw new Error("style is loading");
    },
    addLayer: () => undefined,
  };
  element.routing = routing(["route"]);
  element.origin = ORIGIN;
  await flush();
  const selections: HonuaNearbySelectDetail[] = [];
  element.addEventListener("honua-nearby-select", (event) => selections.push(event.detail));
  shadow(element).querySelector<HTMLButtonElement>("button[part=result]")?.click();
  expect(selections[0]?.routeDrawError).toBeInstanceOf(Error);
});
