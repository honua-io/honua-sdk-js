import { HonuaCapabilityNotSupportedError, HonuaHttpError, createHonua } from "@honua/sdk";
import * as routing from "@honua/sdk/routing";
import { expect, it, vi } from "vitest";

const baseUrl = "https://gis.example.org";
const request = { origin: [-156.45, 20.88], minutes: [5, 10], travelMode: "driving" } as const;
const routeRequest = {
  stops: [
    { longitude: -122.4, latitude: 37.7 },
    { longitude: -122.3, latitude: 37.8 },
  ],
  travelMode: "driving",
} as const;

const areasFrom = (fetch: typeof globalThis.fetch) =>
  routing.createRouter(createHonua({ baseUrl, retries: 0, fetch })).travelAreas(request);

const routeFrom = (fetch: typeof globalThis.fetch, req: routing.RouteRequest = routeRequest) =>
  routing.createRouter(createHonua({ baseUrl, retries: 0, fetch })).route(req);

it("offers no way to get a route or travel area that no server computed", () => {
  expect(Object.keys(routing)).toEqual(["createRouter"]);
  expect(Object.keys(routing.createRouter(createHonua({ baseUrl })))).toEqual(["travelAreas", "route"]);
});

it("rejects with a not-supported error, and sends nothing, when no server is configured", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  const rejection = await routing
    .createRouter(createHonua({ fetch }))
    .travelAreas(request)
    .catch((error: unknown) => error);

  expect(rejection).toBeInstanceOf(HonuaCapabilityNotSupportedError);
  expect(rejection).toMatchObject({ kind: "capability", capability: "travelAreas" });
  expect(fetch).not.toHaveBeenCalled();
});

it.each([404, 405, 501])("rejects with a not-supported error when the server answers %i", async (status) => {
  const detail = "The server has no solvable road network.";
  const rejection = await areasFrom(async () => Response.json({ title: "Routing", status, detail }, { status })).catch(
    (error: unknown) => error,
  );

  expect(rejection).toBeInstanceOf(HonuaCapabilityNotSupportedError);
  expect(rejection).toMatchObject({ message: expect.stringContaining(detail), cause: { status } });
});

it("passes other server failures through", async () => {
  const fetch = async () => Response.json({ message: "Origin is outside the network" }, { status: 400 });
  await expect(areasFrom(fetch)).rejects.toBeInstanceOf(HonuaHttpError);
});

it("returns the area the server computed for each limit", async () => {
  const geometry = {
    type: "Polygon",
    coordinates: [
      [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 0],
      ],
    ],
  };
  const served = {
    travelMode: "driving",
    areas: [
      { minutes: 5, geometry: null },
      { minutes: 10, geometry },
    ],
  };
  const sent: unknown[] = [];
  const areas = await areasFrom(async (url, init) => {
    sent.push(String(url), init?.method, JSON.parse(String(init?.body)));
    return Response.json(served);
  });

  expect(areas).toEqual(served);
  expect(sent).toEqual([
    `${baseUrl}/api/v1/routing/travel-time-areas`,
    "POST",
    { origin: { longitude: -156.45, latitude: 20.88 }, minutes: [5, 10], travelMode: "driving" },
  ]);
});

it("route rejects with a not-supported error, and sends nothing, when no server is configured", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  const rejection = await routing
    .createRouter(createHonua({ fetch }))
    .route(routeRequest)
    .catch((error: unknown) => error);

  expect(rejection).toBeInstanceOf(HonuaCapabilityNotSupportedError);
  expect(rejection).toMatchObject({ kind: "capability", capability: "route" });
  expect(fetch).not.toHaveBeenCalled();
});

it.each([404, 405, 501])("route rejects with a not-supported error when the server answers %i", async (status) => {
  const detail = "The server has no solvable road network.";
  const rejection = await routeFrom(async () => Response.json({ title: "Routing", status, detail }, { status })).catch(
    (error: unknown) => error,
  );

  expect(rejection).toBeInstanceOf(HonuaCapabilityNotSupportedError);
  expect(rejection).toMatchObject({
    kind: "capability",
    capability: "route",
    message: expect.stringContaining(detail),
    cause: { status },
  });
});

it("route passes other server failures through", async () => {
  const fetch = async () => Response.json({ message: "Stops are outside the network" }, { status: 400 });
  await expect(routeFrom(fetch)).rejects.toBeInstanceOf(HonuaHttpError);
});

it("returns the route the server computed for object stops", async () => {
  const served: routing.RouteResult = {
    solved: true,
    travelMode: "driving",
    geometry: {
      type: "LineString",
      coordinates: [
        [-122.4, 37.7],
        [-122.3, 37.8],
      ],
    },
    totalLengthMeters: 14179.3,
    totalTimeMinutes: 17.015,
    directions: [{ text: "Depart", lengthMeters: 0, timeMinutes: 0, maneuverType: "depart" }],
  };
  const sent: unknown[] = [];
  const result = await routeFrom(async (url, init) => {
    sent.push(String(url), init?.method, JSON.parse(String(init?.body)));
    return Response.json(served);
  });

  expect(result).toEqual(served);
  expect(sent).toEqual([
    `${baseUrl}/api/v1/routing/route`,
    "POST",
    {
      stops: [
        { longitude: -122.4, latitude: 37.7 },
        { longitude: -122.3, latitude: 37.8 },
      ],
      travelMode: "driving",
    },
  ]);
});

it("normalizes tuple stops to longitude and latitude", async () => {
  const tupleSent: unknown[] = [];
  await routeFrom(
    async (_url, init) => {
      tupleSent.push(JSON.parse(String(init?.body)));
      return Response.json({
        solved: false,
        geometry: null,
        totalLengthMeters: 0,
        totalTimeMinutes: 0,
        directions: [],
      });
    },
    {
      stops: [
        [-122.4, 37.7],
        [-122.3, 37.8],
      ],
    },
  );

  expect(tupleSent).toEqual([
    {
      stops: [
        { longitude: -122.4, latitude: 37.7 },
        { longitude: -122.3, latitude: 37.8 },
      ],
    },
  ]);
});
