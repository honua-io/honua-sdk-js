import { HonuaCapabilityNotSupportedError, HonuaHttpError, createHonua } from "@honua/sdk";
import * as routing from "@honua/sdk/routing";
import { expect, it, vi } from "vitest";

const WAILUKU_TO_PAIA = [
  [-156.45, 20.88],
  [-156.38, 20.92],
] as const;

it("offers no way to get a route or travel area that no server computed", () => {
  expect(Object.keys(routing)).toEqual(["createRouter"]);
});

it("rejects with a not-supported error, and sends nothing, when no server is configured", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  const rejection = await routing
    .createRouter(createHonua({ fetch }))
    .route(WAILUKU_TO_PAIA)
    .catch((error: unknown) => error);

  expect(rejection).toBeInstanceOf(HonuaCapabilityNotSupportedError);
  expect(rejection).toMatchObject({ kind: "capability", capability: "route" });
  expect(fetch).not.toHaveBeenCalled();
});

it.each([404, 405, 501])("rejects with a not-supported error when the server answers %i", async (status) => {
  const fetch = async () => Response.json({ message: "No such endpoint" }, { status });
  const rejection = await routing
    .createRouter(createHonua({ baseUrl: "https://gis.example.org", fetch }))
    .route(WAILUKU_TO_PAIA)
    .catch((error: unknown) => error);

  expect(rejection).toBeInstanceOf(HonuaCapabilityNotSupportedError);
  expect((rejection as Error).cause).toMatchObject({ status, message: expect.stringContaining("No such endpoint") });
});

it("passes other server failures through", async () => {
  const fetch = async () => Response.json({ message: "Waypoint is outside the network" }, { status: 422 });
  await expect(
    routing.createRouter(createHonua({ baseUrl: "https://gis.example.org", fetch })).route(WAILUKU_TO_PAIA),
  ).rejects.toBeInstanceOf(HonuaHttpError);
});

it("returns the server's route for the requested profile", async () => {
  const served = {
    distanceMeters: 9420,
    durationSeconds: 780,
    geometry: { type: "LineString", coordinates: WAILUKU_TO_PAIA },
  };
  const sent: unknown[] = [];
  const fetch: typeof globalThis.fetch = async (_url, init) => {
    sent.push(JSON.parse(String(init?.body)));
    return Response.json(served);
  };
  const router = routing.createRouter(createHonua({ baseUrl: "https://gis.example.org", fetch }));

  expect(await router.route(WAILUKU_TO_PAIA, { profile: "cycling" })).toEqual(served);
  expect(sent).toEqual([{ waypoints: WAILUKU_TO_PAIA, profile: "cycling" }]);
});
