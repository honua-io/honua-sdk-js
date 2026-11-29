import { expect, it, vi } from "vitest";

import {
  type ProviderRouteResult,
  type RouteWaypoint,
  type RoutingProvider,
  type TravelCost,
  findClosestFacilities,
  honuaRoutingProvider,
  osrmRoutingProvider,
  requestTravelTimeAreas,
  valhallaRoutingProvider,
} from "../src/routing/index.js";

const ORIGIN: RouteWaypoint = { longitude: -157.858, latitude: 21.306 };
const PROVENANCE = { provider: "fixture", attribution: "Fixture routing" };
const destinations = [-157.85, -157.84, -157.83, -157.82].map((longitude) => ({ longitude, latitude: 21.306 }));

function trip(seconds: number, meters: number): ProviderRouteResult {
  return { geometry: [], distanceMeters: meters, durationSeconds: seconds, legs: [], provenance: PROVENANCE };
}

/** Durations and distances keyed by destination longitude; a missing key has no route. */
function fixtureProvider(costs: ReadonlyMap<number, TravelCost>, capabilities: RoutingProvider["capabilities"]) {
  const route = vi.fn(async (waypoints: readonly RouteWaypoint[]) => {
    const cost = costs.get(waypoints[1]?.longitude ?? Number.NaN);
    if (!cost) throw new Error("no route");
    return trip(cost.durationSeconds, cost.distanceMeters ?? 0);
  });
  const matrix = vi.fn(async (request: { destinations: readonly RouteWaypoint[] }) => ({
    costs: request.destinations.map((destination) => costs.get(destination.longitude)),
    provenance: PROVENANCE,
  }));
  return { id: "fixture", capabilities, attribution: PROVENANCE.attribution, route, matrix };
}

const COSTS = new Map<number, TravelCost>([
  [-157.85, { durationSeconds: 600, distanceMeters: 900 }],
  [-157.84, { durationSeconds: 120, distanceMeters: 2000 }],
  [-157.83, { durationSeconds: 120, distanceMeters: 1500 }],
]);

it("closest facilities: one matrix request ranks every destination and only the top N are routed", async () => {
  const provider = fixtureProvider(COSTS, ["route", "matrix"]);
  const result = await findClosestFacilities(provider, { origin: ORIGIN, destinations, routeCount: 2 });
  expect(result.method).toBe("matrix");
  expect(provider.matrix).toHaveBeenCalledTimes(1);
  expect(provider.route).toHaveBeenCalledTimes(2);
  expect(result.requestCount).toBe(3);
  expect(result.facilities.map((facility) => facility.index)).toEqual([2, 1, 0, 3]);
  expect(result.facilities.map((facility) => facility.route !== undefined)).toEqual([true, true, false, false]);
  expect(result.facilities[3]).toEqual({ destination: destinations[3], index: 3 });
});

it("closest facilities: without a matrix each destination is routed once and unreachable ones rank last", async () => {
  const provider = fixtureProvider(COSTS, ["route"]);
  const result = await findClosestFacilities(provider, { origin: ORIGIN, destinations, routeCount: 1 });
  expect(result.method).toBe("routes");
  expect(provider.matrix).not.toHaveBeenCalled();
  expect(provider.route).toHaveBeenCalledTimes(4);
  expect(result.requestCount).toBe(4);
  expect(result.facilities.map((facility) => facility.index)).toEqual([2, 1, 0, 3]);
  expect(result.facilities[0]?.route?.durationSeconds).toBe(120);
  expect(result.facilities[1]?.route).toBeUndefined();
  expect(result.facilities[3]?.cost).toBeUndefined();
  expect(result.facilities[3]?.routeError).toBeInstanceOf(Error);
});

