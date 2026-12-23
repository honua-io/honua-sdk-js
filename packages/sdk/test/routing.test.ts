import { HonuaCapabilityNotSupportedError, HonuaHttpError, createHonua } from "@honua/sdk";
import * as routing from "@honua/sdk/routing";
import { expect, it, vi } from "vitest";

const baseUrl = "https://gis.example.org";
const request = { origin: [-156.45, 20.88], minutes: [5, 10], travelMode: "driving" } as const;

const areasFrom = (fetch: typeof globalThis.fetch) =>
  routing.createRouter(createHonua({ baseUrl, retries: 0, fetch })).travelAreas(request);

it("offers no way to get a route or travel area that no server computed", () => {
  expect(Object.keys(routing)).toEqual(["createRouter"]);
  expect(Object.keys(routing.createRouter(createHonua({ baseUrl })))).toEqual(["travelAreas"]);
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
