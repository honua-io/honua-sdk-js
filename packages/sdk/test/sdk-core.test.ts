import {
  HonuaAuthError,
  HonuaCapabilityNotSupportedError,
  HonuaError,
  HonuaHttpError,
  HonuaRateLimitError,
  REDACTED_HEADERS,
  compileFilter,
  createHonua,
  evaluateFilter,
  filter,
  isHonuaError,
  redactHeaders,
  redactUrl,
} from "@honua/sdk";
import { createOfflineEditQueue } from "@honua/sdk/offline";
import type { Feature, FeatureCollection } from "geojson";
import { describe, expect, it, vi } from "vitest";

const SAMPLE_PARCELS: FeatureCollection = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      id: "p1",
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [-156.5, 20.8],
            [-156.4, 20.8],
            [-156.4, 20.9],
            [-156.5, 20.9],
            [-156.5, 20.8],
          ],
        ],
      },
      properties: { tmk: "2-1-001", zone: "R-1", assessed_value: 650_000, active: true },
    },
    {
      type: "Feature",
      id: "p2",
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [-156.3, 20.7],
            [-156.2, 20.7],
            [-156.2, 20.8],
            [-156.3, 20.8],
            [-156.3, 20.7],
          ],
        ],
      },
      properties: { tmk: "2-1-002", zone: "AG", assessed_value: 1_250_000, active: false },
    },
  ],
};

