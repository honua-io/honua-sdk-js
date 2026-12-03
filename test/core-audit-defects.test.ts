import { describe, expect, it, vi } from "vitest";

import { queryFilter } from "../src/contract/query-filter.js";
import { createDataset } from "../src/contract/source.js";
import { DEFAULT_SOURCE_MAX_PAGES } from "../src/contract/sources/query-helpers.js";
import {
  PROTOCOL_DEFAULT_CAPABILITIES,
  type Query,
  type SourceDescriptor,
  capabilities,
} from "../src/contract/types.js";
import { HonuaClient } from "../src/core/client.js";
import { HonuaAbortError, HonuaHttpError } from "../src/core/errors.js";
import { DEFAULT_MAX_RESPONSE_BYTES } from "../src/core/http-transport-interceptors.js";
import { createProtocolTransport } from "../src/core/http-transport.js";
import { isPlainRecord, isRecord, throwIfAborted, throwIfDiscoveryAborted } from "../src/core/internal-guards.js";
import { ResponseBodyLimitError } from "../src/core/response-body.js";
import { envelope } from "../src/core/spatial-filter.js";
import { HonuaOgcFeatureCollection } from "../src/core/surfaces.js";
import {
  type OgcApiFeaturesCompiledQueryV1,
  executeQueryPlan,
  explainQuery,
  ogcItemsRequestFromCompiled,
} from "../src/query-planner/index.js";

interface ItemAttrs {
  readonly id?: string | number;
  readonly district?: string;
  readonly acres?: number;
}

function geoJsonFeatures(count: number, startId = 1) {
  return Array.from({ length: count }, (_, index) => ({
    type: "Feature" as const,
    id: `item-${startId + index}`,
    geometry: { type: "Point" as const, coordinates: [-157.85 + index * 0.01, 21.3] },
    properties: {
      id: startId + index,
      district: index % 2 === 0 ? "central" : "windward",
      acres: (index + 1) * 5,
    },
  }));
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/geo+json", ...headers },
  });
}

