import { describe, expect, it } from "vitest";

import {
  HonuaPortalClient,
  PortalCompat,
  PortalError,
  PortalFeatureService,
  type PortalItem,
  createHonuaPortalClient,
} from "../src/portal/index.js";

interface RecordedRequest {
  readonly url: string;
  readonly init?: RequestInit;
}

function makeItem(overrides: Partial<PortalItem> = {}): PortalItem {
  return {
    id: "item-roads",
    owner: "surveyor",
    created: 1_700_000_000_000,
    modified: 1_700_000_500_000,
    type: "Feature Service",
    typeKeywords: ["Feature Service"],
    title: "Roads",
    snippet: "Road centerlines",
    description: null,
    tags: ["roads"],
    url: "https://honua.example/rest/services/roads/FeatureServer",
    access: "org",
    extent: null,
    spatialReference: "4326",
    culture: "en-us",
    numComments: 0,
    numViews: 5,
    ...overrides,
  };
}

function makeFakeFetch(routes: ReadonlyArray<{ readonly match: string; readonly body: unknown }>) {
  const requests: RecordedRequest[] = [];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    requests.push({ url, init });
    const route = routes.find((candidate) => url.includes(candidate.match));
    if (!route) throw new Error(`Unexpected request: ${url}`);
    return new Response(JSON.stringify(route.body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return { fetchFn, requests };
}

describe("@honua/sdk-js/portal lightweight subpath", () => {
  it("opens a Feature Service item as a PortalFeatureService whose .layer() returns a token-authenticated Source", async () => {
    const { fetchFn, requests } = makeFakeFetch([
      { match: "/sharing/rest/generateToken", body: { token: "portal-tok-42", expires: Date.now() + 60_000 } },
      { match: "/sharing/rest/content/items/item-roads", body: makeItem() },
      {
        match: "/rest/services/roads/FeatureServer/2/query",
        body: {
          objectIdFieldName: "OBJECTID",
          fields: [{ name: "OBJECTID", type: "esriFieldTypeOID" }],
          features: [{ attributes: { OBJECTID: 1, NAME: "Kalanianaole Hwy" } }],
        },
      },
    ]);

    const portal = createHonuaPortalClient({ portalUrl: "https://honua.example", fetchFn });
    expect(portal).toBeInstanceOf(HonuaPortalClient);
    expect(portal).toBeInstanceOf(PortalCompat);

    await portal.generateToken({ username: "u", password: "p" });
    const service = await portal.openFeatureService("item-roads");
    expect(service).toBeInstanceOf(PortalFeatureService);
    expect(service.serviceId).toBe("roads");
    expect(service.serviceUrl).toBe("https://honua.example/rest/services/roads/FeatureServer");
    expect(service.layerId).toBeUndefined();

    const source = service.layer<{ OBJECTID: number; NAME: string }>(2);
    expect(source.descriptor.id).toBe("roads/2");
    expect(source.descriptor.protocol).toBe("geoservices-feature-service");

    const result = await source.query({ where: "1=1" });
    expect(result.features).toHaveLength(1);
    expect(result.features[0]?.attributes).toEqual({ OBJECTID: 1, NAME: "Kalanianaole Hwy" });

    const queryRequest = requests.find((req) => req.url.includes("/FeatureServer/2/query"));
    expect(queryRequest?.url).toContain("token=portal-tok-42");
  });

  it("resolves default layer ids from layer-scoped item URLs and supports explicit overrides", async () => {
    const { fetchFn, requests } = makeFakeFetch([
      {
        match: "/rest/services/roads/FeatureServer/3/query",
        body: { features: [] },
      },
      {
        match: "/rest/services/roads/FeatureServer/0/query",
        body: { features: [] },
      },
    ]);
    const portal = new HonuaPortalClient({ portalUrl: "https://honua.example", token: "tok-a", fetchFn });

    const layerItem = makeItem({ url: "https://honua.example/rest/services/roads/FeatureServer/3" });
    const scoped = await portal.openFeatureService(layerItem);
    expect(scoped.layerId).toBe(3);
    expect(scoped.serviceUrl).toBe("https://honua.example/rest/services/roads/FeatureServer");

    await scoped.layer().query();
    expect(requests[0]?.url).toContain("/FeatureServer/3/query");

    await scoped.layer(0, { sourceId: "custom-roads" }).query();
    expect(requests[1]?.url).toContain("/FeatureServer/0/query");
  });

  it("does not leak portal tokens to untrusted cross-origin service URLs and rejects non-feature items", async () => {
    const { fetchFn, requests } = makeFakeFetch([
      { match: "/rest/services/external/FeatureServer/0/query", body: { features: [] } },
    ]);
    const portal = new HonuaPortalClient({ portalUrl: "https://honua.example", token: "secret-tok", fetchFn });

    const foreign = makeItem({ url: "https://third-party.example/rest/services/external/FeatureServer" });
    const service = await portal.openFeatureService(foreign);
    await service.layer().query();
    expect(requests[0]?.url).not.toContain("secret-tok");

    const mapItem = makeItem({
      type: "Map Service",
      url: "https://honua.example/rest/services/basemap/MapServer",
    });
    await expect(portal.openFeatureService(mapItem)).rejects.toBeInstanceOf(PortalError);
    await expect(portal.openFeatureService(makeItem({ url: null }))).rejects.toBeInstanceOf(PortalError);
    expect(() => service.layer(-1)).toThrow(PortalError);
  });

  it("supports one-off token overrides on openFeatureService", async () => {
    const { fetchFn, requests } = makeFakeFetch([
      { match: "/sharing/rest/content/items/item-roads", body: makeItem() },
      { match: "/rest/services/roads/FeatureServer/0/query", body: { features: [] } },
    ]);
    const portal = new HonuaPortalClient({ portalUrl: "https://honua.example", fetchFn });

    const service = await portal.openFeatureService("item-roads", { token: "override-tok" });
    await service.layer().query();
    expect(requests[0]?.url).toContain("token=override-tok");
    expect(requests[1]?.url).toContain("token=override-tok");
  });
});
