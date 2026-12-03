import { expect, test, vi } from "vitest";
import { HonuaClient } from "../src/core/client.js";
import { PrintingClient } from "../src/core/printing.js";
import { HonuaSpecClient } from "../src/core/spec.js";
import { StaticMapClient } from "../src/core/static-map.js";
import { HonuaTemporalClient } from "../src/core/temporal.js";
import { TerrainClient } from "../src/core/terrain.js";
import { VectorTileServerClient } from "../src/core/vector-tiles.js";
import { VersionManagementClient } from "../src/core/version-management.js";
import { HonuaSceneClient } from "../src/scenes/client.js";

function createFacadeMockFetch() {
  const requestedUrls: string[] = [];
  const requestedApiKeys: Array<string | null> = [];
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    requestedUrls.push(String(input));
    requestedApiKeys.push(new Headers(init?.headers).get("x-api-key"));
    return new Response(
      JSON.stringify({
        tilejson: "3.0.0",
        tiles: ["https://api.honua.test/terrain/dem/{z}/{x}/{y}.png"],
        name: "dem",
        scenes: [],
        versions: [],
        capabilities: {},
        planId: "plan-1",
        grammarVersion: "1.0",
        processFamilyVersion: "1.0",
        nodes: [],
        warnings: [],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  });
  return { fetchFn, requestedUrls, requestedApiKeys };
}

test("HonuaClient lazily constructs and caches default protocol clients", () => {
  const { fetchFn } = createFacadeMockFetch();
  const client = new HonuaClient({ baseUrl: "https://api.honua.test", apiKey: "secret-facade-key", fetchFn });

  const terrain1 = client.terrain();
  expect(terrain1).toBeInstanceOf(TerrainClient);
  expect(client.terrain()).toBe(terrain1);
  expect(client.terrain({ basePath: "/custom-terrain" })).not.toBe(terrain1);

  expect(client.vectorTiles("basemap")).toBeInstanceOf(VectorTileServerClient);
  expect(client.versionManagement("utilities")).toBeInstanceOf(VersionManagementClient);

  const printing1 = client.printing();
  expect(printing1).toBeInstanceOf(PrintingClient);
  expect(client.printing()).toBe(printing1);

  const staticMap1 = client.staticMap();
  expect(staticMap1).toBeInstanceOf(StaticMapClient);
  expect(client.staticMap()).toBe(staticMap1);
  expect(
    staticMap1.buildUrl({ serviceId: "parcels", center: [-157.85, 21.3], zoom: 12, width: 400, height: 300 }),
  ).toContain("https://api.honua.test/static/parcels/");

  expect(client.temporal()).toBeInstanceOf(HonuaTemporalClient);
  expect(client.temporal()).toBe(client.temporal());
  expect(client.scenes()).toBeInstanceOf(HonuaSceneClient);
  expect(client.scenes()).toBe(client.scenes());
  expect(client.spec()).toBeInstanceOf(HonuaSpecClient);
  expect(client.spec()).toBe(client.spec());
});

test("HonuaClient facade handles share client auth and transport", async () => {
  const { fetchFn, requestedUrls, requestedApiKeys } = createFacadeMockFetch();
  const client = new HonuaClient({ baseUrl: "https://api.honua.test", apiKey: "secret-facade-key", fetchFn });

  await client.terrain().getTileJson("dem");
  await client.vectorTiles("basemap").getServiceInfo();
  await client.scenes().listScenes();
  await client.spec().plan({ grammarVersion: "1.0", processFamilyVersion: "1.0", nodes: [] });

  expect(requestedUrls).toEqual([
    "https://api.honua.test/terrain/dem/tile.json",
    "https://api.honua.test/rest/services/basemap/VectorTileServer?f=json",
    "https://api.honua.test/api/scenes",
    "https://api.honua.test/v1/spec/plan",
  ]);
  expect(requestedApiKeys.every((key) => key === "secret-facade-key")).toBe(true);
});
