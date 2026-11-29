import { expect, it } from "vitest";

import type { Query } from "../src/contract/types.js";
import { findNearbyFeatures, isNearbyOrigin, originFromEvent } from "../src/web-components/index.js";
import { ORIGIN, PARCELS, SCHOOLS, featureSource, routing } from "./helpers/nearby-fixtures.js";

it("findNearbyFeatures: returns the closest features within the radius from one bounded WGS84 query per layer", async () => {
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

it("findNearbyFeatures: puts a containing polygon at distance zero", async () => {
  const [parcels] = await findNearbyFeatures(ORIGIN, [
    { id: "parcels", title: "Parcels", source: featureSource(PARCELS), titleField: "parcel" },
  ]);
  expect(parcels?.results[0]).toMatchObject({ title: "A-1", distanceMeters: 0, location: ORIGIN });
});

it("findNearbyFeatures: adds travel time from the routing provider and can rank by it", async () => {
  const provider = routing();
  const layers = [{ id: "schools", title: "Schools", source: featureSource(SCHOOLS), titleField: "name" }];
  const [byDistance] = await findNearbyFeatures(ORIGIN, layers, { routing: provider });
  expect(byDistance?.results.map((result) => result.route?.durationSeconds)).toEqual([600, 60]);
  const [byTime] = await findNearbyFeatures(ORIGIN, layers, { routing: provider, rankBy: "travel-time" });
  expect(byTime?.results.map((result) => result.title)).toEqual(["Far School", "Near School"]);
});

it("findNearbyFeatures: keeps a result whose route failed and records why", async () => {
  const provider = routing();
  provider.route.mockRejectedValueOnce(new Error("no road"));
  const [schools] = await findNearbyFeatures(
    ORIGIN,
    [{ id: "schools", title: "Schools", source: featureSource(SCHOOLS), limit: 1 }],
    { routing: provider },
  );
  expect(schools?.results[0]?.routeError).toBeInstanceOf(Error);
});

it("findNearbyFeatures: reports a failing layer without failing the others", async () => {
  const results = await findNearbyFeatures(ORIGIN, [
    { id: "broken", title: "Broken", source: { query: () => Promise.reject(new Error("offline")) } },
    { id: "schools", title: "Schools", source: featureSource(SCHOOLS) },
  ]);
  expect(results[0]?.error).toBeInstanceOf(Error);
  expect(results[1]?.results).toHaveLength(2);
});

it("findNearbyFeatures: searches both sides of the antimeridian", async () => {
  const requests: Query[] = [];
  const source = featureSource([{ attributes: { name: "East" }, geometry: { x: -179.999, y: 0 } }], requests);
  const [layer] = await findNearbyFeatures([179.999, 0], [{ id: "a", title: "A", source }]);
  expect(requests).toHaveLength(2);
  expect(layer?.results[0]?.distanceMeters).toBeCloseTo(222, 0);
});

it("findNearbyFeatures: does not route after the search was aborted", async () => {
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

it("findNearbyFeatures: rejects an origin outside WGS84", async () => {
  expect(isNearbyOrigin([200, 0])).toBe(false);
  expect(isNearbyOrigin([Number.NaN, 0])).toBe(false);
  await expect(findNearbyFeatures([200, 0], [])).rejects.toThrow(RangeError);
});

const all = new Set(["search", "locate", "click"] as const);

it("originFromEvent: reads search, locate and map-click origins", () => {
  const search = new CustomEvent("honua-geocode-select", { detail: { candidate: { longitude: 1, latitude: 2 } } });
  const locate = new CustomEvent("honua-locate-change", {
    detail: { status: "ready", viewport: { center: [3, 4] } },
  });
  const click = new CustomEvent("honua-map-click", { detail: { lngLat: [5, 6] } });
  expect(originFromEvent(search, all)).toEqual([1, 2]);
  expect(originFromEvent(locate, all)).toEqual([3, 4]);
  expect(originFromEvent(click, all)).toEqual([5, 6]);
});

it("originFromEvent: ignores events the control is not configured for and unusable details", () => {
  const click = new CustomEvent("honua-map-click", { detail: { lngLat: [5, 6] } });
  expect(originFromEvent(click, new Set(["search"] as const))).toBeUndefined();
  const failedLocate = new CustomEvent("honua-locate-change", { detail: { status: "error" } });
  expect(originFromEvent(failedLocate, all)).toBeUndefined();
});

it("findNearbyFeatures: queries an envelope wide enough for a feature at the radius edge", async () => {
  const requests: Query[] = [];
  const source = featureSource([{ attributes: { name: "Edge" }, geometry: { x: 0, y: 0.01798 } }], requests);
  await findNearbyFeatures([0, 0], [{ id: "edge", title: "Edge", source }]);
  const envelope = requests[0]?.spatialFilter?.geometry as { ymax: number; xmax: number };
  expect(envelope.ymax).toBeGreaterThan(0.01798);
  expect(envelope.xmax).toBeGreaterThan(0.01798);
});

it("findNearbyFeatures: stops waiting on a routing provider once the search is aborted", async () => {
  const provider = routing();
  provider.route.mockImplementation(() => new Promise(() => undefined));
  const abort = new AbortController();
  const pending = findNearbyFeatures(ORIGIN, [{ id: "s", title: "S", source: featureSource(SCHOOLS) }], {
    routing: provider,
    signal: abort.signal,
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  abort.abort();
  const [layer] = await pending;
  expect(layer?.error).toBeDefined();
});
