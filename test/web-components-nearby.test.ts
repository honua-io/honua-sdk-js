// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Query, Result } from "../src/contract/types.js";
import type { RoutingProvider } from "../src/routing/index.js";
import {
  type HonuaNearbyChangeDetail,
  type HonuaNearbyElement,
  type HonuaNearbyLayer,
  type HonuaNearbySelectDetail,
  defineHonuaWebComponents,
  findNearbyFeatures,
  isNearbyOrigin,
  originFromEvent,
} from "../src/web-components/index.js";

const ORIGIN = [-157.858, 21.306] as const;

function featureSource(features: Result["features"], requests: Query[] = []): HonuaNearbyLayer["source"] {
  return {
    async query(request?: Query): Promise<Result> {
      if (request) requests.push(request);
      return { features, exceededTransferLimit: false };
    },
  };
}

const SCHOOLS: Result["features"] = [
  { attributes: { id: 1, name: "Far School" }, geometry: { x: -157.84, y: 21.306 } },
  { attributes: { id: 2, name: "Near School" }, geometry: { type: "Point", coordinates: [-157.857, 21.306] } },
  { attributes: { id: 3, name: "Out Of Range" }, geometry: { x: -157.5, y: 21.306 } },
  { attributes: { id: 4, name: "No Geometry" }, geometry: null },
];

const PARCELS: Result["features"] = [
  {
    attributes: { parcel: "A-1" },
    geometry: {
      rings: [
        [
          [-157.86, 21.305],
          [-157.856, 21.305],
          [-157.856, 21.307],
          [-157.86, 21.307],
          [-157.86, 21.305],
        ],
      ],
    },
  },
];

function routing(capabilities: RoutingProvider["capabilities"] = ["route", "isochrone"]): RoutingProvider & {
  readonly route: ReturnType<typeof vi.fn>;
  readonly isochrone: ReturnType<typeof vi.fn>;
} {
  const provenance = { provider: "fixture", attribution: "Fixture routing" };
  return {
    id: "fixture",
    capabilities,
    attribution: "Fixture routing",
    route: vi.fn(async (waypoints: readonly { longitude: number }[]) => {
      const longitude = waypoints[1]?.longitude ?? 0;
      return {
        geometry: [
          [ORIGIN[0], ORIGIN[1]],
          [longitude, ORIGIN[1]],
        ],
        distanceMeters: 1000,
        durationSeconds: longitude === -157.84 ? 60 : 600,
        legs: [],
        provenance,
      };
    }),
    isochrone: vi.fn(async () => ({
      contours: [
        {
          minutes: 5,
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [-157.9, 21.3],
                [-157.8, 21.3],
                [-157.8, 21.4],
                [-157.9, 21.3],
              ],
            ],
          },
        },
      ],
      provenance,
    })),
  } as never;
}

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("findNearbyFeatures", () => {
  it("returns the closest features within the radius from one bounded WGS84 query per layer", async () => {
    const requests: Query[] = [];
    const [schools] = await findNearbyFeatures(ORIGIN, [
      { id: "schools", title: "Schools", source: featureSource(SCHOOLS, requests), titleField: "name", idField: "id" },
    ]);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ outSr: 4326, returnGeometry: true, pagination: { limit: 200 } });
    expect(requests[0]?.spatialFilter?.geometryType).toBe("esriGeometryEnvelope");
    expect(schools?.results.map((result) => result.title)).toEqual(["Near School", "Far School"]);
    expect(schools?.results[0]?.featureId).toBe(2);
    expect(schools?.results[0]?.distanceMeters).toBeCloseTo(104, 0);
    expect(schools?.results[0]?.route).toBeUndefined();
  });

  it("puts a containing polygon at distance zero", async () => {
    const [parcels] = await findNearbyFeatures(ORIGIN, [
      { id: "parcels", title: "Parcels", source: featureSource(PARCELS), titleField: "parcel" },
    ]);
    expect(parcels?.results[0]).toMatchObject({ title: "A-1", distanceMeters: 0, location: ORIGIN });
  });

  it("adds travel time from the routing provider and can rank by it", async () => {
    const provider = routing();
    const layers = [{ id: "schools", title: "Schools", source: featureSource(SCHOOLS), titleField: "name" }];
    const [byDistance] = await findNearbyFeatures(ORIGIN, layers, { routing: provider });
    expect(byDistance?.results.map((result) => result.route?.durationSeconds)).toEqual([600, 60]);
    const [byTime] = await findNearbyFeatures(ORIGIN, layers, { routing: provider, rankBy: "travel-time" });
    expect(byTime?.results.map((result) => result.title)).toEqual(["Far School", "Near School"]);
  });

  it("keeps a result whose route failed and records why", async () => {
    const provider = routing();
    provider.route.mockRejectedValueOnce(new Error("no road"));
    const [schools] = await findNearbyFeatures(
      ORIGIN,
      [{ id: "schools", title: "Schools", source: featureSource(SCHOOLS), limit: 1 }],
      { routing: provider },
    );
    expect(schools?.results[0]?.routeError).toBeInstanceOf(Error);
  });

  it("reports a failing layer without failing the others", async () => {
    const results = await findNearbyFeatures(ORIGIN, [
      { id: "broken", title: "Broken", source: { query: () => Promise.reject(new Error("offline")) } },
      { id: "schools", title: "Schools", source: featureSource(SCHOOLS) },
    ]);
    expect(results[0]?.error).toBeInstanceOf(Error);
    expect(results[1]?.results).toHaveLength(2);
  });

  it("searches both sides of the antimeridian", async () => {
    const requests: Query[] = [];
    const source = featureSource([{ attributes: { name: "East" }, geometry: { x: -179.999, y: 0 } }], requests);
    const [layer] = await findNearbyFeatures([179.999, 0], [{ id: "a", title: "A", source }]);
    expect(requests).toHaveLength(2);
    expect(layer?.results[0]?.distanceMeters).toBeCloseTo(222, 0);
  });

  it("does not route after the search was aborted", async () => {
    const provider = routing();
    const abort = new AbortController();
    const source = {
      query: async () => {
        abort.abort();
        return { features: SCHOOLS, exceededTransferLimit: false };
      },
    };
    const [layer] = await findNearbyFeatures(ORIGIN, [{ id: "s", title: "S", source }], {
      routing: provider,
      signal: abort.signal,
    });
    expect(provider.route).not.toHaveBeenCalled();
    expect(layer?.error).toBeDefined();
  });

  it("rejects an origin outside WGS84", async () => {
    expect(isNearbyOrigin([200, 0])).toBe(false);
    expect(isNearbyOrigin([Number.NaN, 0])).toBe(false);
    await expect(findNearbyFeatures([200, 0], [])).rejects.toThrow(RangeError);
  });
});