describe("Defect #1: accurate hasMore (exceededTransferLimit) across OGC Features, STAC, and OGC Records", () => {
  const protocols = [
    {
      name: "ogc-features" as const,
      descriptor: {
        id: "items-source",
        protocol: "ogc-features" as const,
        locator: { url: "https://example.test", collectionId: "items" },
        capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-features"],
      },
      matchesRequest: (url: URL) => url.pathname === "/ogc/features/collections/items/items",
    },
    {
      name: "stac" as const,
      descriptor: {
        id: "items-source",
        protocol: "stac" as const,
        locator: { url: "https://example.test", collectionId: "items" },
        capabilities: PROTOCOL_DEFAULT_CAPABILITIES.stac,
      },
      matchesRequest: (url: URL) => url.pathname === "/stac/search",
    },
    {
      name: "ogc-records" as const,
      descriptor: {
        id: "items-source",
        protocol: "ogc-records" as const,
        locator: { url: "https://example.test", collectionId: "items" },
        capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-records"],
      },
      matchesRequest: (url: URL) => url.pathname === "/ogc/records/collections/items/items",
    },
  ] as const;

  for (const entry of protocols) {
    describe(entry.name, () => {
      function createSource(respond: (url: URL) => Response) {
        const client = new HonuaClient({
          baseUrl: "https://example.test",
          fetchFn: vi.fn(async (input) => {
            const url = new URL(String(input));
            if (entry.matchesRequest(url)) return respond(url);
            return jsonResponse({ links: [] });
          }),
        });
        return createDataset({
          id: "test-ds",
          client,
          skipCompatibilityCheck: true,
          sources: [entry.descriptor],
        }).source<ItemAttrs>("items-source")!;
      }

      it("computes hasMore accurately with numberMatched across first, middle, and offset > 0 last pages", async () => {
        const source = createSource((url) => {
          const offset = Number(url.searchParams.get("offset") ?? "0");
          const limit = Number(url.searchParams.get("limit") ?? "10");
          const total = 25;
          const count = Math.max(0, Math.min(limit, total - offset));
          return jsonResponse({
            type: "FeatureCollection",
            features: geoJsonFeatures(count, offset + 1),
            numberMatched: total,
            numberReturned: count,
          });
        });

        const firstPage = await source.query({ pagination: { offset: 0, limit: 10 } });
        expect(firstPage.features).toHaveLength(10);
        expect(firstPage.exceededTransferLimit).toBe(true);

        const middlePage = await source.query({ pagination: { offset: 10, limit: 10 } });
        expect(middlePage.features).toHaveLength(10);
        expect(middlePage.exceededTransferLimit).toBe(true);

        const lastPartialPage = await source.query({ pagination: { offset: 20, limit: 10 } });
        expect(lastPartialPage.features).toHaveLength(5);
        expect(lastPartialPage.exceededTransferLimit).toBe(false);
      });

      it("returns exceededTransferLimit=false on exact-boundary last page when offset > 0 and numberMatched is present", async () => {
        const source = createSource((url) => {
          const offset = Number(url.searchParams.get("offset") ?? "0");
          const limit = Number(url.searchParams.get("limit") ?? "10");
          const total = 20;
          const count = Math.max(0, Math.min(limit, total - offset));
          return jsonResponse({
            type: "FeatureCollection",
            features: geoJsonFeatures(count, offset + 1),
            numberMatched: total,
            numberReturned: count,
          });
        });

        const page1 = await source.query({ pagination: { offset: 0, limit: 10 } });
        expect(page1.exceededTransferLimit).toBe(true);

        const page2ExactBoundary = await source.query({ pagination: { offset: 10, limit: 10 } });
        expect(page2ExactBoundary.features).toHaveLength(10);
        expect(page2ExactBoundary.exceededTransferLimit).toBe(false);
      });

      it("uses rel=next links when numberMatched is omitted (present vs absent, including exact boundary)", async () => {
        const source = createSource((url) => {
          const offset = Number(url.searchParams.get("offset") ?? "0");
          const limit = Number(url.searchParams.get("limit") ?? "5");
          const isFirst = offset === 0;
          return jsonResponse({
            type: "FeatureCollection",
            features: geoJsonFeatures(limit, offset + 1),
            links: isFirst
              ? [
                  { rel: "self", href: url.toString() },
                  { rel: "next", href: `${url.origin}${url.pathname}?offset=${offset + limit}&limit=${limit}` },
                ]
              : [{ rel: "self", href: url.toString() }],
          });
        });

        const withNext = await source.query({ pagination: { offset: 0, limit: 5 } });
        expect(withNext.exceededTransferLimit).toBe(true);

        const withoutNextExactBoundary = await source.query({ pagination: { offset: 5, limit: 5 } });
        expect(withoutNextExactBoundary.features).toHaveLength(5);
        expect(withoutNextExactBoundary.exceededTransferLimit).toBe(false);
      });

      it("falls back to page-size comparison when both numberMatched and links are omitted, terminating cleanly on exact boundary", async () => {
        const total = 10;
        const source = createSource((url) => {
          const offset = Number(url.searchParams.get("offset") ?? "0");
          const limit = Number(url.searchParams.get("limit") ?? "5");
          const count = Math.max(0, Math.min(limit, total - offset));
          return jsonResponse({
            type: "FeatureCollection",
            features: geoJsonFeatures(count, offset + 1),
          });
        });

        const collected: number[] = [];
        let offset = 0;
        const limit = 5;
        let iterations = 0;
        while (iterations < 10) {
          iterations += 1;
          const page = await source.query({ pagination: { offset, limit } });
          collected.push(page.features.length);
          if (!page.exceededTransferLimit) break;
          offset += page.features.length;
        }

        // Exact boundary (10 items, limit 5): page 1 (5), page 2 (5), page 3 (0 -> exceededTransferLimit=false).
        expect(collected).toEqual([5, 5, 0]);
        expect(iterations).toBe(3);
      });
    });
  }
});

