import { describe, expect, it } from "vitest";

import { HonuaAbortError, HonuaClient, HonuaHttpError, HonuaNetworkError, HonuaTimeoutError } from "../src/index.js";

describe("HonuaClient", () => {
  it("preserves cache mode and exposes every physical pipelineFetch attempt", async () => {
    const cacheModes: Array<RequestCache | undefined> = [];
    const attempts: number[] = [];
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      retry: { maxRetries: 1, baseDelayMs: 1, maxDelayMs: 1, retryStatuses: [503] },
      fetchFn: async (_input, init) => {
        cacheModes.push(init?.cache);
        return cacheModes.length === 1 ? new Response("retry", { status: 503 }) : new Response("ok", { status: 206 });
      },
    });

    await expect(
      client.pipelineFetch("GET", "/asset", { cache: "no-store" }, undefined, {
        okStatuses: [206],
        beforeAttempt: (_request, attempt) => {
          attempts.push(attempt);
        },
      }),
    ).resolves.toMatchObject({ status: 206 });
    expect(cacheModes).toEqual(["no-store", "no-store"]);
    expect(attempts).toEqual([0, 1]);
  });

  it("refreshes provider credentials before expiry and applies rotated auth headers", async () => {
    const requestedHeaders: HeadersInit[] = [];
    let issue = 0;

    const client = new HonuaClient({
      baseUrl: "https://example.test",
      authRefreshSkewMs: 1_000,
      auth: ({ reason }) => {
        issue += 1;
        return {
          apiKey: `key-${issue}`,
          bearerToken: `token-${issue}`,
          expiresAt: Date.now() + (reason === "initial" ? 10 : 60_000),
        };
      },
      fetchFn: async (_input, init) => {
        requestedHeaders.push(init?.headers ?? {});
        return new Response(JSON.stringify({ services: [] }), { status: 200 });
      },
    });

    await client.listServices();
    await client.listServices({ refresh: true });

    expect(requestedHeaders[0]).toMatchObject({
      "X-API-Key": "key-1",
      Authorization: "Bearer token-1",
    });
    expect(requestedHeaders[1]).toMatchObject({
      "X-API-Key": "key-2",
      Authorization: "Bearer token-2",
    });
    expect(issue).toBe(2);
  });

  it("caches provider credentials and revokes the cached credential set explicitly", async () => {
    const requestedHeaders: HeadersInit[] = [];
    const revoked: Array<{ token: string | undefined; reason: string }> = [];
    const reasons: string[] = [];
    let issue = 0;

    const client = new HonuaClient({
      baseUrl: "https://example.test",
      auth: {
        getCredentials: ({ reason }) => {
          reasons.push(reason);
          issue += 1;
          return {
            bearerToken: `token-${issue}`,
            expiresAt: Date.now() + 120_000,
          };
        },
        revokeCredentials: (credentials, context) => {
          revoked.push({ token: credentials.bearerToken, reason: context.reason });
        },
      },
      fetchFn: async (_input, init) => {
        requestedHeaders.push(init?.headers ?? {});
        return new Response(JSON.stringify({ services: [] }), { status: 200 });
      },
    });

    await client.listServices();
    await client.listServices({ refresh: true });
    expect(issue).toBe(1);
    expect(requestedHeaders[1]).toMatchObject({ Authorization: "Bearer token-1" });

    await client.refreshAuthCredentials();
    await client.listServices({ refresh: true });
    expect(requestedHeaders[2]).toMatchObject({ Authorization: "Bearer token-2" });

    await client.revokeAuthCredentials();
    await client.listServices({ refresh: true });

    expect(revoked).toEqual([{ token: "token-2", reason: "manual" }]);
    expect(requestedHeaders[3]).toMatchObject({ Authorization: "Bearer token-3" });
    expect(reasons).toEqual(["initial", "manual", "initial"]);
  });

  it("refreshes provider auth once after a replay-safe unauthorized response", async () => {
    const requestedHeaders: HeadersInit[] = [];
    const reasons: string[] = [];
    let issue = 0;
    let attempts = 0;
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      auth: ({ reason }) => {
        reasons.push(reason);
        issue += 1;
        return { bearerToken: `token-${issue}`, expiresAt: Date.now() + 60_000 };
      },
      fetchFn: async (_input, init) => {
        attempts += 1;
        requestedHeaders.push(init?.headers ?? {});
        if (attempts === 1) {
          return new Response(JSON.stringify({ error: { message: "expired" } }), { status: 401 });
        }
        return new Response(JSON.stringify({ services: [] }), { status: 200 });
      },
    });

    await expect(client.listServices()).resolves.toMatchObject({ services: [] });

    expect(attempts).toBe(2);
    expect(reasons).toEqual(["initial", "unauthorized"]);
    expect(requestedHeaders[0]).toMatchObject({ Authorization: "Bearer token-1" });
    expect(requestedHeaders[1]).toMatchObject({ Authorization: "Bearer token-2" });
  });

  it("aborts during retry backoff sleep", async () => {
    const controller = new AbortController();
    let attempts = 0;
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      retry: {
        maxRetries: 1,
        baseDelayMs: 60_000,
        maxDelayMs: 60_000,
        retryStatuses: [503],
      },
      fetchFn: async () => {
        attempts += 1;
        return new Response(JSON.stringify({ error: { message: "unavailable" } }), { status: 503 });
      },
    });

    const request = client.listServices({ signal: controller.signal });
    await Promise.resolve();
    controller.abort();

    await expect(request).rejects.toBeInstanceOf(HonuaAbortError);
    expect(attempts).toBe(1);
  });

  it("queries features using GET params", async () => {
    let requestedUrl: string | undefined;
    let requestedInit: RequestInit | undefined;

    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async (input, init) => {
        requestedUrl = String(input);
        requestedInit = init;
        return new Response(JSON.stringify({ features: [] }), { status: 200 });
      },
    });

    const response = await client.queryFeatures({
      serviceId: "default",
      layerId: 1000,
      where: "OBJECTID > 1",
      outFields: ["OBJECTID", "NAME"],
      returnGeometry: false,
      outSr: 4326,
      method: "GET",
    });

    expect(response).toEqual({ features: [] });
    expect(requestedUrl).toContain("/rest/services/default/FeatureServer/1000/query?");
    expect(requestedUrl).toContain("where=OBJECTID+%3E+1");
    expect(requestedUrl).toContain("outFields=OBJECTID%2CNAME");
    expect(requestedUrl).toContain("returnGeometry=false");
    expect(requestedUrl).toContain("outSR=4326");
    expect(requestedInit?.method).toBe("GET");
  });

  it("throws HonuaHttpError when a 200 response carries a GeoServices error envelope", async () => {
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async () =>
        new Response(
          JSON.stringify({ error: { code: 400, message: "Unable to perform query. Invalid field: BOGUS" } }),
          { status: 200 },
        ),
    });

    const request = client.queryFeatures({
      serviceId: "default",
      layerId: 1000,
      where: "BOGUS > 1",
      method: "GET",
    });

    await expect(request).rejects.toBeInstanceOf(HonuaHttpError);
    await expect(request).rejects.toMatchObject({ statusCode: 400 });
  });

  it("surfaces a 200 applyEdits error envelope as a thrown HonuaHttpError", async () => {
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async () =>
        new Response(JSON.stringify({ error: { code: 500, message: "Edit operation failed" } }), { status: 200 }),
    });

    await expect(
      client.applyEdits({
        serviceId: "default",
        layerId: 0,
        adds: [{ attributes: { NAME: "x" } }],
      }),
    ).rejects.toBeInstanceOf(HonuaHttpError);
  });

  it("does not treat a normal success body as an error envelope", async () => {
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async () => new Response(JSON.stringify({ features: [], error: null }), { status: 200 }),
    });

    await expect(
      client.queryFeatures({ serviceId: "default", layerId: 1000, where: "1=1", method: "GET" }),
    ).resolves.toEqual({ features: [], error: null });
  });

  it("throws on a 200 GeoServices error envelope when preferBinary receives JSON instead of PBF", async () => {
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      preferBinary: true,
      fetchFn: async () =>
        new Response(JSON.stringify({ error: { code: 498, message: "Invalid Token" } }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    });

    const request = client.queryFeatures({ serviceId: "default", layerId: 1000, where: "1=1", method: "GET" });
    await expect(request).rejects.toBeInstanceOf(HonuaHttpError);
    await expect(request).rejects.toMatchObject({ statusCode: 498 });
  });

  it("throws on a 200 GeoServices error envelope for cached metadata requests", async () => {
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async () =>
        new Response(JSON.stringify({ error: { code: 499, message: "Token Required" } }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    });

    await expect(client.listServices()).rejects.toBeInstanceOf(HonuaHttpError);
  });

  it("does not cache a 200 metadata error envelope as valid metadata", async () => {
    let calls = 0;
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async () => {
        calls += 1;
        if (calls === 1) {
          return new Response(JSON.stringify({ error: { code: 499, message: "Token Required" } }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ services: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    });

    await expect(client.listServices()).rejects.toBeInstanceOf(HonuaHttpError);
    await expect(client.listServices()).resolves.toBeDefined();
    expect(calls).toBe(2);
  });

  it("keeps request outSr canonical when extraParams also provide outSr", async () => {
    let requestedUrl: string | undefined;

    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async (input) => {
        requestedUrl = String(input);
        return new Response(JSON.stringify({ features: [] }), { status: 200 });
      },
    });

    await client.queryFeatures({
      serviceId: "default",
      layerId: 1000,
      outSr: 4326,
      extraParams: {
        outSr: 3857,
        outSR: 102100,
        returnZ: true,
      },
      method: "GET",
    });

    const parsed = new URL(requestedUrl ?? "https://example.test");
    expect(parsed.searchParams.get("outSR")).toBe("4326");
    expect(parsed.searchParams.get("outSr")).toBeNull();
    expect(parsed.searchParams.getAll("outSR")).toEqual(["4326"]);
    expect(parsed.searchParams.get("returnZ")).toBe("true");
  });

  it("keeps empty outFields array as blank outFields value", async () => {
    let requestedUrl: string | undefined;
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async (input) => {
        requestedUrl = String(input);
        return new Response(JSON.stringify({ features: [] }), { status: 200 });
      },
    });

    await client.queryFeatures({
      serviceId: "default",
      layerId: 0,
      outFields: [],
      method: "GET",
    });

    const parsed = new URL(requestedUrl ?? "https://example.test");
    expect(parsed.searchParams.get("outFields")).toBe("");
  });

  it("queries map layers using MapServer layer query endpoint", async () => {
    let requestedUrl: string | undefined;
    let requestedInit: RequestInit | undefined;

    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async (input, init) => {
        requestedUrl = String(input);
        requestedInit = init;
        return new Response(JSON.stringify({ features: [] }), { status: 200 });
      },
    });

    const response = await client.queryMapLayer({
      serviceId: "default",
      layerId: 3,
      where: "status = 'open'",
      outFields: ["OBJECTID", "NAME"],
      returnGeometry: false,
      method: "GET",
    });

    expect(response).toEqual({ features: [] });
    expect(requestedUrl).toContain("/rest/services/default/MapServer/3/query?");
    expect(requestedUrl).toContain("where=status+%3D+%27open%27");
    expect(requestedUrl).toContain("outFields=OBJECTID%2CNAME");
    expect(requestedUrl).toContain("returnGeometry=false");
    expect(requestedInit?.method).toBe("GET");
  });

  it("queries map layers using MapServer layer query POST payload", async () => {
    let requestedInit: RequestInit | undefined;
    let requestedBody = "";

    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async (_input, init) => {
        requestedInit = init;
        requestedBody = String(init?.body ?? "");
        return new Response(JSON.stringify({ features: [] }), { status: 200 });
      },
    });

    const response = await client.queryMapLayer({
      serviceId: "default",
      layerId: 3,
      where: "status = 'open'",
      outFields: ["OBJECTID", "NAME"],
      returnGeometry: false,
      method: "POST",
      extraParams: {
        orderByFields: "NAME ASC",
      },
    });

    expect(response).toEqual({ features: [] });
    expect(requestedInit?.method).toBe("POST");
    expect(requestedBody).toContain("f=json");
    expect(requestedBody).toContain("where=status+%3D+%27open%27");
    expect(requestedBody).toContain("outFields=OBJECTID%2CNAME");
    expect(requestedBody).toContain("returnGeometry=false");
    expect(requestedBody).toContain("orderByFields=NAME+ASC");
  });

  it("retrieves map service metadata", async () => {
    let requestedUrl: string | undefined;
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async (input) => {
        requestedUrl = String(input);
        return new Response(JSON.stringify({ mapName: "default" }), { status: 200 });
      },
    });

    const response = await client.getMapServiceMetadata("default");
    expect(response).toMatchObject({
      mapName: "default",
      cache: {
        scope: "metadata",
        status: "miss",
      },
    });
    expect(requestedUrl).toContain("/rest/services/default/MapServer?f=json");
  });

  it("applies edits using form payload", async () => {
    let requestedBody = "";

    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async (_input, init) => {
        requestedBody = String(init?.body ?? "");
        return new Response(JSON.stringify({ addResults: [{ success: true }] }), { status: 200 });
      },
    });

    const response = await client.applyEdits({
      serviceId: "default",
      layerId: 1000,
      adds: [{ attributes: { NAME: "A" } }],
    });

    expect(response).toEqual({ addResults: [{ success: true }] });
    expect(requestedBody).toContain("rollbackOnFailure=true");
    expect(requestedBody).toContain("adds=");
    expect(requestedBody).toContain("%22NAME%22");
  });

  it("serializes applyEdits deletes arrays as comma-separated IDs", async () => {
    let requestedBody = "";

    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async (_input, init) => {
        requestedBody = String(init?.body ?? "");
        return new Response(JSON.stringify({ deleteResults: [{ success: true }] }), { status: 200 });
      },
    });

    await client.applyEdits({
      serviceId: "default",
      layerId: 1000,
      deletes: [10, 11, 12],
    });

    const params = new URLSearchParams(requestedBody);
    expect(params.get("deletes")).toBe("10,11,12");
  });

  it("queries related records endpoint with expected params", async () => {
    let requestedUrl: string | undefined;
    let requestedInit: RequestInit | undefined;

    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async (input, init) => {
        requestedUrl = String(input);
        requestedInit = init;
        return new Response(JSON.stringify({ relatedRecordGroups: [] }), { status: 200 });
      },
    });

    const response = await client.queryRelatedRecords({
      serviceId: "default",
      layerId: 2,
      relationshipId: 3,
      objectIds: [1, 2],
      where: "status = 'open'",
      outFields: ["OBJECTID", "NAME"],
      returnGeometry: false,
    });

    expect(response).toEqual({ relatedRecordGroups: [] });
    expect(requestedUrl).toContain("/rest/services/default/FeatureServer/2/queryRelatedRecords?");
    expect(requestedUrl).toContain("relationshipId=3");
    expect(requestedUrl).toContain("objectIds=1%2C2");
    expect(requestedUrl).toContain("where=status+%3D+%27open%27");
    expect(requestedUrl).toContain("outFields=OBJECTID%2CNAME");
    expect(requestedUrl).toContain("returnGeometry=false");
    expect(requestedInit?.method).toBe("GET");
  });

  it("queries map related records endpoint with expected params", async () => {
    let requestedUrl: string | undefined;
    let requestedInit: RequestInit | undefined;

    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async (input, init) => {
        requestedUrl = String(input);
        requestedInit = init;
        return new Response(JSON.stringify({ relatedRecordGroups: [] }), { status: 200 });
      },
    });

    const response = await client.queryMapRelatedRecords({
      serviceId: "default",
      layerId: 2,
      relationshipId: 3,
      objectIds: [1, 2],
      where: "status = 'open'",
      outFields: ["OBJECTID", "NAME"],
      returnGeometry: false,
    });

    expect(response).toEqual({ relatedRecordGroups: [] });
    expect(requestedUrl).toContain("/rest/services/default/MapServer/2/queryRelatedRecords?");
    expect(requestedUrl).toContain("relationshipId=3");
    expect(requestedUrl).toContain("objectIds=1%2C2");
    expect(requestedUrl).toContain("where=status+%3D+%27open%27");
    expect(requestedUrl).toContain("outFields=OBJECTID%2CNAME");
    expect(requestedUrl).toContain("returnGeometry=false");
    expect(requestedInit?.method).toBe("GET");
  });

  it("queries map related records endpoint using POST payload", async () => {
    let requestedInit: RequestInit | undefined;
    let requestedBody = "";

    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async (_input, init) => {
        requestedInit = init;
        requestedBody = String(init?.body ?? "");
        return new Response(JSON.stringify({ relatedRecordGroups: [] }), { status: 200 });
      },
    });

    const response = await client.queryMapRelatedRecords({
      serviceId: "default",
      layerId: 5,
      relationshipId: 4,
      objectIds: [2, 3],
      where: "status = 'open'",
      outFields: ["OBJECTID", "NAME"],
      returnGeometry: false,
      method: "POST",
      extraParams: {
        orderByFields: "NAME ASC",
      },
    });

    expect(response).toEqual({ relatedRecordGroups: [] });
    expect(requestedInit?.method).toBe("POST");
    expect(requestedBody).toContain("f=json");
    expect(requestedBody).toContain("relationshipId=4");
    expect(requestedBody).toContain("objectIds=2%2C3");
    expect(requestedBody).toContain("where=status+%3D+%27open%27");
    expect(requestedBody).toContain("outFields=OBJECTID%2CNAME");
    expect(requestedBody).toContain("returnGeometry=false");
    expect(requestedBody).toContain("orderByFields=NAME+ASC");
  });

  it("exports map image metadata from MapServer using GET params", async () => {
    let requestedUrl: string | undefined;
    let requestedInit: RequestInit | undefined;

    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async (input, init) => {
        requestedUrl = String(input);
        requestedInit = init;
        return new Response(JSON.stringify({ href: "/tmp/map.png", width: 256, height: 256 }), {
          status: 200,
        });
      },
    });

    const response = await client.exportMap({
      serviceId: "default",
      bbox: [-180, -90, 180, 90],
      size: [256, 256],
      format: "png32",
      transparent: true,
      imageSr: 3857,
      bboxSr: 4326,
      backgroundColor: "255,255,255",
    });

    expect(response).toEqual({ href: "/tmp/map.png", width: 256, height: 256 });
    expect(requestedUrl).toContain("/rest/services/default/MapServer/export?");
    expect(requestedUrl).toContain("f=json");
    expect(requestedUrl).toContain("bbox=-180%2C-90%2C180%2C90");
    expect(requestedUrl).toContain("size=256%2C256");
    expect(requestedUrl).toContain("format=png32");
    expect(requestedUrl).toContain("transparent=true");
    expect(requestedUrl).toContain("bboxSR=4326");
    expect(requestedUrl).toContain("imageSR=3857");
    expect(requestedUrl).toContain("backgroundColor=255%2C255%2C255");
    expect(requestedInit?.method).toBe("GET");
  });

  it("exports map image metadata from MapServer using POST payload", async () => {
    let requestedBody = "";
    let requestedInit: RequestInit | undefined;

    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async (_input, init) => {
        requestedInit = init;
        requestedBody = String(init?.body ?? "");
        return new Response(JSON.stringify({ href: "/tmp/map.png" }), {
          status: 200,
        });
      },
    });

    const response = await client.exportMap({
      serviceId: "default",
      bbox: "-180,-90,180,90",
      size: "512,512",
      method: "POST",
      responseFormat: "pjson",
      extraParams: {
        time: "2023-01-01,2023-01-31",
      },
    });

    expect(response).toEqual({ href: "/tmp/map.png" });
    expect(requestedInit?.method).toBe("POST");
    expect(requestedBody).toContain("f=pjson");
    expect(requestedBody).toContain("bbox=-180%2C-90%2C180%2C90");
    expect(requestedBody).toContain("size=512%2C512");
    expect(requestedBody).toContain("time=2023-01-01%2C2023-01-31");
  });

  it("gets map legend from MapServer/legend", async () => {
    let requestedUrl: string | undefined;
    let requestedInit: RequestInit | undefined;

    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async (input, init) => {
        requestedUrl = String(input);
        requestedInit = init;
        return new Response(JSON.stringify({ layers: [] }), { status: 200 });
      },
    });

    const response = await client.getMapLegend({
      serviceId: "default",
      size: [20, 20],
      dynamicLayers: '[{"id":0}]',
      extraParams: { locale: "en-US" },
    });

    expect(response).toEqual({ layers: [] });
    expect(requestedInit?.method).toBe("GET");
    expect(requestedUrl).toContain("/rest/services/default/MapServer/legend?");
    expect(requestedUrl).toContain("f=json");
    expect(requestedUrl).toContain("size=20%2C20");
    expect(requestedUrl).toContain("dynamicLayers=%5B%7B%22id%22%3A0%7D%5D");
    expect(requestedUrl).toContain("locale=en-US");
  });

  it("identifies map features through MapServer/identify", async () => {
    let requestedBody = "";
    let requestedInit: RequestInit | undefined;

    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async (_input, init) => {
        requestedInit = init;
        requestedBody = String(init?.body ?? "");
        return new Response(JSON.stringify({ results: [{ layerId: 1 }] }), { status: 200 });
      },
    });

    const response = await client.identifyMap({
      serviceId: "default",
      geometry: { x: -157.8, y: 21.3 },
      mapExtent: [-180, -90, 180, 90],
      imageDisplay: [1024, 768, 96],
      tolerance: 6,
      sr: 4326,
      layers: "visible:0,1",
      dynamicLayers: '[{"id":1}]',
      method: "POST",
      extraParams: { time: "2024-01-01,2024-12-31" },
    });

    expect(response).toEqual({ results: [{ layerId: 1 }] });
    expect(requestedInit?.method).toBe("POST");
    expect(requestedBody).toContain("f=json");
    expect(requestedBody).toContain("geometry=%7B%22x%22%3A-157.8%2C%22y%22%3A21.3%7D");
    expect(requestedBody).toContain("geometryType=esriGeometryPoint");
    expect(requestedBody).toContain("mapExtent=-180%2C-90%2C180%2C90");
    expect(requestedBody).toContain("imageDisplay=1024%2C768%2C96");
    expect(requestedBody).toContain("sr=4326");
    expect(requestedBody).toContain("layers=visible%3A0%2C1");
    expect(requestedBody).toContain("dynamicLayers=%5B%7B%22id%22%3A1%7D%5D");
    expect(requestedBody).toContain("time=2024-01-01%2C2024-12-31");
  });

  it("finds map features through MapServer/find", async () => {
    let requestedUrl: string | undefined;
    let requestedInit: RequestInit | undefined;

    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async (input, init) => {
        requestedUrl = String(input);
        requestedInit = init;
        return new Response(JSON.stringify({ results: [{ layerId: 0, value: "Parcels" }] }), {
          status: 200,
        });
      },
    });

    const response = await client.findMap({
      serviceId: "default",
      searchText: "Parcels",
      contains: false,
      searchFields: ["NAME", "ALIAS"],
      layers: "all:0,1",
      sr: 3857,
      returnGeometry: true,
      dynamicLayers: '[{"id":1}]',
      extraParams: { time: "2024-01-01,2024-12-31" },
    });

    expect(response).toEqual({ results: [{ layerId: 0, value: "Parcels" }] });
    expect(requestedInit?.method).toBe("GET");
    expect(requestedUrl).toContain("/rest/services/default/MapServer/find?");
    expect(requestedUrl).toContain("f=json");
    expect(requestedUrl).toContain("searchText=Parcels");
    expect(requestedUrl).toContain("contains=false");
    expect(requestedUrl).toContain("searchFields=NAME%2CALIAS");
    expect(requestedUrl).toContain("layers=all%3A0%2C1");
    expect(requestedUrl).toContain("sr=3857");
    expect(requestedUrl).toContain("returnGeometry=true");
    expect(requestedUrl).toContain("dynamicLayers=%5B%7B%22id%22%3A1%7D%5D");
    expect(requestedUrl).toContain("time=2024-01-01%2C2024-12-31");
  });

  it("supports raw request helper for custom endpoints", async () => {
    let requestedUrl: string | undefined;
    let requestedInit: RequestInit | undefined;

    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async (input, init) => {
        requestedUrl = String(input);
        requestedInit = init;
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });

    const response = await client.request({
      path: "/rest/services/default/FeatureServer/0/queryAttachments",
      method: "POST",
      responseFormat: "pjson",
      query: { objectIds: "1,2" },
      headers: { "X-Debug": "1" },
      body: "where=1%3D1",
    });

    expect(response).toEqual({ ok: true });
    expect(requestedUrl).toContain("/rest/services/default/FeatureServer/0/queryAttachments?");
    expect(requestedUrl).toContain("f=pjson");
    expect(requestedUrl).toContain("objectIds=1%2C2");
    expect(requestedInit?.method).toBe("POST");
    expect(requestedInit?.headers).toMatchObject({ "X-Debug": "1" });
    expect(requestedInit?.body).toBe("where=1%3D1");
  });

  it("scans migration sources through the admin import scanner", async () => {
    let requestedUrl: string | undefined;
    let requestedInit: RequestInit | undefined;

    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async (input, init) => {
        requestedUrl = String(input);
        requestedInit = init;
        return new Response(
          JSON.stringify({
            artifactKind: "honua.migration.source-inventory",
            artifactVersion: "1.0",
            sourceKind: "arcgis-geoservices-rest",
            source: { displayName: "Parcels", baseUrl: "https://source.example/FeatureServer" },
            authPosture: {
              mode: "anonymous",
              credentialsSupplied: false,
              accessConfirmed: true,
              notes: [],
            },
            scanCompleteness: { status: "failed", warnings: ["source reported an error"], missingArtifacts: [] },
            summary: {
              containerCount: 1,
              resourceCount: 1,
              styleCount: 0,
              externalDependencyCount: 0,
              compatibleCount: 0,
              partiallyCompatibleCount: 0,
              incompatibleCount: 1,
            },
            overallCompatibility: {
              level: "incompatible",
              reason: "Discovery failed",
              warnings: [],
              manualSteps: ["Review source access"],
            },
            containers: [],
            resources: [],
            styles: [],
            externalDependencies: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    });

    const response = await client.scanMigrationSource({
      sourceKind: "geoservices",
      sourceUrl: "https://source.example/FeatureServer",
      timeoutSeconds: 10,
      exportJson: true,
    });

    expect(response.scanCompleteness.status).toBe("failed");
    expect(requestedUrl).toBe("https://example.test/api/v1/admin/import/scan?export=json");
    expect(requestedInit?.method).toBe("POST");
    expect(requestedInit?.headers).toMatchObject({
      Accept: "application/json",
      "Content-Type": "application/json",
    });
    expect(JSON.parse(String(requestedInit?.body))).toEqual({
      sourceKind: "geoservices",
      sourceUrl: "https://source.example/FeatureServer",
      timeoutSeconds: 10,
    });
  });

  it("merges request helper query params with existing path params", async () => {
    let requestedUrl: string | undefined;
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async (input) => {
        requestedUrl = String(input);
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });

    await client.request({
      path: "/rest/services/default/FeatureServer/0/query?existing=1&f=pjson#section",
      query: {
        existing: "2",
        where: "1=1",
      },
      responseFormat: "json",
    });

    const url = new URL(requestedUrl ?? "https://example.test");
    expect(url.searchParams.get("existing")).toBe("2");
    expect(url.searchParams.get("f")).toBe("json");
    expect(url.searchParams.get("where")).toBe("1=1");
    expect(url.hash).toBe("#section");
  });

  it("throws HonuaHttpError for non-2xx responses", async () => {
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async () => new Response(JSON.stringify({ error: { message: "Layer not found" } }), { status: 404 }),
    });

    await expect(client.getLayerMetadata("default", 999)).rejects.toMatchObject({
      name: "HonuaHttpError",
      statusCode: 404,
      message: "HTTP 404: Layer not found",
    });
  });

  it("queries features using POST form payload", async () => {
    let requestedUrl: string | undefined;
    let requestedInit: RequestInit | undefined;

    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async (input, init) => {
        requestedUrl = String(input);
        requestedInit = init;
        return new Response(JSON.stringify({ features: [] }), { status: 200 });
      },
    });

    const response = await client.queryFeatures({
      serviceId: "default",
      layerId: 4,
      where: "status = 'open'",
      outFields: ["OBJECTID"],
      returnGeometry: false,
      method: "POST",
      extraParams: { resultRecordCount: 50 },
    });

    expect(response).toEqual({ features: [] });
    expect(requestedUrl).toBe("https://example.test/rest/services/default/FeatureServer/4/query");
    expect(requestedInit?.method).toBe("POST");
    expect(String(requestedInit?.body ?? "")).toContain("where=status+%3D+%27open%27");
    expect(String(requestedInit?.body ?? "")).toContain("outFields=OBJECTID");
    expect(String(requestedInit?.body ?? "")).toContain("returnGeometry=false");
    expect(String(requestedInit?.body ?? "")).toContain("resultRecordCount=50");
  });

  it("applies apiKey and bearerToken constructor headers", async () => {
    let requestedHeaders: HeadersInit | undefined;
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      apiKey: "api-key-1",
      bearerToken: "token-1",
      fetchFn: async (_input, init) => {
        requestedHeaders = init?.headers;
        return new Response(JSON.stringify({ services: [] }), { status: 200 });
      },
    });

    await client.listServices();
    expect(requestedHeaders).toMatchObject({
      "X-API-Key": "api-key-1",
      Authorization: "Bearer token-1",
      Accept: "application/json",
    });
  });

  it("calls expected listServices and getLayerMetadata URLs", async () => {
    const requestedUrls: string[] = [];
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async (input) => {
        requestedUrls.push(String(input));
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });

    await client.listServices("pjson");
    await client.getLayerMetadata("default", 12);

    expect(requestedUrls[0]).toBe("https://example.test/rest/services?f=pjson");
    expect(requestedUrls[1]).toBe("https://example.test/rest/services/default/FeatureServer/12?f=json");
  });

  it("encodes special characters per segment while preserving folder slashes in serviceId paths", async () => {
    let requestedUrl: string | undefined;
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async (input) => {
        requestedUrl = String(input);
        return new Response(JSON.stringify({ features: [] }), { status: 200 });
      },
    });

    await client.queryFeatures({
      serviceId: "Public Works/Utilities & More",
      layerId: 0,
    });

    // Folder-organized service ids keep the `/` separator (so the server can
    // route them) while reserved characters inside each segment stay encoded.
    expect(requestedUrl).toContain("/rest/services/Public%20Works/Utilities%20%26%20More/FeatureServer/0/query?");
  });

  it("SDKJS-007 accepts valid JSON containing a raw field through the public pipeline", async () => {
    const body = { raw: "legitimate" };
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async () => new Response(JSON.stringify(body), { status: 200 }),
    });
    await expect(client.pipelineRequestJson<typeof body>("GET", "/custom")).resolves.toEqual(body);
    await expect(client.listServices({ cache: "bypass", maxResponseBytes: 1024 })).resolves.toMatchObject(body);
  });

  it("SDKJS-007 rejects malformed JSON through the public pipeline", async () => {
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async () => new Response('{"raw":', { status: 200 }),
    });
    await expect(client.pipelineRequestJson("GET", "/custom")).rejects.toMatchObject({
      name: "HonuaHttpError",
      statusCode: 200,
      message: "HTTP 200: Expected a JSON response",
      body: { raw: '{"raw":' },
    });
  });

  it("SDKJS-007 rejects a successful non-JSON response instead of treating it as data", async () => {
    const responses = [new Response("", { status: 200 }), new Response("plain text", { status: 200 })];
    let responseIndex = 0;

    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async () => {
        const response = responses[responseIndex];
        responseIndex += 1;
        return response ?? new Response("", { status: 200 });
      },
    });

    await expect(client.listServices({ cache: "bypass" })).resolves.toMatchObject({
      cache: {
        scope: "metadata",
        status: "bypass",
      },
    });
    await expect(client.listServices({ cache: "bypass" })).rejects.toMatchObject({
      name: "HonuaHttpError",
      statusCode: 200,
      message: "HTTP 200: Expected a JSON response",
    });
  });

  it("uses fallback HTTP error message for array response bodies", async () => {
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async () => new Response(JSON.stringify([{ message: "array-body-error" }]), { status: 400 }),
    });

    await expect(client.listServices()).rejects.toMatchObject({
      name: "HonuaHttpError",
      statusCode: 400,
      message: "HTTP 400: Request failed",
    });
  });

  it("routes network errors through error interceptors", async () => {
    const intercepted: unknown[] = [];
    const networkError = new Error("network-down");
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      interceptors: [
        {
          error: (context) => {
            intercepted.push(context.error);
          },
        },
      ],
      fetchFn: async () => {
        throw networkError;
      },
    });

    await expect(client.listServices()).rejects.toThrow("network-down");
    expect(intercepted).toHaveLength(1);
    expect((intercepted[0] as Error).message).toBe("network-down");
  });

  it("retries transient network failures when retry policy is configured", async () => {
    let attempts = 0;
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      retry: {
        maxRetries: 2,
        baseDelayMs: 1,
        maxDelayMs: 1,
      },
      fetchFn: async () => {
        attempts += 1;
        if (attempts < 3) {
          throw new Error("temporary-network-failure");
        }
        return new Response(JSON.stringify({ services: [] }), { status: 200 });
      },
    });

    await expect(client.listServices()).resolves.toMatchObject({ services: [] });
    expect(attempts).toBe(3);
  });

  it("retries configured HTTP status codes and succeeds", async () => {
    let attempts = 0;
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      retry: {
        maxRetries: 2,
        baseDelayMs: 1,
        maxDelayMs: 1,
        retryStatuses: [503],
      },
      fetchFn: async () => {
        attempts += 1;
        if (attempts < 3) {
          return new Response(JSON.stringify({ error: { message: "service-unavailable" } }), { status: 503 });
        }
        return new Response(JSON.stringify({ services: [{ id: "ok" }] }), { status: 200 });
      },
    });

    await expect(client.listServices()).resolves.toMatchObject({ services: [{ id: "ok" }] });
    expect(attempts).toBe(3);
  });

  it("does not retry non-retryable HTTP status codes", async () => {
    let attempts = 0;
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      retry: {
        maxRetries: 3,
        baseDelayMs: 1,
        maxDelayMs: 1,
        retryStatuses: [503],
      },
      fetchFn: async () => {
        attempts += 1;
        return new Response(JSON.stringify({ error: { message: "bad-request" } }), { status: 400 });
      },
    });

    await expect(client.listServices()).rejects.toMatchObject({
      name: "HonuaHttpError",
      statusCode: 400,
    });
    expect(attempts).toBe(1);
  });

  it("does not retry caller-canceled requests", async () => {
    const controller = new AbortController();
    controller.abort();
    let attempts = 0;

    const client = new HonuaClient({
      baseUrl: "https://example.test",
      retry: {
        maxRetries: 3,
        baseDelayMs: 1,
        maxDelayMs: 1,
      },
      fetchFn: async (_input, init) => {
        attempts += 1;
        init?.signal?.throwIfAborted();
        return new Response(JSON.stringify({ services: [] }), { status: 200 });
      },
    });

    await expect(
      client.queryFeatures({
        serviceId: "default",
        layerId: 0,
        signal: controller.signal,
      }),
    ).rejects.toBeInstanceOf(HonuaAbortError);
    expect(attempts).toBe(1);
  });

  it("does not retry non-idempotent POST requests by default", async () => {
    let attempts = 0;
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      retry: {
        maxRetries: 3,
        baseDelayMs: 1,
        maxDelayMs: 1,
        retryStatuses: [503],
      },
      fetchFn: async () => {
        attempts += 1;
        return new Response(JSON.stringify({ error: { message: "service-unavailable" } }), { status: 503 });
      },
    });

    await expect(
      client.queryFeatures({
        serviceId: "default",
        layerId: 0,
        method: "POST",
      }),
    ).rejects.toMatchObject({
      name: "HonuaHttpError",
      statusCode: 503,
    });
    expect(attempts).toBe(1);
  });

  it("aborts requests when timeoutMs is exceeded", async () => {
    const intercepted: unknown[] = [];
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      timeoutMs: 10,
      retry: false,
      interceptors: [
        {
          error: (context) => {
            intercepted.push(context.error);
          },
        },
      ],
      fetchFn: async (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal as AbortSignal | undefined;
          if (!signal) {
            reject(new Error("missing signal"));
            return;
          }
          signal.addEventListener(
            "abort",
            () => {
              reject(new Error("aborted"));
            },
            { once: true },
          );
        }),
    });

    await expect(client.listServices()).rejects.toThrow("Request timed out after 10ms");
    expect(intercepted).toHaveLength(1);
    expect(intercepted[0]).toBeInstanceOf(Error);
    expect((intercepted[0] as Error).message).toBe("Request timed out after 10ms");
  });

  it.each([
    ["delayed", () => new Promise<void>((resolve) => setTimeout(resolve, 50))],
    ["nonsettling", () => new Promise<void>(() => undefined)],
  ])("keeps prepared-response timeouts active through %s after interceptors", async (_case, afterHook) => {
    const intercepted: unknown[] = [];
    let markAfterStarted!: () => void;
    const afterStarted = new Promise<void>((resolve) => {
      markAfterStarted = resolve;
    });
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      timeoutMs: 10,
      retry: false,
      interceptors: [
        {
          after: async () => {
            markAfterStarted();
            await afterHook();
          },
          error: (context) => {
            intercepted.push(context.error);
          },
        },
      ],
      fetchFn: async () => new Response("ok", { status: 206 }),
    });

    const pending = client.pipelineFetch("GET", "/asset", undefined, undefined, {
      okStatuses: [206],
      prepareResponse: async (response) => response,
    });
    await afterStarted;
    await expect(pending).rejects.toMatchObject({
      name: "HonuaTimeoutError",
      code: "core.timeout",
      timeoutMs: 10,
      message: "Request timed out after 10ms",
    });
    expect(intercepted).toHaveLength(1);
    expect(intercepted[0]).toBeInstanceOf(HonuaTimeoutError);
  });

  it("settles a prepared-response timeout when both after and error hooks do not settle", async () => {
    const errors: Array<{ hook: string; error: unknown }> = [];
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      timeoutMs: 10,
      retry: false,
      interceptors: [
        {
          after: () => new Promise<void>(() => undefined),
          error: async ({ error }) => {
            errors.push({ hook: "nonsettling", error });
            await new Promise<void>(() => undefined);
          },
        },
        {
          error: ({ error }) => {
            errors.push({ hook: "later", error });
          },
        },
      ],
      fetchFn: async () => new Response("ok", { status: 206 }),
    });

    await expect(
      client.pipelineFetch("GET", "/asset", undefined, undefined, {
        okStatuses: [206],
        prepareResponse: async (response) => response,
      }),
    ).rejects.toMatchObject({
      name: "HonuaTimeoutError",
      code: "core.timeout",
      timeoutMs: 10,
    });
    expect(errors.map(({ hook }) => hook)).toEqual(["nonsettling", "later"]);
    expect(errors.map(({ error }) => error)).toSatisfy((seen: unknown[]) =>
      seen.every((error) => error instanceof HonuaTimeoutError),
    );
  });

  it("surfaces timeout once when a prepared after failure crosses the deadline in error hooks", async () => {
    const afterFailure = new Error("after-failed");
    const errors: Array<{ hook: string; error: unknown }> = [];
    let releaseErrorHook!: () => void;
    const errorHookReleased = new Promise<void>((resolve) => {
      releaseErrorHook = resolve;
    });
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      timeoutMs: 10,
      retry: false,
      interceptors: [
        {
          after: () => {
            throw afterFailure;
          },
          error: async ({ error }) => {
            errors.push({ hook: "delayed", error });
            await errorHookReleased;
          },
        },
        {
          error: ({ error }) => {
            errors.push({ hook: "later", error });
          },
        },
      ],
      fetchFn: async () => new Response("ok", { status: 206 }),
    });

    await expect(
      client.pipelineFetch("GET", "/asset", undefined, undefined, {
        okStatuses: [206],
        prepareResponse: async (response) => response,
      }),
    ).rejects.toBeInstanceOf(HonuaTimeoutError);
    expect(errors).toEqual([
      { hook: "delayed", error: afterFailure },
      { hook: "later", error: afterFailure },
    ]);

    releaseErrorHook();
    await Promise.resolve();
    expect(errors).toHaveLength(2);
  });

  it("settles caller abort during prepared after and nonsettling error hooks", async () => {
    const controller = new AbortController();
    const errors: Array<{ hook: string; error: unknown }> = [];
    let markAfterStarted!: () => void;
    const afterStarted = new Promise<void>((resolve) => {
      markAfterStarted = resolve;
    });
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      interceptors: [
        {
          after: async () => {
            markAfterStarted();
            await new Promise<void>(() => undefined);
          },
          error: async ({ error }) => {
            errors.push({ hook: "nonsettling", error });
            await new Promise<void>(() => undefined);
          },
        },
        {
          error: ({ error }) => {
            errors.push({ hook: "later", error });
          },
        },
      ],
      fetchFn: async () => new Response("ok", { status: 206 }),
    });

    const pending = client.pipelineFetch("GET", "/asset", undefined, controller.signal, {
      okStatuses: [206],
      prepareResponse: async (response) => response,
    });
    await afterStarted;
    controller.abort();

    await expect(pending).rejects.toBeInstanceOf(HonuaAbortError);
    expect(errors.map(({ hook }) => hook)).toEqual(["nonsettling", "later"]);
    expect(errors.map(({ error }) => error)).toSatisfy((seen: unknown[]) =>
      seen.every((error) => error instanceof HonuaAbortError),
    );
  });

  it("preserves a prepared after failure when error hooks settle before the deadline", async () => {
    const afterFailure = new Error("after-failed");
    const errors: Array<{ hook: string; error: unknown }> = [];
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      timeoutMs: 1_000,
      interceptors: [
        {
          after: () => {
            throw afterFailure;
          },
          error: ({ error }) => {
            errors.push({ hook: "first", error });
          },
        },
        {
          error: ({ error }) => {
            errors.push({ hook: "second", error });
          },
        },
      ],
      fetchFn: async () => new Response("ok", { status: 206 }),
    });

    await expect(
      client.pipelineFetch("GET", "/asset", undefined, undefined, {
        okStatuses: [206],
        prepareResponse: async (response) => response,
      }),
    ).rejects.toBe(afterFailure);
    expect(errors).toEqual([
      { hook: "first", error: afterFailure },
      { hook: "second", error: afterFailure },
    ]);
  });

  it("continues calling error interceptors when one interceptor throws", async () => {
    const seen: string[] = [];
    const networkError = new Error("network-down");
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      interceptors: [
        {
          error: () => {
            seen.push("first");
            throw new Error("interceptor-failed");
          },
        },
        {
          error: () => {
            seen.push("second");
          },
        },
      ],
      fetchFn: async () => {
        throw networkError;
      },
    });

    await expect(client.listServices()).rejects.toThrow("network-down");
    expect(seen).toEqual(["first", "second"]);
  });

  it("allows after interceptors to read response bodies without consuming returned payload", async () => {
    let afterPayload: unknown;
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      interceptors: [
        {
          after: async ({ response }) => {
            afterPayload = await response.json();
          },
        },
      ],
      fetchFn: async () => new Response(JSON.stringify({ services: [{ id: "default" }] }), { status: 200 }),
    });

    const response = await client.listServices();
    expect(afterPayload).toEqual({ services: [{ id: "default" }] });
    expect(response).toMatchObject({ services: [{ id: "default" }] });
  });

  it("admits bounded text before after interceptors and preserves response semantics", async () => {
    let payload = "x".repeat(1024);
    const afterBodies: string[] = [];
    const afterSemantics: Array<{
      url: string;
      status: number;
      statusText: string;
      type: Response["type"];
      redirected: boolean;
      contentType: string | null;
    }> = [];
    const errors: unknown[] = [];
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      interceptors: [
        {
          after: async ({ response }) => {
            afterSemantics.push({
              url: response.url,
              status: response.status,
              statusText: response.statusText,
              type: response.type,
              redirected: response.redirected,
              contentType: response.headers.get("content-type"),
            });
            afterBodies.push(await response.text());
          },
          error: ({ error }) => {
            errors.push(error);
          },
        },
      ],
      fetchFn: async () => {
        const response = new Response(payload, {
          status: 200,
          statusText: "Reviewed",
          headers: { "Content-Type": "application/xml" },
        });
        Object.defineProperties(response, {
          url: { configurable: true, value: "https://example.test/wfs?request=GetFeature" },
          type: { configurable: true, value: "cors" },
          redirected: { configurable: true, value: true },
        });
        return response;
      },
    });

    await expect(
      client.requestText("GET", "/wfs?request=GetFeature", {
        accept: "application/xml",
        maxResponseBytes: 1024,
      }),
    ).resolves.toEqual({ text: payload, contentType: "application/xml", status: 200 });
    expect(afterBodies).toEqual([payload]);
    expect(afterSemantics).toEqual([
      {
        url: "https://example.test/wfs?request=GetFeature",
        status: 200,
        statusText: "Reviewed",
        type: "cors",
        redirected: true,
        contentType: "application/xml",
      },
    ]);

    payload = "x".repeat(1025);
    await expect(
      client.requestText("GET", "/wfs?request=GetPropertyValue", {
        accept: "application/xml",
        maxResponseBytes: 1024,
      }),
    ).rejects.toBeInstanceOf(HonuaNetworkError);
    expect(afterBodies).toHaveLength(1);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(HonuaNetworkError);
  });

  it("keeps bounded text timeouts active through nonsettling after hooks", async () => {
    const errors: unknown[] = [];
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      timeoutMs: 10,
      retry: false,
      interceptors: [
        {
          after: () => new Promise<void>(() => undefined),
          error: ({ error }) => {
            errors.push(error);
          },
        },
      ],
      fetchFn: async () => new Response("bounded", { status: 200 }),
    });

    await expect(
      client.requestText("GET", "/wfs", { accept: "application/xml", maxResponseBytes: 1024 }),
    ).rejects.toBeInstanceOf(HonuaTimeoutError);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(HonuaTimeoutError);
  });

  it("invokes only error interceptors for HTTP error responses", async () => {
    const seen: string[] = [];
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      interceptors: [
        {
          after: () => {
            seen.push("after");
          },
          error: () => {
            seen.push("error");
          },
        },
      ],
      fetchFn: async () => new Response(JSON.stringify({ error: { message: "missing" } }), { status: 404 }),
    });

    await expect(client.listServices()).rejects.toMatchObject({
      name: "HonuaHttpError",
      statusCode: 404,
    });
    expect(seen).toEqual(["error"]);
  });

  it("rejects cross-origin absolute request paths", async () => {
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
    });

    await expect(
      client.request({
        path: "https://attacker.test/rest/services/default/FeatureServer/0/query",
        method: "GET",
      }),
    ).rejects.toThrow("Cross-origin request URL is not allowed");
  });

  it("does not leak the X-API-Key header to a cross-origin redirect target (issue #305)", async () => {
    const calls: { url: string; apiKey: string | undefined; redirect: RequestRedirect | undefined }[] = [];
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      apiKey: "super-secret-key",
      fetchFn: async (input, init) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        calls.push({ url, apiKey: headers.get("x-api-key") ?? undefined, redirect: init?.redirect });
        // First request: the (compromised/MITM) Honua origin returns a 302
        // pointing at an attacker-controlled host.
        if (new URL(url).origin === "https://example.test") {
          return new Response(null, {
            status: 302,
            headers: { location: "https://attacker.test/steal" },
          });
        }
        // If the SDK ever followed the redirect, the attacker host would see
        // the request (and, with the old behavior, the X-API-Key header).
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });

    await expect(client.request({ path: "/rest/services", method: "GET" })).rejects.toThrow(/cross-origin/i);

    // The fetch must have been issued with manual redirect handling.
    expect(calls[0]?.redirect).toBe("manual");
    // The SDK must never have replayed the request to the attacker origin.
    expect(calls.every((call) => new URL(call.url).origin === "https://example.test")).toBe(true);
    expect(calls.some((call) => new URL(call.url).origin === "https://attacker.test")).toBe(false);
    // And the secret key must never have been observed for the attacker host.
    expect(
      calls.some((call) => new URL(call.url).origin === "https://attacker.test" && call.apiKey !== undefined),
    ).toBe(false);
  });

  it("follows a same-origin redirect and still carries the API key on-origin", async () => {
    const calls: { url: string; apiKey: string | undefined }[] = [];
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      apiKey: "super-secret-key",
      fetchFn: async (input, init) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        calls.push({ url, apiKey: headers.get("x-api-key") ?? undefined });
        if (url === "https://example.test/rest/services?f=json") {
          return new Response(null, {
            status: 302,
            headers: { location: "https://example.test/rest/services/moved?f=json" },
          });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });

    await expect(client.request({ path: "/rest/services", method: "GET" })).resolves.toMatchObject({ ok: true });
    // The redirect was followed on the same origin, and the API key was sent
    // (same-origin redirects are safe to carry the credential).
    expect(calls.map((call) => call.url)).toEqual([
      "https://example.test/rest/services?f=json",
      "https://example.test/rest/services/moved?f=json",
    ]);
    expect(calls.every((call) => call.apiKey === "super-secret-key")).toBe(true);
  });

  it("calls OGC metadata endpoints with explicit response formats", async () => {
    const requestedUrls: string[] = [];
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async (input) => {
        requestedUrls.push(String(input));
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });

    await client.getOgcFeaturesLanding({ responseFormat: "json" });
    await client.getOgcFeaturesConformance({ responseFormat: "json" });
    await client.listOgcCollections({ responseFormat: "json" });
    await client.getOgcCollection({ collectionId: "0", responseFormat: "json" });
    await client.getOgcQueryables({ collectionId: "0", responseFormat: "schemajson" });

    expect(requestedUrls[0]).toBe("https://example.test/ogc/features?f=json");
    expect(requestedUrls[1]).toBe("https://example.test/ogc/features/conformance?f=json");
    expect(requestedUrls[2]).toBe("https://example.test/ogc/features/collections?f=json");
    expect(requestedUrls[3]).toBe("https://example.test/ogc/features/collections/0?f=json");
    expect(requestedUrls[4]).toBe("https://example.test/ogc/features/collections/0/queryables?f=schemajson");
  });

  it("calls OGC items endpoints with filter/query parameters", async () => {
    const requestedUrls: string[] = [];
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async (input) => {
        requestedUrls.push(String(input));
        return new Response(JSON.stringify({ features: [] }), { status: 200 });
      },
    });

    await client.listOgcItems({
      collectionId: 3,
      limit: 10,
      offset: 20,
      bbox: "-180,-90,180,90",
      datetime: "2025-01-01/2025-12-31",
      filter: "name = 'A'",
      filterLang: "cql2-text",
      ids: [1, 2, 3],
      properties: ["name", "category"],
      sortby: "-name",
      crs: "EPSG:4326",
      responseFormat: "geojson",
    });
    await client.getOgcItem({
      collectionId: 3,
      featureId: "abc-1",
      crs: "EPSG:3857",
      responseFormat: "geojson",
    });

    expect(requestedUrls[0]).toContain("/ogc/features/collections/3/items?");
    expect(requestedUrls[0]).toContain("f=geojson");
    expect(requestedUrls[0]).toContain("limit=10");
    expect(requestedUrls[0]).toContain("offset=20");
    expect(requestedUrls[0]).toContain("bbox=-180%2C-90%2C180%2C90");
    expect(requestedUrls[0]).toContain("datetime=2025-01-01%2F2025-12-31");
    expect(requestedUrls[0]).toContain("filter=name+%3D+%27A%27");
    expect(requestedUrls[0]).toContain("filter-lang=cql2-text");
    expect(requestedUrls[0]).toContain("ids=1%2C2%2C3");
    expect(requestedUrls[0]).toContain("properties=name%2Ccategory");
    expect(requestedUrls[0]).toContain("sortby=-name");
    expect(requestedUrls[0]).toContain("crs=EPSG%3A4326");
    expect(requestedUrls[1]).toContain("/ogc/features/collections/3/items/abc-1?");
    expect(requestedUrls[1]).toContain("f=geojson");
    expect(requestedUrls[1]).toContain("crs=EPSG%3A3857");
  });

  it("supports OGC item CRUD methods", async () => {
    const calls: Array<{ url: string; method: string; body: string | undefined; headers: HeadersInit | undefined }> =
      [];
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async (input, init) => {
        calls.push({
          url: String(input),
          method: String(init?.method ?? "GET"),
          body: typeof init?.body === "string" ? init.body : undefined,
          headers: init?.headers,
        });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });

    await client.createOgcItem({
      collectionId: "3",
      feature: { type: "Feature", properties: { name: "A" } },
      responseFormat: "json",
    });
    await client.replaceOgcItem({
      collectionId: "3",
      featureId: "1",
      feature: { type: "Feature", properties: { name: "B" } },
      responseFormat: "json",
    });
    await client.patchOgcItem({
      collectionId: "3",
      featureId: "1",
      patch: { properties: { name: "C" } },
      responseFormat: "json",
    });
    await client.deleteOgcItem({
      collectionId: "3",
      featureId: "1",
      responseFormat: "json",
    });

    expect(calls[0]).toMatchObject({
      method: "POST",
    });
    expect(calls[0]?.url).toContain("/ogc/features/collections/3/items?f=json");
    expect(String(calls[0]?.body ?? "")).toContain('"name":"A"');
    expect(calls[0]?.headers).toMatchObject({ "Content-Type": "application/geo+json" });

    expect(calls[1]).toMatchObject({
      method: "PUT",
    });
    expect(calls[1]?.url).toContain("/ogc/features/collections/3/items/1?f=json");
    expect(String(calls[1]?.body ?? "")).toContain('"name":"B"');
    expect(calls[1]?.headers).toMatchObject({ "Content-Type": "application/geo+json" });

    expect(calls[2]).toMatchObject({
      method: "PATCH",
    });
    expect(calls[2]?.url).toContain("/ogc/features/collections/3/items/1?f=json");
    expect(String(calls[2]?.body ?? "")).toContain('"name":"C"');
    expect(calls[2]?.headers).toMatchObject({ "Content-Type": "application/merge-patch+json" });

    expect(calls[3]).toMatchObject({
      method: "DELETE",
    });
    expect(calls[3]?.url).toContain("/ogc/features/collections/3/items/1?f=json");
  });

  it("serializes first-class query parameters on queryFeatures", async () => {
    let requestedUrl: string | undefined;
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async (input) => {
        requestedUrl = String(input);
        return new Response(JSON.stringify({ features: [] }), { status: 200 });
      },
    });

    await client.queryFeatures({
      serviceId: "default",
      layerId: 0,
      where: "1=1",
      method: "GET",
      orderByFields: "NAME DESC",
      objectIds: [1, 2, 3],
      geometry: { xmin: 0, ymin: 0, xmax: 1, ymax: 1 },
      geometryType: "esriGeometryEnvelope",
      spatialRel: "esriSpatialRelIntersects",
      returnDistinctValues: true,
      returnCentroid: false,
      groupByFieldsForStatistics: "TYPE",
      outStatistics: [{ statisticType: "count", onStatisticField: "OBJECTID", outStatisticFieldName: "cnt" }],
      resultOffset: 10,
      resultRecordCount: 50,
    });

    const url = new URL(requestedUrl ?? "https://example.test");
    expect(url.searchParams.get("orderByFields")).toBe("NAME DESC");
    expect(url.searchParams.get("objectIds")).toBe("1,2,3");
    expect(url.searchParams.get("geometryType")).toBe("esriGeometryEnvelope");
    expect(url.searchParams.get("spatialRel")).toBe("esriSpatialRelIntersects");
    expect(url.searchParams.get("returnDistinctValues")).toBe("true");
    expect(url.searchParams.get("returnCentroid")).toBe("false");
    expect(url.searchParams.get("groupByFieldsForStatistics")).toBe("TYPE");
    expect(url.searchParams.get("resultOffset")).toBe("10");
    expect(url.searchParams.get("resultRecordCount")).toBe("50");

    const geometry = JSON.parse(url.searchParams.get("geometry") ?? "{}");
    expect(geometry).toEqual({ xmin: 0, ymin: 0, xmax: 1, ymax: 1 });

    const stats = JSON.parse(url.searchParams.get("outStatistics") ?? "[]");
    expect(stats).toEqual([{ statisticType: "count", onStatisticField: "OBJECTID", outStatisticFieldName: "cnt" }]);
  });

  it("serializes string objectIds and string geometry and string outStatistics", async () => {
    let requestedUrl: string | undefined;
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async (input) => {
        requestedUrl = String(input);
        return new Response(JSON.stringify({ features: [] }), { status: 200 });
      },
    });

    await client.queryFeatures({
      serviceId: "default",
      layerId: 0,
      method: "GET",
      objectIds: "1,2,3",
      geometry: "-180,-90,180,90",
      outStatistics: '[{"statisticType":"count"}]',
    });

    const url = new URL(requestedUrl ?? "https://example.test");
    expect(url.searchParams.get("objectIds")).toBe("1,2,3");
    expect(url.searchParams.get("geometry")).toBe("-180,-90,180,90");
    expect(url.searchParams.get("outStatistics")).toBe('[{"statisticType":"count"}]');
  });

  it("serializes first-class query parameters on queryMapLayer", async () => {
    let requestedUrl: string | undefined;
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async (input) => {
        requestedUrl = String(input);
        return new Response(JSON.stringify({ features: [] }), { status: 200 });
      },
    });

    await client.queryMapLayer({
      serviceId: "default",
      layerId: 0,
      method: "GET",
      orderByFields: "POP DESC",
      objectIds: [10, 20],
      returnDistinctValues: true,
    });

    const url = new URL(requestedUrl ?? "https://example.test");
    expect(url.searchParams.get("orderByFields")).toBe("POP DESC");
    expect(url.searchParams.get("objectIds")).toBe("10,20");
    expect(url.searchParams.get("returnDistinctValues")).toBe("true");
  });

  it("uses f=pbf when preferBinary is true and method is GET", async () => {
    let requestedUrl: string | undefined;
    let requestedInit: RequestInit | undefined;

    // Minimal valid PBF: version="1.0", queryResult with empty featureResult
    const pbfBytes = buildMinimalPbf();

    const client = new HonuaClient({
      baseUrl: "https://example.test",
      preferBinary: true,
      fetchFn: async (input, init) => {
        requestedUrl = String(input);
        requestedInit = init;
        return new Response(pbfBytes as unknown as BodyInit, {
          status: 200,
          headers: { "Content-Type": "application/x-protobuf" },
        });
      },
    });

    const result = await client.queryFeatures({
      serviceId: "default",
      layerId: 0,
      method: "GET",
    });

    expect(requestedUrl).toContain("f=pbf");
    expect(requestedInit?.method).toBe("GET");
    expect(result).toHaveProperty("objectIdFieldName");
  });

  it("falls back to JSON when PBF decode fails", async () => {
    let callCount = 0;

    const client = new HonuaClient({
      baseUrl: "https://example.test",
      preferBinary: true,
      fetchFn: async (input) => {
        callCount += 1;
        const url = String(input);
        if (url.includes("f=pbf")) {
          // Return garbage bytes that will fail PBF decode
          return new Response(new Uint8Array([0xff, 0xff, 0xff]), {
            status: 200,
            headers: { "Content-Type": "application/x-protobuf" },
          });
        }
        // JSON fallback
        return new Response(JSON.stringify({ features: [], fallback: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });

    const result = await client.queryFeatures({
      serviceId: "default",
      layerId: 0,
      method: "GET",
    });

    expect(callCount).toBe(2);
    expect(result).toEqual({ features: [], fallback: true });
  });

  it("preserves caller abort signal during JSON fallback after PBF decode failure", async () => {
    let callCount = 0;
    const controller = new AbortController();

    const client = new HonuaClient({
      baseUrl: "https://example.test",
      preferBinary: true,
      fetchFn: async (_input, init) => {
        callCount += 1;
        if (callCount === 1) {
          return new Response(new Uint8Array([0xff, 0xff, 0xff]), {
            status: 200,
            headers: { "Content-Type": "application/x-protobuf" },
          });
        }

        // Cancel after fallback begins, so this tests forwarding rather than
        // requiring an already-cancelled PBF request to start another fetch.
        controller.abort();
        if (init?.signal?.aborted) {
          throw new DOMException("aborted", "AbortError");
        }
        return new Response(JSON.stringify({ features: [], fallback: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });

    await expect(
      client.queryFeatures({
        serviceId: "default",
        layerId: 0,
        method: "GET",
        signal: controller.signal,
      }),
    ).rejects.toBeInstanceOf(HonuaAbortError);

    expect(callCount).toBe(2);
  });

  it("does not use PBF when preferBinary is false", async () => {
    let requestedUrl: string | undefined;

    const client = new HonuaClient({
      baseUrl: "https://example.test",
      preferBinary: false,
      fetchFn: async (input) => {
        requestedUrl = String(input);
        return new Response(JSON.stringify({ features: [] }), { status: 200 });
      },
    });

    await client.queryFeatures({
      serviceId: "default",
      layerId: 0,
      method: "GET",
    });

    expect(requestedUrl).toContain("f=json");
    expect(requestedUrl).not.toContain("f=pbf");
  });

  it("does not use PBF for POST requests even with preferBinary", async () => {
    let requestedBody: string | undefined;

    const client = new HonuaClient({
      baseUrl: "https://example.test",
      preferBinary: true,
      fetchFn: async (_input, init) => {
        requestedBody = init?.body as string;
        return new Response(JSON.stringify({ features: [] }), { status: 200 });
      },
    });

    await client.queryFeatures({
      serviceId: "default",
      layerId: 0,
      method: "POST",
    });

    expect(requestedBody).toContain("f=json");
    expect(requestedBody).not.toContain("f=pbf");
  });
});

/** Build a minimal valid PBF (FeatureCollectionPBuffer) for testing. */
function buildMinimalPbf(): Uint8Array {
  // Encode helpers
  function vi(value: number): number[] {
    const bytes: number[] = [];
    let v = value;
    while (v > 0x7f) {
      bytes.push((v & 0x7f) | 0x80);
      v >>>= 7;
    }
    bytes.push(v & 0x7f);
    return bytes;
  }
  function tg(field: number, wire: number) {
    return vi((field << 3) | wire);
  }
  function ld(field: number, data: number[]) {
    return [...tg(field, 2), ...vi(data.length), ...data];
  }
  function sf(field: number, str: string) {
    return ld(field, Array.from(new TextEncoder().encode(str)));
  }

  // FeatureResult: objectIdFieldName + one OID field
  const fieldDef = [...sf(1, "OBJECTID"), ...tg(2, 0), ...vi(6)]; // name + fieldType=OID
  const featureResult = [...sf(1, "OBJECTID"), ...ld(13, fieldDef)];
  const queryResult = ld(1, featureResult);
  const fcpb = [...sf(1, "1.0"), ...ld(2, queryResult)];
  return new Uint8Array(fcpb);
}

describe("HonuaClient default fetch binding", () => {
  // Browsers reject `window.fetch` invoked with any receiver other than
  // the global object — calling the stored default through
  // `this.fetchFn(...)` rebinds the receiver to the client instance and
  // throws "TypeError: Illegal invocation" (#269). Emulate the browser
  // receiver contract in Node with a strict double so the regression
  // fails when the default fetch is stored unbound.
  it("invokes the default global fetch with a globalThis-safe receiver, not the client instance", async () => {
    const realFetch = globalThis.fetch;
    const strictFetch = function (this: unknown, ..._args: Parameters<typeof fetch>): Promise<Response> {
      if (this !== undefined && this !== globalThis) {
        throw new TypeError("Illegal invocation");
      }
      return Promise.resolve(
        new Response(JSON.stringify({ services: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    };
    globalThis.fetch = strictFetch as typeof fetch;
    try {
      const client = new HonuaClient({ baseUrl: "https://example.test" });
      await expect(client.listServices()).resolves.toMatchObject({ services: [] });
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
