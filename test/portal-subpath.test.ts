import { expect, test, vi } from "vitest";

import {
  HonuaPortalClient,
  PortalError,
  PortalFeatureService,
  PortalHttpClient,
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

test("portal subpath: openFeatureService().layer() returns a token-authenticated Source", async () => {
  const { fetchFn, requests } = makeFakeFetch([
    { match: "/sharing/rest/generateToken", body: { token: "portal-tok-42", expires: Date.now() + 60_000 } },
    { match: "/sharing/rest/content/items/item-roads", body: makeItem() },
    { match: "/rest/services/roads/FeatureServer?f=json", body: { layers: [{ id: 3000, name: "Roads" }] } },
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
  expect(portal).toBeInstanceOf(PortalHttpClient);

  await portal.generateToken({ username: "u", password: "p" });
  const service = await portal.openFeatureService("item-roads");
  expect(service).toBeInstanceOf(PortalFeatureService);
  expect(service.serviceId).toBe("roads");
  expect(service.serviceUrl).toBe("https://honua.example/rest/services/roads/FeatureServer");
  expect(service.layerId).toBe(3000);

  const source = service.layer<{ OBJECTID: number; NAME: string }>(2);
  expect(source.descriptor.id).toBe("roads/2");
  expect(source.descriptor.protocol).toBe("geoservices-feature-service");

  const result = await source.query({ where: "1=1" });
  expect(result.features).toHaveLength(1);
  expect(result.features[0]?.attributes).toEqual({ OBJECTID: 1, NAME: "Kalanianaole Hwy" });
  expect(requests.find((req) => req.url.includes("/FeatureServer/2/query"))?.url).toContain("token=portal-tok-42");
});

test("portal subpath: resolves default layer ids from layer-scoped item URLs and explicit overrides", async () => {
  const { fetchFn, requests } = makeFakeFetch([
    { match: "/rest/services/roads/FeatureServer/3/query", body: { features: [] } },
    { match: "/rest/services/roads/FeatureServer/0/query", body: { features: [] } },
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

test("portal subpath: does not leak tokens off-origin and rejects non-feature items", async () => {
  const { fetchFn, requests } = makeFakeFetch([
    { match: "/rest/services/external/FeatureServer?f=json", body: { layers: [{ id: 7, name: "External" }] } },
    { match: "/rest/services/external/FeatureServer/7/query", body: { features: [] } },
  ]);
  const portal = new HonuaPortalClient({ portalUrl: "https://honua.example", token: "secret-tok", fetchFn });

  const foreign = makeItem({ url: "https://third-party.example/rest/services/external/FeatureServer" });
  const service = await portal.openFeatureService(foreign);
  expect(service.layerId).toBe(7);
  await service.layer().query();
  expect(requests[0]?.url).not.toContain("secret-tok");
  expect(requests[1]?.url).toContain("/FeatureServer/7/query");
  expect(requests[1]?.url).not.toContain("secret-tok");

  const mapItem = makeItem({
    type: "Map Service",
    url: "https://honua.example/rest/services/basemap/MapServer",
  });
  await expect(portal.openFeatureService(mapItem)).rejects.toBeInstanceOf(PortalError);
  await expect(portal.openFeatureService(makeItem({ url: null }))).rejects.toBeInstanceOf(PortalError);
  expect(() => service.layer(-1)).toThrow(PortalError);
});

test("portal subpath: supports one-off token overrides on openFeatureService", async () => {
  const { fetchFn, requests } = makeFakeFetch([
    { match: "/sharing/rest/content/items/item-roads", body: makeItem() },
    { match: "/rest/services/roads/FeatureServer?f=json", body: { layers: [{ id: 5, name: "Roads" }] } },
    { match: "/rest/services/roads/FeatureServer/5/query", body: { features: [] } },
  ]);
  const portal = new HonuaPortalClient({ portalUrl: "https://honua.example", fetchFn });

  const service = await portal.openFeatureService("item-roads", { token: "override-tok" });
  expect(service.layerId).toBe(5);
  await service.layer().query();
  expect(requests[0]?.url).toContain("token=override-tok");
  expect(requests[2]?.url).toContain("token=override-tok");
});

test("portal subpath: enforces HTTPS, sends apiKey in X-API-Key header, rejects redirects and HTML errors", async () => {
  const insecure = new HonuaPortalClient({ portalUrl: "http://portal.example", apiKey: "k-1" });
  await expect(insecure.search({ q: "roads" })).rejects.toThrow(/HTTPS/);
  await expect(insecure.generateToken({ username: "u", password: "p" })).rejects.toThrow(/HTTPS/);

  const seen: RecordedRequest[] = [];
  const apiKeyFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    seen.push({ url: String(input), init });
    return new Response(JSON.stringify({ total: 0, start: 1, num: 0, nextStart: -1, results: [] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  const devPortal = new HonuaPortalClient({
    portalUrl: "http://localhost:5000",
    apiKey: "secret-api-key",
    allowInsecureHttp: true,
    fetchFn: apiKeyFetch,
  });
  const abortController = new AbortController();
  await devPortal.search({ q: "roads", signal: abortController.signal });
  expect(seen[0]?.url).not.toContain("secret-api-key");
  expect(new Headers(seen[0]?.init?.headers).get("X-API-Key")).toBe("secret-api-key");
  expect(seen[0]?.init?.redirect).toBe("manual");
  expect(seen[0]?.init?.signal).toBe(abortController.signal);
});

test("portal subpath: rejects 302 redirects and non-OK HTML responses while cancelling body", async () => {
  const cancelSpy = vi.fn(async () => undefined);
  const makeTrackedResponse = (status: number, headers: Record<string, string>) => {
    const body = new ReadableStream({ cancel: cancelSpy });
    return new Response(body, { status, headers });
  };
  let mode: "redirect" | "html502" = "redirect";
  const portal = new HonuaPortalClient({
    portalUrl: "https://honua.example",
    token: "tok-1",
    fetchFn: (async () =>
      mode === "redirect"
        ? makeTrackedResponse(302, { location: "https://evil.example/" })
        : makeTrackedResponse(502, { "content-type": "text/html" })) as typeof fetch,
  });

  await expect(portal.getItem("item-1")).rejects.toBeInstanceOf(PortalError);
  mode = "html502";
  await expect(portal.getItem("item-1")).rejects.toThrow(/HTTP 502/);
  expect(cancelSpy).toHaveBeenCalledTimes(2);
});