describe("Defect #2: explainQuery vs executeQueryPlan / source.query parity for OGC API Features", () => {
  function createHarness(capabilityNames: readonly ("query" | "queryAggregate")[] = ["query"]) {
    const observedUrls: URL[] = [];
    const descriptor: SourceDescriptor = {
      id: "parcels",
      protocol: "ogc-features",
      locator: { url: "https://features.example.test", collectionId: "parcels", geometryName: "geom" },
      capabilities: capabilities(capabilityNames),
      schema: { primaryKey: "id" },
    };
    const makeClient = () =>
      new HonuaClient({
        baseUrl: descriptor.locator.url,
        fetchFn: vi.fn(async (input) => {
          const url = new URL(String(input));
          observedUrls.push(url);
          return jsonResponse({
            type: "FeatureCollection",
            features: geoJsonFeatures(4),
            numberMatched: 4,
            links: [{ rel: "self", href: url.toString() }],
          });
        }),
      });
    const source = createDataset({
      id: "ds",
      client: makeClient(),
      capabilityPolicy: "degraded",
      skipCompatibilityCheck: true,
      sources: [descriptor],
    }).source<ItemAttrs>("parcels")!;
    return { descriptor, source, observedUrls };
  }

  function expectedSearchParams(compiled: OgcApiFeaturesCompiledQueryV1): Record<string, string> {
    const wire = ogcItemsRequestFromCompiled(compiled);
    const params = new URLSearchParams({ f: "json" });
    if (wire.limit !== undefined) params.set("limit", String(wire.limit));
    if (wire.offset !== undefined) params.set("offset", String(wire.offset));
    if (wire.bbox !== undefined) params.set("bbox", wire.bbox);
    if (wire.datetime !== undefined) params.set("datetime", wire.datetime);
    if (wire.filter !== undefined) params.set("filter", wire.filter);
    if (wire.filterLang !== undefined) params.set("filter-lang", wire.filterLang);
    if (wire.ids !== undefined) {
      params.set("ids", Array.isArray(wire.ids) ? wire.ids.join(",") : String(wire.ids));
    }
    if (wire.properties !== undefined) {
      params.set("properties", Array.isArray(wire.properties) ? wire.properties.join(",") : String(wire.properties));
    }
    if (wire.sortby !== undefined) params.set("sortby", wire.sortby);
    if (wire.crs !== undefined) params.set("crs", wire.crs);
    return Object.fromEntries([...params.entries()].sort(([a], [b]) => a.localeCompare(b)));
  }

  function actualSearchParams(url: URL): Record<string, string> {
    return Object.fromEntries([...url.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b)));
  }

  it("matches the exact HTTP request across explainQuery, executeQueryPlan, and source.query (including ids, filter, bbox, sort, limit, offset)", async () => {
    const { descriptor, source, observedUrls } = createHarness();
    const request: Query<ItemAttrs> = {
      where: "district = 'central'",
      filter: queryFilter.gt("acres", 2),
      ids: ["item-1", "item-3"],
      fields: ["id", "district", "acres"],
      orderBy: [{ field: "acres", direction: "desc" }],
      spatialFilter: envelope(-158.0, 21.0, -157.5, 21.6),
      crs: "http://www.opengis.net/def/crs/OGC/1.3/CRS84",
      pagination: { offset: 5, limit: 10 },
    };

    const plan = explainQuery({ descriptor, query: request });
    const compiled =
      plan.steps[0]?.engine === "remote" ? (plan.steps[0].compiled as OgcApiFeaturesCompiledQueryV1) : undefined;
    expect(compiled).toBeDefined();
    expect(compiled?.ids).toEqual(["item-1", "item-3"]);

    await executeQueryPlan(plan, source);
    await source.query(request);

    expect(observedUrls).toHaveLength(2);
    expect(actualSearchParams(observedUrls[0]!)).toEqual(expectedSearchParams(compiled!));
    expect(actualSearchParams(observedUrls[1]!)).toEqual(expectedSearchParams(compiled!));
  });

  it("agrees on includeGeometry: false between explainQuery, executeQueryPlan, and source.query", async () => {
    const { descriptor, source, observedUrls } = createHarness();
    const request: Query<ItemAttrs> = {
      where: "district = 'central'",
      fields: ["id", "district"],
      includeGeometry: false,
      pagination: { offset: 0, limit: 5 },
    };

    const plan = explainQuery({ descriptor, query: request });
    const compiled =
      plan.steps[0]?.engine === "remote" ? (plan.steps[0].compiled as OgcApiFeaturesCompiledQueryV1) : undefined;
    expect(compiled).toBeDefined();

    const plannedExec = await executeQueryPlan(plan, source);
    const directExec = await source.query(request);

    expect(observedUrls).toHaveLength(2);
    expect(actualSearchParams(observedUrls[0]!)).toEqual(expectedSearchParams(compiled!));
    expect(actualSearchParams(observedUrls[1]!)).toEqual(expectedSearchParams(compiled!));
    expect(plannedExec.result.features.every((f) => f.geometry === null)).toBe(true);
    expect(directExec.features.every((f) => f.geometry === null)).toBe(true);
  });

  it("agrees on bounded-local aggregation HTTP request between explainQuery and executeQueryPlan", async () => {
    const { descriptor, source, observedUrls } = createHarness(["query", "queryAggregate"]);
    const plan = explainQuery({
      descriptor,
      capabilityPolicy: "degraded",
      fallback: { mode: "bounded-local", maxRows: 25 },
      query: {
        where: "acres >= 5",
        aggregation: {
          groupBy: ["district"],
          metrics: [{ fn: "sum", field: "acres", alias: "total_acres" }],
        },
      },
    });
    const compiled =
      plan.steps[0]?.engine === "remote" ? (plan.steps[0].compiled as OgcApiFeaturesCompiledQueryV1) : undefined;
    expect(compiled).toBeDefined();

    const execution = await executeQueryPlan(plan, source, { capabilityPolicy: "degraded" } as never);
    expect(observedUrls).toHaveLength(1);
    expect(actualSearchParams(observedUrls[0]!)).toEqual(expectedSearchParams(compiled!));
    expect(execution.result.aggregateRows).toEqual([
      { district: "central", total_acres: 20 },
      { district: "windward", total_acres: 30 },
    ]);
  });
});