describe("@honua/sdk core", () => {
  it("supports createHonua({ baseUrl }) and await using Symbol.asyncDispose", async () => {
    let clientRef: ReturnType<typeof createHonua> | undefined;
    {
      await using honua = createHonua({ baseUrl: "https://demo.honua.io" });
      clientRef = honua;
      expect(honua.baseUrl).toBe("https://demo.honua.io");
      const layer = honua.layer("maui-parcels", 0);
      expect(layer.id).toBe("maui-parcels:0");
      expect(layer.protocol).toBe("honua");
    }
    await expect(clientRef.open("https://demo.honua.io/a.geojson")).rejects.toThrow(/disposed/i);
  });

  it("redacts all 6 canonical sensitive headers and URL credentials in failure receipts", async () => {
    expect([...REDACTED_HEADERS].sort()).toEqual([
      "authorization",
      "cookie",
      "proxy-authorization",
      "set-cookie",
      "x-api-key",
      "x-honua-token",
    ]);

    const redacted = redactHeaders({
      Authorization: "Bearer super-secret-jwt",
      Cookie: "sid=abc123",
      "Proxy-Authorization": "Basic dXNlcjpwYXNz",
      "Set-Cookie": "sid=xyz789; HttpOnly",
      "X-API-Key": "honua_live_key_12345",
      "X-Honua-Token": "tok_secret_999",
      "X-Request-Id": "req-42",
    });

    expect(redacted.authorization).toBe("[REDACTED]");
    expect(redacted.cookie).toBe("[REDACTED]");
    expect(redacted["proxy-authorization"]).toBe("[REDACTED]");
    expect(redacted["set-cookie"]).toBe("[REDACTED]");
    expect(redacted["x-api-key"]).toBe("[REDACTED]");
    expect(redacted["x-honua-token"]).toBe("[REDACTED]");
    expect(redacted["x-request-id"]).toBe("req-42");

    expect(redactUrl("https://user:pass@demo.honua.io/items?api_key=secret&limit=10")).toBe(
      "https://demo.honua.io/items?api_key=%5BREDACTED%5D&limit=10",
    );

    const mockFetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ message: "Unauthorized" }), {
          status: 401,
          headers: {
            "content-type": "application/json",
            "set-cookie": "session=secret",
            "x-request-id": "corr-99",
          },
        }),
    );

    await using honua = createHonua({
      baseUrl: "https://demo.honua.io",
      apiKey: "secret-key-xyz",
      token: "my-bearer-token",
      fetch: mockFetch as typeof fetch,
    });

    const layer = honua.layer("parcels", 0);
    let caught: unknown;
    try {
      await layer.query();
    } catch (err) {
      caught = err;
    }

    expect(isHonuaError(caught)).toBe(true);
    expect(caught).toBeInstanceOf(HonuaAuthError);
    expect(caught).toBeInstanceOf(HonuaHttpError);
    expect(caught).toBeInstanceOf(HonuaError);
    const authErr = caught as HonuaAuthError;
    expect(authErr.kind).toBe("auth");
    expect(authErr.status).toBe(401);
    expect(authErr.receipt?.correlationId).toBe("corr-99");
    expect(authErr.receipt?.headers?.["x-api-key"]).toBe("[REDACTED]");
    expect(authErr.receipt?.headers?.authorization).toBe("[REDACTED]");
    expect(authErr.receipt?.headers?.["set-cookie"]).toBe("[REDACTED]");
  });

  it("retries transient 503/429 responses and surfaces HonuaRateLimitError after exhausting retries", async () => {
    let calls = 0;
    const mockFetch = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return new Response("busy", { status: 503 });
      }
      return new Response(JSON.stringify({ type: "FeatureCollection", features: SAMPLE_PARCELS.features }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    await using honua = createHonua({
      baseUrl: "https://demo.honua.io",
      retries: 2,
      fetch: mockFetch as typeof fetch,
    });
    const res = await honua.layer("parcels", 0).query({ limit: 5 });
    expect(calls).toBe(2);
    expect(res.features).toHaveLength(2);

    const rateFetch = vi.fn(async () => new Response("slow down", { status: 429, headers: { "retry-after": "1" } }));
    await using honua2 = createHonua({
      baseUrl: "https://demo.honua.io",
      retries: 0,
      fetch: rateFetch as typeof fetch,
    });
    await expect(honua2.layer("parcels", 0).query()).rejects.toBeInstanceOf(HonuaRateLimitError);
  });

  it("defaults rollbackOnFailure: true across OData, WFS, GeoServices, and gRPC applyEdits", async () => {
    const requests: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = (init?.headers as Record<string, string>) ?? {};
      const body = String(init?.body ?? "");
      requests.push({ url, headers, body });

      if (headers["Content-Type"] === "application/xml") {
        return new Response(
          `<wfs:TransactionResponse version="2.0.0" xmlns:wfs="http://www.opengis.net/wfs/2.0"><wfs:TransactionSummary><wfs:totalInserted>1</wfs:totalInserted><wfs:totalUpdated>0</wfs:totalUpdated><wfs:totalDeleted>0</wfs:totalDeleted></wfs:TransactionSummary></wfs:TransactionResponse>`,
          { status: 200, headers: { "content-type": "application/xml" } },
        );
      }

      return new Response(
        JSON.stringify({ committed: true, adds: [{ id: 1, success: true }], updates: [], deletes: [] }),
        {
          status: 200,
          headers: { "content-type": "application/json" },
        },
      );
    });

    await using honua = createHonua({ baseUrl: "https://demo.honua.io", fetch: mockFetch as typeof fetch });

    const sampleAdd: Feature = {
      type: "Feature",
      geometry: { type: "Point", coordinates: [-156.4, 20.8] },
      properties: { name: "A" },
    };

    const odata = await honua.open("https://demo.honua.io/odata/parcels");
    const wfs = await honua.open("https://demo.honua.io/wfs/parcels");
    const geoservices = await honua.open("https://demo.honua.io/rest/services/Maui/FeatureServer/0");
    const grpc = await honua.open({ url: "https://demo.honua.io/layers/maui/0", protocol: "grpc" });

    const r1 = await odata.applyEdits({ adds: [sampleAdd] });
    const r2 = await wfs.applyEdits({ adds: [sampleAdd] });
    const r3 = await geoservices.applyEdits({ adds: [sampleAdd] });
    const r4 = await grpc.applyEdits({ adds: [sampleAdd] });

    for (const r of [r1, r2, r3, r4]) {
      expect(r.rollbackOnFailure).toBe(true);
      expect(r.committed).toBe(true);
    }

    const odataBody = JSON.parse(requests[0].body) as Record<string, unknown>;
    expect(odataBody.rollbackOnFailure).toBe(true);
    expect(odataBody.atomic).toBe(true);
    expect(requests[0].headers.Prefer).toBeUndefined();

    expect(requests[1].headers["Content-Type"]).toBe("application/xml");
    expect(requests[1].body).toContain('<wfs:Transaction service="WFS" version="2.0.0" releaseAction="ALL"');

    expect(requests[2].headers["Content-Type"]).toBe("application/x-www-form-urlencoded");
    const gsForm = new URLSearchParams(requests[2].body);
    expect(gsForm.get("f")).toBe("json");
    expect(gsForm.get("rollbackOnFailure")).toBe("true");

    const grpcBody = JSON.parse(requests[3].body) as Record<string, unknown>;
    expect(grpcBody.rollbackOnFailure).toBe(true);

    // Explicit rollbackOnFailure: false opt-out
    const r5 = await odata.applyEdits({ adds: [sampleAdd] }, { rollbackOnFailure: false });
    expect(r5.rollbackOnFailure).toBe(false);
    expect(requests[4].headers.Prefer).toBe("odata.continue-on-error");
  });

  it("compiles protocol-neutral filters to SQL/CQL2 and evaluates in-memory queries + atomic memory edits", async () => {
    const expr = filter.and(
      filter.eq("zone", "R-1"),
      filter.gte("assessed_value", 500_000),
      filter.like("tmk", "2-1-%"),
    );
    expect(compileFilter(expr, "sql")).toBe(`("zone" = 'R-1' AND "assessed_value" >= 500000 AND "tmk" LIKE '2-1-%')`);
    expect(compileFilter(expr, "cql2")).toBe(`(zone = 'R-1' AND assessed_value >= 500000 AND tmk LIKE '2-1-%')`);
    expect(evaluateFilter(SAMPLE_PARCELS.features[0], expr)).toBe(true);
    expect(evaluateFilter(SAMPLE_PARCELS.features[1], expr)).toBe(false);

    await using honua = createHonua();
    const src = await honua.open({ id: "parcels", features: SAMPLE_PARCELS });
    const res = await src.query({ filter: expr, fields: ["tmk", "zone"] });
    expect(res.features).toHaveLength(1);
    expect(res.features[0].properties).toEqual({ tmk: "2-1-001", zone: "R-1" });

    // Atomic rollback on failure in memory source
    const rollbackRes = await src.applyEdits({
      adds: [
        {
          type: "Feature",
          id: "p3",
          geometry: { type: "Point", coordinates: [-156.4, 20.8] },
          properties: { tmk: "2-1-003" },
        },
      ],
      deletes: ["non-existent-id"],
    });
    expect(rollbackRes.rollbackOnFailure).toBe(true);
    expect(rollbackRes.committed).toBe(false);
    expect(await src.count()).toBe(2);

    // Offline edit queue replay
    const queue = createOfflineEditQueue();
    queue.enqueue("parcels", {
      adds: [
        {
          type: "Feature",
          id: "p3",
          geometry: { type: "Point", coordinates: [-156.4, 20.8] },
          properties: { tmk: "2-1-003" },
        },
      ],
    });
    const replayed = await queue.replay(() => src);
    expect(replayed).toHaveLength(1);
    expect(await src.count()).toBe(3);
  });

  it("opens PMTiles and COG sources and throws HonuaCapabilityNotSupportedError for unsupported query", async () => {
    const pmtilesBuf = new ArrayBuffer(127);
    const bytes = new Uint8Array(pmtilesBuf);
    bytes.set([0x50, 0x4d, 0x54, 0x69, 0x6c, 0x65, 0x73, 3]); // "PMTiles" + v3
    const view = new DataView(pmtilesBuf);
    view.setUint8(99, 1); // MVT
    view.setUint8(100, 0);
    view.setUint8(101, 14);
    view.setInt32(102, Math.round(-156.7 * 1e7), true);
    view.setInt32(106, Math.round(20.5 * 1e7), true);
    view.setInt32(110, Math.round(-155.9 * 1e7), true);
    view.setInt32(114, Math.round(21.1 * 1e7), true);

    const tiffBuf = new ArrayBuffer(16);
    new Uint8Array(tiffBuf).set([0x49, 0x49, 42, 0]);

    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith(".pmtiles")) return new Response(pmtilesBuf, { status: 206 });
      return new Response(tiffBuf, { status: 206 });
    });

    await using honua = createHonua({ fetch: mockFetch as typeof fetch });
    const tiles = await honua.pmtiles("https://cdn.honua.io/maui.pmtiles");
    const tileMeta = await tiles.inspect();
    expect(tileMeta.protocol).toBe("pmtiles");
    expect(tileMeta.capabilities.vectorTiles).toBe(true);
    expect(tileMeta.bbox?.[0]).toBeCloseTo(-156.7, 3);
    await expect(tiles.query()).rejects.toBeInstanceOf(HonuaCapabilityNotSupportedError);

    const cog = await honua.cog("https://cdn.honua.io/dem.tif");
    const cogMeta = await cog.inspect();
    expect(cogMeta.protocol).toBe("cog");
    expect(cogMeta.capabilities.rasterTiles).toBe(true);
  });
});
