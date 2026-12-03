import { HonuaClient } from "@honua/sdk-js";
import { describe, expect, it, vi } from "vitest";
import { createOgcFixtureClient } from "../../src/certification/ogc-fixture-client.js";
import * as listServices from "../../src/tools/list-services.js";
import { execute, schema } from "../../src/tools/list-sources.js";
import { asClient, createMockClient } from "../test-helpers.js";

function parse(result: { content: Array<{ type: "text"; text: string }> }) {
  return JSON.parse(result.content[0].text);
}

function catalogFixture(documents: Record<string, unknown>) {
  const paths: string[] = [];
  const client = new HonuaClient({
    baseUrl: "https://catalog.example.test/arcgis",
    fetchFn: async (input) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      expect(url.pathname).toMatch(/^\/arcgis\/rest\/services(?:\/|$)/);
      expect(url.searchParams.get("f")).toBe("json");
      const path = url.pathname.slice("/arcgis/rest/services".length);
      paths.push(path);
      return path in documents ? Response.json(documents[path]) : Response.json({}, { status: 404 });
    },
  });
  return { client, paths };
}

describe("honua_list_sources", () => {
  it("emits neutral source references for every GeoServices layer", async () => {
    const mock = createMockClient();
    const parsed = parse(await execute(asClient(mock), schema.parse({})));

    const refs = parsed.sources.map((s: { source: string }) => s.source);
    expect(refs).toContain("geoservices-feature-service:Parks/0");
    expect(refs).toContain("geoservices-feature-service:Parks/1");
    expect(refs).toContain("geoservices-map-service:Basemap/7");
    expect(parsed.families.geoservices.available).toBe(true);
    expect(parsed.sourceCount).toBe(refs.length);
  });

  it("reports each protocol family's availability independently", async () => {
    const parsed = parse(await execute(createOgcFixtureClient(), schema.parse({})));

    expect(parsed.families.geoservices.available).toBe(false);
    expect(parsed.families.geoservices.reason).toMatch(/no GeoServices catalog/);
    expect(parsed.families["ogc-features"].available).toBe(true);
    expect(parsed.sources.map((s: { source: string }) => s.source)).toContain("ogc-features:obs");
  });

  it("discovers folder-only services and tables with qualified and relative catalog names", async () => {
    const { client, paths } = catalogFixture({
      "": { folders: ["Public Works", "Public Works"] },
      "/Public%20Works": {
        folders: ["Transit", "Public Works/Transit"],
        services: [
          { name: "Public Works/Roads", type: "FeatureServer" },
          { name: "Roads", type: "FeatureServer" },
          { name: "Roads", type: "MapServer" },
        ],
      },
      "/Public%20Works/Transit": { services: [{ name: "Stops", type: "FeatureServer" }] },
      "/Public%20Works/Roads/FeatureServer": { layers: [{ id: 7, name: "Roads" }] },
      "/Public%20Works/Roads/MapServer": { layers: [{ id: 2, name: "Road map" }] },
      "/Public%20Works/Transit/Stops/FeatureServer": { tables: [{ id: 9, name: "Stops" }] },
    });

    const parsed = parse(await execute(client, schema.parse({ protocol: "geoservices" })));
    expect(parsed.sources.map((source: { source: string }) => source.source)).toEqual([
      "geoservices-feature-service:Public Works/Roads/7",
      "geoservices-map-service:Public Works/Roads/2",
      "geoservices-feature-service:Public Works/Transit/Stops/9",
    ]);
    expect(paths).toHaveLength(6);
    expect(parsed.families.geoservices.reason).toBeUndefined();
    expect(parse(await listServices.execute(client, listServices.schema.parse({})))).toEqual([
      { serviceId: "Public Works/Roads", type: "FeatureServer" },
      { serviceId: "Public Works/Transit/Stops", type: "FeatureServer" },
    ]);
  });

  it("retains results from readable folders and identifies failed folders", async () => {
    const { client } = catalogFixture({
      "": { folders: ["Restricted", "Public"] },
      "/Restricted": { error: { code: 403, message: "Forbidden" } },
      "/Public": { services: [{ name: "Parks", type: "FeatureServer" }] },
      "/Public/Parks/FeatureServer": { layers: [{ id: 8, name: "Park" }] },
    });
    const parsed = parse(await execute(client, schema.parse({ protocol: "geoservices" })));
    expect(parsed.sourceCount).toBe(1);
    expect(parsed.families.geoservices).toMatchObject({
      available: true,
      reason: expect.stringContaining("Restricted"),
    });
    const legacy = await listServices.execute(client, listServices.schema.parse({}));
    expect(parse(legacy)).toEqual([{ serviceId: "Public/Parks", type: "FeatureServer" }]);
    expect(legacy.content[1].text).toContain("Restricted");
  });

  it("applies the service limit across folders without charging unsupported service types", async () => {
    const { client, paths } = catalogFixture({
      "": { folders: ["Imagery", "Survey", "Unvisited"] },
      "/Imagery": { services: [{ name: "Aerial", type: "ImageServer" }] },
      "/Survey": { services: [{ name: "Markers", type: "MapServer" }] },
      "/Survey/Markers/MapServer": { layers: [{ id: 4 }] },
    });
    const parsed = parse(await execute(client, schema.parse({ protocol: "geoservices", maxServices: 1 })));
    expect(parsed.sourceCount).toBe(1);
    expect(parsed.families.geoservices.reason).toContain("maxServices=1");
    expect(paths).toEqual(["", "/Imagery", "/Survey", "/Survey/Markers/MapServer"]);
  });

  it("distinguishes a missing directory or layer listing from an empty published list", async () => {
    const options = schema.parse({ protocol: "geoservices" });
    const wrongRoot = catalogFixture({ "": { currentVersion: 11.2 } });
    expect(parse(await execute(wrongRoot.client, options)).families.geoservices.available).toBe(false);
    const { client } = catalogFixture({
      "": { services: [{ name: "Places", type: "FeatureServer" }], folders: ["Empty", "Missing"] },
      "/Places/FeatureServer": { serviceDescription: "Missing layers" },
      "/Empty": { services: [] },
      "/Missing": {},
    });
    const parsed = parse(await execute(client, options));
    expect(parsed.families.geoservices.reason).toContain("Missing");
    expect(parsed.families.geoservices.reason).toContain("Places/FeatureServer");
    expect(parsed.families.geoservices.reason).not.toContain("Empty");
  });

  it("restricts discovery to one family when asked", async () => {
    const mock = createMockClient();
    const parsed = parse(await execute(asClient(mock), schema.parse({ protocol: "geoservices" })));

    expect(Object.keys(parsed.families)).toEqual(["geoservices"]);
  });

  it("caps how many services it expands", async () => {
    const mock = createMockClient();
    await execute(asClient(mock), schema.parse({ maxServices: 1 }));

    expect(mock.getFeatureServiceMetadata).toHaveBeenCalledTimes(1);
  });

  it("reports unreadable metadata and only emits known layers", async () => {
    const mock = createMockClient({
      getFeatureServiceMetadata: vi.fn().mockRejectedValue(new Error("403")),
    });
    const parsed = parse(await execute(asClient(mock), schema.parse({ protocol: "geoservices" })));

    expect(parsed.sources.map((s: { source: string }) => s.source)).not.toContain(
      "geoservices-feature-service:Parks/0",
    );
    expect(parsed.families.geoservices.reason).toContain("Parks/FeatureServer");
  });

  it("guides the caller to direct addressing when nothing is discoverable", async () => {
    const mock = createMockClient({
      listServices: vi.fn().mockRejectedValue(new Error("no catalog")),
      pipelineFetch: vi.fn().mockResolvedValue(new Response("{}", { status: 404 })),
    });
    const parsed = parse(await execute(asClient(mock), schema.parse({})));

    expect(parsed.sourceCount).toBe(0);
    expect(parsed.guidance).toMatch(/ogc-features:<collectionId>/);
  });

  it("reports the capabilities each protocol advertises", async () => {
    const parsed = parse(await execute(createOgcFixtureClient(), schema.parse({ protocol: "ogc-features" })));

    const obs = parsed.sources.find((s: { source: string }) => s.source === "ogc-features:obs");
    expect(obs.capabilities).toContain("query");
    expect(obs.capabilities).not.toContain("queryAggregate");
  });
});