describe("Defect #3: finite default ceilings and explicit caller overrides on multi-page queries and byte reads", () => {
  it("bounds queryAll, queryExtent, and queryObjectIds to finite DEFAULT_SOURCE_MAX_PAGES by default and honors pagination.maxPages override", async () => {
    expect(DEFAULT_SOURCE_MAX_PAGES).toBe(1_000);
    expect(Number.isSafeInteger(DEFAULT_SOURCE_MAX_PAGES)).toBe(true);
    expect(DEFAULT_SOURCE_MAX_PAGES).toBeLessThan(Number.MAX_SAFE_INTEGER);

    let pageRequests = 0;
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: vi.fn(async (input) => {
        const url = new URL(String(input));
        pageRequests += 1;
        const offset = Number(url.searchParams.get("offset") ?? "0");
        return jsonResponse({
          type: "FeatureCollection",
          features: geoJsonFeatures(2, pageRequests * 10),
          links: [{ rel: "next", href: `${url.origin}${url.pathname}?offset=${offset + 2}&limit=2` }],
        });
      }),
    });
    const source = createDataset({
      id: "bounded-ds",
      client,
      capabilityPolicy: "degraded",
      skipCompatibilityCheck: true,
      sources: [
        {
          id: "items",
          protocol: "ogc-features",
          locator: { url: "https://example.test", collectionId: "items" },
          capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-features"],
        },
      ],
    }).source<ItemAttrs>("items")!;

    pageRequests = 0;
    const allBounded = await source.queryAll({ pagination: { maxPages: 3 } });
    expect(pageRequests).toBe(3);
    expect(allBounded.features).toHaveLength(6);

    pageRequests = 0;
    const extentBounded = await source.queryExtent({ where: "1=1", pagination: { maxPages: 2 } });
    expect(pageRequests).toBe(2);
    expect(extentBounded.count).toBe(4);

    pageRequests = 0;
    const idsBounded = await source.queryObjectIds({ pagination: { maxPages: 4 } });
    expect(pageRequests).toBe(4);
    expect(idsBounded).toHaveLength(8);

    const spy = vi.spyOn(HonuaOgcFeatureCollection.prototype, "itemsAll").mockResolvedValue([]);
    await source.queryAll();
    expect((spy.mock.calls[0]?.[0] as { maxPages?: number } | undefined)?.maxPages).toBe(DEFAULT_SOURCE_MAX_PAGES);
    spy.mockRestore();

    await expect(source.queryAll({ pagination: { maxPages: 0 } })).rejects.toThrow(RangeError);
  });

  it("enforces finite DEFAULT_MAX_RESPONSE_BYTES on requestBytes and allows explicit maxResponseBytes override", async () => {
    expect(DEFAULT_MAX_RESPONSE_BYTES).toBe(64 * 1024 * 1024);
    expect(DEFAULT_MAX_RESPONSE_BYTES).toBeLessThan(Number.MAX_SAFE_INTEGER);

    const payload = new Uint8Array(2_048);
    payload.fill(0x2a);
    const transport = createProtocolTransport({
      baseUrl: "https://example.test",
      retry: false,
      fetchFn: vi.fn(async (input) => {
        const url = new URL(String(input));
        if (url.pathname === "/oversized-default") {
          return new Response(new Uint8Array(16), {
            status: 200,
            headers: {
              "content-type": "application/octet-stream",
              "content-length": String(DEFAULT_MAX_RESPONSE_BYTES + 1),
            },
          });
        }
        return new Response(payload, {
          status: 200,
          headers: { "content-type": "application/octet-stream" },
        });
      }),
    });

    await expect(
      transport.requestBytes("GET", "/oversized-default", "application/octet-stream"),
    ).rejects.toBeInstanceOf(ResponseBodyLimitError);

    await expect(
      transport.requestBytes("GET", "/small", "application/octet-stream", undefined, undefined, {
        maxResponseBytes: 1_024,
      }),
    ).rejects.toBeInstanceOf(ResponseBodyLimitError);

    const allowed = await transport.requestBytes("GET", "/small", "application/octet-stream", undefined, undefined, {
      maxResponseBytes: 4_096,
    });
    expect(allowed.bytes.byteLength).toBe(2_048);
  });
});

