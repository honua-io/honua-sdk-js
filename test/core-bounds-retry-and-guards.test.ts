import { describe, expect, it, vi } from "vitest";

import { createDataset } from "../src/contract/source.js";
import { DEFAULT_SOURCE_MAX_PAGES } from "../src/contract/sources/query-helpers.js";
import { PROTOCOL_DEFAULT_CAPABILITIES } from "../src/contract/types.js";
import { HonuaClient } from "../src/core/client.js";
import { HonuaAbortError, HonuaHttpError } from "../src/core/errors.js";
import { DEFAULT_MAX_RESPONSE_BYTES } from "../src/core/http-transport-interceptors.js";
import { createProtocolTransport } from "../src/core/http-transport.js";
import { isPlainRecord, isRecord, throwIfAborted, throwIfDiscoveryAborted } from "../src/core/internal-guards.js";
import { HonuaPageLimitError } from "../src/core/page-limit.js";
import { ResponseBodyLimitError } from "../src/core/response-body.js";
import { HonuaOgcFeatureCollection } from "../src/core/surfaces.js";

function endlessTwoFeaturePage(url: URL, pageNumber: number): Response {
  const offset = Number(url.searchParams.get("offset") ?? "0");
  const features = [1, 2].map((n) => ({
    type: "Feature" as const,
    id: `item-${pageNumber * 10 + n}`,
    geometry: { type: "Point" as const, coordinates: [-157.8, 21.3] },
    properties: { id: pageNumber * 10 + n },
  }));
  return new Response(
    JSON.stringify({
      type: "FeatureCollection",
      features,
      links: [{ rel: "next", href: `${url.origin}${url.pathname}?offset=${offset + 2}&limit=2` }],
    }),
    { status: 200, headers: { "content-type": "application/geo+json" } },
  );
}

function createInfiniteOgcSource() {
  let pageRequests = 0;
  const client = new HonuaClient({
    baseUrl: "https://example.test",
    fetchFn: vi.fn(async (input) => {
      pageRequests += 1;
      return endlessTwoFeaturePage(new URL(String(input)), pageRequests);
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
  }).source<{ id?: number }>("items")!;
  return {
    source,
    getPageRequests: () => pageRequests,
    resetPageRequests: () => {
      pageRequests = 0;
    },
  };
}

function createBoundedByteTransport() {
  const payload = new Uint8Array(2_048).fill(0x2a);
  return createProtocolTransport({
    baseUrl: "https://example.test",
    retry: false,
    fetchFn: vi.fn(async (input) => {
      const url = new URL(String(input));
      if (url.pathname === "/oversized-json") {
        return new Response("{}", {
          status: 200,
          headers: { "content-type": "application/json", "content-length": String(DEFAULT_MAX_RESPONSE_BYTES + 1) },
        });
      }
      if (url.pathname === "/oversized-default") {
        return new Response(new Uint8Array(16), {
          status: 200,
          headers: {
            "content-type": "application/octet-stream",
            "content-length": String(DEFAULT_MAX_RESPONSE_BYTES + 1),
          },
        });
      }
      return new Response(payload, { status: 200, headers: { "content-type": "application/octet-stream" } });
    }),
  });
}

describe("finite default ceilings and caller overrides", () => {
  it("applies finite DEFAULT_SOURCE_MAX_PAGES and honors pagination.maxPages across queryAll/Extent/ObjectIds", async () => {
    expect(DEFAULT_SOURCE_MAX_PAGES).toBe(1_000);
    const { source, getPageRequests, resetPageRequests } = createInfiniteOgcSource();

    await expect(source.queryAll({ pagination: { maxPages: 3 } })).rejects.toBeInstanceOf(HonuaPageLimitError);
    expect(getPageRequests()).toBe(3);

    resetPageRequests();
    await expect(source.queryExtent({ where: "1=1", pagination: { maxPages: 2 } })).rejects.toBeInstanceOf(
      HonuaPageLimitError,
    );
    expect(getPageRequests()).toBe(2);

    resetPageRequests();
    await expect(source.queryObjectIds({ pagination: { maxPages: 4 } })).rejects.toBeInstanceOf(HonuaPageLimitError);
    expect(getPageRequests()).toBe(4);

    await expect(source.queryAll({ pagination: { maxPages: 0 } })).rejects.toThrow(RangeError);
  });
});

describe("finite default ceilings when callers omit overrides", () => {
  it("defaults omitted pagination.maxPages to DEFAULT_SOURCE_MAX_PAGES", async () => {
    const { source } = createInfiniteOgcSource();
    const spy = vi
      .spyOn(HonuaOgcFeatureCollection.prototype, "items")
      .mockResolvedValue({ type: "FeatureCollection", features: [] });
    await source.queryAll();
    expect((spy.mock.calls[0]?.[0] as { maxPages?: number } | undefined)?.maxPages).toBe(DEFAULT_SOURCE_MAX_PAGES);
    spy.mockRestore();
  });

  it("enforces DEFAULT_MAX_RESPONSE_BYTES on requestBytes and honors explicit maxResponseBytes", async () => {
    expect(DEFAULT_MAX_RESPONSE_BYTES).toBe(64 * 1024 * 1024);
    const transport = createBoundedByteTransport();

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

describe("default JSON byte ceiling", () => {
  it("bounds requestJson bodies even when the caller passes no abort signal", async () => {
    const transport = createBoundedByteTransport();
    await expect(transport.requestJson("GET", "/oversized-json")).rejects.toBeInstanceOf(ResponseBodyLimitError);
  });
});

describe("HTTP 408 retryability and canonical internal guards", () => {
  it("retries HTTP 408 responses in HonuaHttpTransport and marks 408 HonuaHttpError retryable", async () => {
    let attempts = 0;
    const transport = createProtocolTransport({
      baseUrl: "https://example.test",
      retry: { maxRetries: 2, baseDelayMs: 1, maxDelayMs: 5 },
      fetchFn: vi.fn(async () => {
        attempts += 1;
        const status = attempts < 3 ? 408 : 200;
        return new Response(JSON.stringify({ ok: status === 200 }), {
          status,
          headers: { "content-type": "application/json" },
        });
      }),
    });

    await expect(transport.requestJson<{ ok: boolean }>("GET", "/items")).resolves.toEqual({ ok: true });
    expect(attempts).toBe(3);
    expect(new HonuaHttpError(408, "Request Timeout", undefined).retryable).toBe(true);
  });

  it("validates isRecord, isPlainRecord, throwIfAborted, and throwIfDiscoveryAborted", () => {
    expect(isRecord({ a: 1 })).toBe(true);
    expect(isRecord(new Date())).toBe(true);
    expect(isRecord(null)).toBe(false);
    expect(isRecord([1, 2])).toBe(false);
    expect(isPlainRecord({ a: 1 })).toBe(true);
    expect(isPlainRecord(Object.create(null))).toBe(true);
    expect(isPlainRecord(new Date())).toBe(false);

    const aborted = new AbortController();
    aborted.abort(new Error("cancelled"));
    expect(() => throwIfAborted(undefined)).not.toThrow();
    expect(() => throwIfAborted(aborted.signal)).toThrow(HonuaAbortError);
    expect(() => throwIfDiscoveryAborted(aborted.signal)).toThrow("Connection discovery was aborted.");
  });
});