it("closest facilities: equal costs fall back to the other measure, then to request order", async () => {
  const tied = new Map<number, TravelCost>([
    [-157.85, { durationSeconds: 300, distanceMeters: 800 }],
    [-157.84, { durationSeconds: 300, distanceMeters: 800 }],
    [-157.83, { durationSeconds: 300, distanceMeters: 700 }],
    [-157.82, { durationSeconds: 200, distanceMeters: 800 }],
  ]);
  const provider = fixtureProvider(tied, ["route", "matrix"]);
  const byTime = await findClosestFacilities(provider, { origin: ORIGIN, destinations, routeCount: 0 });
  expect(byTime.facilities.map((facility) => facility.index)).toEqual([3, 2, 0, 1]);
  expect(provider.route).not.toHaveBeenCalled();
  const byDistance = await findClosestFacilities(provider, {
    origin: ORIGIN,
    destinations,
    rankBy: "travel-distance",
    routeCount: 0,
  });
  expect(byDistance.facilities.map((facility) => facility.index)).toEqual([2, 3, 0, 1]);
});

it("closest facilities: a failed route for a top destination keeps its matrix cost and reports the error", async () => {
  const provider = fixtureProvider(COSTS, ["route", "matrix"]);
  provider.route.mockRejectedValueOnce(new Error("route service down"));
  const result = await findClosestFacilities(provider, { origin: ORIGIN, destinations });
  expect(result.facilities[0]?.cost).toEqual({ durationSeconds: 120, distanceMeters: 1500 });
  expect(result.facilities[0]?.routeError).toBeInstanceOf(Error);
  expect(result.requestCount).toBe(2);
});

it("closest facilities: rejects a provider without routes, an aborted signal, and answers no destinations", async () => {
  const provider = fixtureProvider(COSTS, ["matrix"]);
  await expect(findClosestFacilities(provider, { origin: ORIGIN, destinations })).rejects.toThrow(/route/);
  const routed = fixtureProvider(COSTS, ["route"]);
  const aborted = AbortSignal.abort(new Error("stopped"));
  await expect(findClosestFacilities(routed, { origin: ORIGIN, destinations, signal: aborted })).rejects.toThrow(
    "stopped",
  );
  const empty = await findClosestFacilities(routed, { origin: ORIGIN, destinations: [] });
  expect(empty).toEqual({ facilities: [], method: "routes", requestCount: 0 });
  expect(routed.route).not.toHaveBeenCalled();
});

it("travel-time areas: a route-only provider returns a typed unsupported outcome and makes no request", async () => {
  const solve = vi.fn();
  const honua = honuaRoutingProvider(solve);
  const outcome = await requestTravelTimeAreas(honua, { origin: ORIGIN, minutes: [10] });
  expect(outcome).toEqual({ status: "unsupported", capability: "isochrone", providerId: "honua" });
  expect(solve).not.toHaveBeenCalled();
  const fetchFn = vi.fn<typeof fetch>();
  const osrm = osrmRoutingProvider({ baseUrl: "https://routing.example.test", fetchFn });
  await expect(requestTravelTimeAreas(osrm, { origin: ORIGIN, minutes: [10] })).resolves.toMatchObject({
    status: "unsupported",
    providerId: "osrm",
  });
  expect(fetchFn).not.toHaveBeenCalled();
});

it("travel-time areas: a provider that offers them returns the contours as a ready outcome", async () => {
  const ring = [
    [-157.9, 21.3],
    [-157.8, 21.3],
    [-157.8, 21.4],
    [-157.9, 21.3],
  ];
  const body = {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { contour: 10, metric: "time" },
        geometry: { type: "Polygon", coordinates: [ring] },
      },
    ],
  };
  const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(body)));
  const valhalla = valhallaRoutingProvider({ baseUrl: "https://routing.example.test", fetchFn });
  const outcome = await requestTravelTimeAreas(valhalla, { origin: ORIGIN, minutes: [10] });
  expect(outcome.status).toBe("ready");
  expect(outcome.status === "ready" && outcome.contours.map((contour) => contour.minutes)).toEqual([10]);
});
