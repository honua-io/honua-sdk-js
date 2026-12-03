import { describe, expect, it, vi } from "vitest";
import { HonuaClient } from "../src/core/client.js";
import { PrintingClient } from "../src/core/printing.js";
import { HonuaSpecClient } from "../src/core/spec.js";
import { StaticMapClient } from "../src/core/static-map.js";
import { HonuaTemporalClient } from "../src/core/temporal.js";
import { TerrainClient } from "../src/core/terrain.js";
import { VectorTileServerClient } from "../src/core/vector-tiles.js";
import { VersionManagementClient } from "../src/core/version-management.js";
import { HonuaSceneClient } from "../src/scenes/client.js";

describe("HonuaClient lazy facade factories", () => {
  it("lazily constructs and caches default protocol clients while sharing client auth and transport", async () => {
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

    const client = new HonuaClient({
      baseUrl: "https://api.honua.test",
      apiKey: "secret-facade-key",
      fetchFn,
    });

    const terrain1 = client.terrain();
    const terrain2 = client.terrain();
    expect(terrain1).toBeInstanceOf(TerrainClient);
    expect(terrain1).toBe(terrain2);
    expect(client.terrain({ basePath: "/custom-terrain" })).not.toBe(terrain1);

    const vt = client.vectorTiles("basemap");
    expect(vt).toBeInstanceOf(VectorTileServerClient);

    const printing1 = client.printing();
    expect(printing1).toBeInstanceOf(PrintingClient);
    expect(client.printing()).toBe(printing1);

    const staticMap1 = client.staticMap();
    expect(staticMap1).toBeInstanceOf(StaticMapClient);
    expect(client.staticMap()).toBe(staticMap1);
    expect(
      staticMap1.buildUrl({
        serviceId: "parcels",
        center: [-157.85, 21.3],
        zoom: 12,
        width: 400,
        height: 300,
      }),
    ).toContain("https://api.honua.test/static/parcels/");

    const temporal1 = client.temporal();
    expect(temporal1).toBeInstanceOf(HonuaTemporalClient);
    expect(client.temporal()).toBe(temporal1);

    const vm = client.versionManagement("utilities");
    expect(vm).toBeInstanceOf(VersionManagementClient);

    const scenes1 = client.scenes();
    expect(scenes1).toBeInstanceOf(HonuaSceneClient);
    expect(client.scenes()).toBe(scenes1);

    const spec1 = client.spec();
    expect(spec1).toBeInstanceOf(HonuaSpecClient);
    expect(client.spec()).toBe(spec1);

    await terrain1.getTileJson("dem");
    await vt.getServiceInfo();
    await scenes1.listScenes();
    await spec1.plan({ grammarVersion: "1.0", processFamilyVersion: "1.0", nodes: [] });

    expect(requestedUrls).toEqual([
      "https://api.honua.test/terrain/dem/tile.json",
      "https://api.honua.test/rest/services/basemap/VectorTileServer?f=json",
      "https://api.honua.test/api/scenes",
      "https://api.honua.test/v1/spec/plan",
    ]);
    expect(requestedApiKeys.every((key) => key === "secret-facade-key")).toBe(true);
  });
});
