import { describe, expect, it } from "vitest";
import { HonuaCapabilityNotSupportedError, HonuaHttpError } from "../src/core/errors.js";
import {
  type IsochroneRequest,
  connectHonuaRoutingProvider,
  describeHonuaRouting,
  honuaRoutingProvider,
  requestTravelTimeAreas,
} from "../src/routing/index.js";
import {
  BUSY,
  DRIVING_METER_AREAS,
  HONUA_BASE_URL,
  NOT_ENTITLED,
  NO_NETWORK,
  ROUTING_DESCRIPTION,
  ROUTING_DESCRIPTION_NOT_ENTITLED,
  type RecordedResponse,
  WALKING_MINUTE_AREAS,
  areaPolygon,
  honuaRoutingFetch,
} from "./helpers/honua-routing-fixtures.js";

const origin = { longitude: -122.4, latitude: 37.7 };
const solve = async () => ({ path: [[-122.4, 37.7]] as [number, number][], totalLengthMeters: 0, totalTimeSeconds: 0 });

async function connect(response: RecordedResponse, description?: RecordedResponse) {
  const fetchFn = honuaRoutingFetch(response, description);
  const provider = await connectHonuaRoutingProvider({ baseUrl: HONUA_BASE_URL, fetchFn, solve });
  return { provider, fetchFn };
}

function sentBody(fetchFn: ReturnType<typeof honuaRoutingFetch>): unknown {
  const call = fetchFn.mock.calls.find(([input]) => String(input).endsWith("/travel-time-areas"));
  return JSON.parse(String(call?.[1]?.body));
}

describe("the built-in routing provider reads the server's routing description", () => {
  it("declares drive-time areas only when the server lists them for this caller", async () => {
    const offered = await connect({ body: WALKING_MINUTE_AREAS });
    expect(offered.provider.capabilities).toEqual(["route", "isochrone"]);
    expect(String(offered.fetchFn.mock.calls[0]?.[0])).toBe("https://gis.example.test/api/v1/routing");

    const withheld = await connect({ body: WALKING_MINUTE_AREAS }, { body: ROUTING_DESCRIPTION_NOT_ENTITLED });
    expect(withheld.provider.capabilities).toEqual(["route"]);
    expect(await requestTravelTimeAreas(withheld.provider, { origin, minutes: [5] })).toEqual({
      status: "unsupported",
      capability: "isochrone",
      providerId: "honua",
    });
    expect(withheld.fetchFn).toHaveBeenCalledTimes(1);
  });

  it("parses the description and rejects one without numeric bounds", async () => {
    const fetchFn = honuaRoutingFetch({ body: {} });
    expect((await describeHonuaRouting({ baseUrl: HONUA_BASE_URL, fetchFn })).travelTimeAreas.maxMeters).toBe(50_000);
    const broken = {
      ...ROUTING_DESCRIPTION,
      travelTimeAreas: { ...ROUTING_DESCRIPTION.travelTimeAreas, maxLimits: "4" },
    };
    await expect(
      describeHonuaRouting({ baseUrl: HONUA_BASE_URL, fetchFn: honuaRoutingFetch({ body: {} }, { body: broken }) }),
    ).rejects.toBeInstanceOf(HonuaHttpError);
  });

  it("offers drive-time areas without a route solver, and refuses routes", async () => {
    const provider = await connectHonuaRoutingProvider({
      baseUrl: HONUA_BASE_URL,
      fetchFn: honuaRoutingFetch({ body: {} }),
    });
    expect(provider.capabilities).toEqual(["isochrone"]);
    await expect(provider.route([origin, origin])).rejects.toBeInstanceOf(HonuaCapabilityNotSupportedError);
    expect(honuaRoutingProvider(solve).capabilities).toEqual(["route"]);
  });
});

describe("drive-time area requests", () => {
  it("sends minutes with the server's travel mode name and returns areas in request order", async () => {
    const { provider, fetchFn } = await connect({ body: WALKING_MINUTE_AREAS });
    const outcome = await requestTravelTimeAreas(provider, { origin, minutes: [10, 5], travelMode: "pedestrian" });
    expect(sentBody(fetchFn)).toEqual({ origin, minutes: [10, 5], travelMode: "walking" });
    expect(outcome).toMatchObject({ status: "ready", provenance: { provider: "honua" } });
    expect(outcome.status === "ready" && outcome.contours.map((contour) => contour.minutes)).toEqual([10, 5]);
    expect(outcome.status === "ready" && outcome.unreachable).toBeUndefined();
  });

  it("sends meters and maps auto to driving", async () => {
    const { provider, fetchFn } = await connect({ body: DRIVING_METER_AREAS });
    const outcome = await requestTravelTimeAreas(provider, { origin, meters: [800], travelMode: "auto" });
    expect(sentBody(fetchFn)).toEqual({ origin, meters: [800], travelMode: "driving" });
    expect(outcome.status === "ready" && outcome.contours).toEqual([DRIVING_METER_AREAS.areas[0]]);
  });
});