describe("originFromEvent", () => {
  const all = new Set(["search", "locate", "click"] as const);

  it("reads search, locate and map-click origins", () => {
    const search = new CustomEvent("honua-geocode-select", { detail: { candidate: { longitude: 1, latitude: 2 } } });
    const locate = new CustomEvent("honua-locate-change", {
      detail: { status: "ready", viewport: { center: [3, 4] } },
    });
    const click = new CustomEvent("honua-map-click", { detail: { lngLat: [5, 6] } });
    expect(originFromEvent(search, all)).toEqual([1, 2]);
    expect(originFromEvent(locate, all)).toEqual([3, 4]);
    expect(originFromEvent(click, all)).toEqual([5, 6]);
  });

  it("ignores events the control is not configured for and unusable details", () => {
    const click = new CustomEvent("honua-map-click", { detail: { lngLat: [5, 6] } });
    expect(originFromEvent(click, new Set(["search"] as const))).toBeUndefined();
    const failedLocate = new CustomEvent("honua-locate-change", { detail: { status: "error" } });
    expect(originFromEvent(failedLocate, all)).toBeUndefined();
  });
});

describe("<honua-nearby>", () => {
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

  it("searches from a geocode selection and states that distances are straight-line without routing", async () => {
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

  it("follows map clicks only when configured to", async () => {
    const element = mount();
    document.dispatchEvent(new CustomEvent("honua-map-click", { detail: { lngLat: ORIGIN } }));
    await flush();
    expect(element.status).toBe("idle");
    element.setAttribute("origin-events", "click");
    document.dispatchEvent(new CustomEvent("honua-map-click", { detail: { lngLat: ORIGIN } }));
    await flush();
    expect(element.status).toBe("ready");
  });

  it("selects a result: emits the event, fills the directions control and draws the route", async () => {
    const element = mount();
    const map = { addSource: vi.fn(), getSource: vi.fn(), addLayer: vi.fn(), getLayer: vi.fn(), removeLayer: vi.fn() };
    const directions = { route: undefined as unknown };
    element.map = map;
    element.directions = directions as never;
    element.routing = routing(["route"]);
    element.origin = ORIGIN;
    await flush();
    expect(shadow(element).querySelector("[part=status]")?.textContent).toBe("");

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

  it("requests travel-time areas when isochrone minutes are set and reports them", async () => {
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

  it("reports an invalid origin and a failing layer without throwing", async () => {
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

  it("renders caller messages in German", async () => {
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

  it("releases its origin listeners, aborts the search and removes its overlays on disconnect", async () => {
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

  it("starts no search while detached and searches again on reconnect", async () => {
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

  it("keeps overlays per instance and falls back to the default locale for an invalid tag", async () => {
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

  it("emits exactly one selection per click after repeated renders", async () => {
    const element = mount();
    element.origin = ORIGIN;
    await flush();
    for (let index = 0; index < 5; index += 1) element.setAttribute("label", `Nearby ${index}`);
    const selections: HonuaNearbySelectDetail[] = [];
    element.addEventListener("honua-nearby-select", (event) => selections.push(event.detail));
    shadow(element).querySelector<HTMLButtonElement>("button[part=result]")?.click();
    expect(selections).toHaveLength(1);
  });
});