describe("Defect #5: HTTP 408 Request Timeout retryability alignment across errors.ts and request-pipeline.ts", () => {
  it("retries HTTP 408 responses in HonuaHttpTransport and marks terminal 408 HonuaHttpError retryable", async () => {
    let attempts = 0;
    const transport = createProtocolTransport({
      baseUrl: "https://example.test",
      retry: { maxRetries: 2, baseDelayMs: 1, maxDelayMs: 5 },
      fetchFn: vi.fn(async () => {
        attempts += 1;
        if (attempts < 3) {
          return new Response(JSON.stringify({ message: "Request Timeout" }), {
            status: 408,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }),
    });

    const body = await transport.requestJson<{ ok: boolean }>("GET", "/items");
    expect(body).toEqual({ ok: true });
    expect(attempts).toBe(3);

    const terminalError = new HonuaHttpError(408, "Request Timeout", undefined);
    expect(terminalError.retryable).toBe(true);
  });
});

describe("Canonical core guards: isRecord, isPlainRecord, throwIfAborted, and throwIfDiscoveryAborted", () => {
  it("narrows non-null, non-array object records and distinguishes plain objects", () => {
    expect(isRecord({ a: 1 })).toBe(true);
    expect(isRecord(Object.create(null))).toBe(true);
    expect(isRecord(new Date())).toBe(true);
    expect(isRecord(null)).toBe(false);
    expect(isRecord(undefined)).toBe(false);
    expect(isRecord([1, 2, 3])).toBe(false);
    expect(isRecord("text")).toBe(false);

    expect(isPlainRecord({ a: 1 })).toBe(true);
    expect(isPlainRecord(Object.create(null))).toBe(true);
    expect(isPlainRecord(new Date())).toBe(false);
    expect(isPlainRecord([1, 2, 3])).toBe(false);
  });

  it("throws HonuaAbortError when signal is aborted and no-ops otherwise", () => {
    const active = new AbortController();
    expect(() => throwIfAborted(undefined)).not.toThrow();
    expect(() => throwIfAborted(active.signal)).not.toThrow();
    expect(() => throwIfDiscoveryAborted(active.signal)).not.toThrow();

    const aborted = new AbortController();
    aborted.abort(new Error("cancelled"));
    expect(() => throwIfAborted(aborted.signal)).toThrow(HonuaAbortError);
    expect(() => throwIfAborted(aborted.signal, "Custom abort message")).toThrow("Custom abort message");
    expect(() => throwIfDiscoveryAborted(aborted.signal)).toThrow("Connection discovery was aborted.");
  });
});