describe("drive-time area responses", () => {
  it("reports an area with no geometry as nothing reachable rather than drawing it", async () => {
    const body = {
      travelMode: "driving",
      areas: [
        { minutes: 1, geometry: null },
        { minutes: 15, geometry: areaPolygon(-122.4, 37.7, 0.03) },
      ],
    };
    const { provider } = await connect({ body });
    const outcome = await requestTravelTimeAreas(provider, { origin, minutes: [1, 15] });
    expect(outcome).toMatchObject({ status: "ready", unreachable: [1] });
    expect(outcome.status === "ready" && outcome.contours.map((contour) => contour.minutes)).toEqual([15]);
  });

  it.each([
    { name: "a missing area", body: { areas: [WALKING_MINUTE_AREAS.areas[0]] } },
    { name: "areas out of order", body: { areas: [...WALKING_MINUTE_AREAS.areas].reverse() } },
    {
      name: "an open ring",
      body: {
        areas: [{ minutes: 10, geometry: { type: "Polygon", coordinates: [[[0, 0]]] } }, WALKING_MINUTE_AREAS.areas[1]],
      },
    },
  ])("rejects a response with $name", async ({ body }) => {
    const { provider } = await connect({ body });
    await expect(requestTravelTimeAreas(provider, { origin, minutes: [10, 5] })).rejects.toBeInstanceOf(HonuaHttpError);
  });
});

describe("the server's bounds are checked before any request", () => {
  it.each<{ request: Partial<IsochroneRequest>; message: RegExp }>([
    { request: { minutes: [1, 2, 3, 4, 5] }, message: /one to four/ },
    { request: { minutes: [61] }, message: /largest travel-time area is 60 minutes; 61 minutes/ },
    { request: { meters: [50_001] }, message: /largest travel-time area is 50000 meters; 50001 meters/ },
    { request: { minutes: [5, 5] }, message: /distinct/ },
    { request: { minutes: [0] }, message: /positive/ },
    {
      request: { minutes: [5], travelMode: "bicycle" },
      message: /no cycling travel mode; it offers driving, walking, trucking/,
    },
  ])("refuses $request", async ({ request, message }) => {
    const { provider, fetchFn } = await connect({ body: WALKING_MINUTE_AREAS });
    await expect(requestTravelTimeAreas(provider, { origin, ...request } as IsochroneRequest)).rejects.toThrow(message);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("refuses more limits than a server that allows fewer", async () => {
    const tight = { ...ROUTING_DESCRIPTION, travelTimeAreas: { ...ROUTING_DESCRIPTION.travelTimeAreas, maxLimits: 2 } };
    const { provider } = await connect({ body: WALKING_MINUTE_AREAS }, { body: tight });
    await expect(requestTravelTimeAreas(provider, { origin, minutes: [5, 10, 15] })).rejects.toThrow(
      "This server computes at most 2 travel-time areas per request; 3 were asked for.",
    );
  });
});

describe("server refusals are typed outcomes", () => {
  it.each([
    { response: NOT_ENTITLED, outcome: { status: "not-entitled", providerId: "honua" } },
    { response: NO_NETWORK, outcome: { status: "no-network", providerId: "honua" } },
    { response: BUSY, outcome: { status: "busy", providerId: "honua", retryAfterSeconds: 1 } },
  ])("answers $response.status as $outcome.status", async ({ response, outcome }) => {
    const { provider } = await connect(response);
    expect(await requestTravelTimeAreas(provider, { origin, minutes: [5] })).toEqual(outcome);
  });

  it("still rejects other failures", async () => {
    const { provider } = await connect({ status: 400, body: { detail: "Give either minutes or meters." } });
    await expect(requestTravelTimeAreas(provider, { origin, minutes: [5] })).rejects.toBeInstanceOf(HonuaHttpError);
  });
});

describe("travel modes and servers without a routing description", () => {
  it("matches the server's mode names regardless of case and sends the server's spelling", async () => {
    const modes = {
      ...ROUTING_DESCRIPTION,
      travelTimeAreas: { ...ROUTING_DESCRIPTION.travelTimeAreas, travelModes: ["Walking"] },
    };
    const { provider, fetchFn } = await connect({ body: WALKING_MINUTE_AREAS }, { body: modes });
    await requestTravelTimeAreas(provider, { origin, minutes: [10, 5], travelMode: "pedestrian" });
    expect(sentBody(fetchFn)).toMatchObject({ travelMode: "Walking" });
  });

  it("leaves the mode to the server when it lists none", async () => {
    const none = {
      ...ROUTING_DESCRIPTION,
      travelTimeAreas: { ...ROUTING_DESCRIPTION.travelTimeAreas, travelModes: [] },
    };
    const { provider, fetchFn } = await connect({ body: DRIVING_METER_AREAS }, { body: none });
    await requestTravelTimeAreas(provider, { origin, meters: [800], travelMode: "bicycle" });
    expect(sentBody(fetchFn)).toMatchObject({ travelMode: "cycling" });
  });

  it("routes through the solver when the server has no routing description, and rejects without one", async () => {
    const missing = { status: 404, body: { title: "Not Found" } };
    const { provider } = await connect({ body: {} }, missing);
    expect(provider.capabilities).toEqual(["route"]);
    await expect(
      connectHonuaRoutingProvider({ baseUrl: HONUA_BASE_URL, fetchFn: honuaRoutingFetch({ body: {} }, missing) }),
    ).rejects.toBeInstanceOf(HonuaHttpError);
  });
});
