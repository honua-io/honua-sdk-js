import { describe, expect, it, vi } from "vitest";

import { queryFilter } from "../src/contract/query-filter.js";
import { createDataset } from "../src/contract/source.js";
import {
  PROTOCOL_DEFAULT_CAPABILITIES,
  type Query,
  type SourceDescriptor,
  capabilities,
} from "../src/contract/types.js";
import { HonuaClient } from "../src/core/client.js";
import { envelope } from "../src/core/spatial-filter.js";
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

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/geo+json" },
  });
}

interface PagingTarget {
  readonly name: "ogc-features" | "stac" | "ogc-records";
  readonly descriptor: SourceDescriptor;
  readonly pathname: string;
}

const PAGING_TARGETS: readonly PagingTarget[] = [
  {
    name: "ogc-features",
    descriptor: {
      id: "items-source",
      protocol: "ogc-features",
      locator: { url: "https://example.test", collectionId: "items" },
      capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-features"],
    },
    pathname: "/ogc/features/collections/items/items",
  },
  {
    name: "stac",
    descriptor: {
      id: "items-source",
      protocol: "stac",
      locator: { url: "https://example.test", collectionId: "items" },
      capabilities: PROTOCOL_DEFAULT_CAPABILITIES.stac,
    },
    pathname: "/stac/search",
  },
  {
    name: "ogc-records",
    descriptor: {
      id: "items-source",
      protocol: "ogc-records",
      locator: { url: "https://example.test", collectionId: "items" },
      capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-records"],
    },
    pathname: "/ogc/records/collections/items/items",
  },
];

function createPagingSource(target: PagingTarget, respond: (url: URL) => Response) {
  const client = new HonuaClient({
    baseUrl: "https://example.test",
    fetchFn: vi.fn(async (input) => {
      const url = new URL(String(input));
      return url.pathname === target.pathname ? respond(url) : jsonResponse({ links: [] });
    }),
  });
  return createDataset({
    id: "test-ds",
    client,
    skipCompatibilityCheck: true,
    sources: [target.descriptor],
  }).source<ItemAttrs>("items-source")!;
}

async function verifyMatchedPaging(target: PagingTarget, total: number): Promise<void> {
  const source = createPagingSource(target, (url) => {
    const offset = Number(url.searchParams.get("offset") ?? "0");
    const limit = Number(url.searchParams.get("limit") ?? "10");
    const count = Math.max(0, Math.min(limit, total - offset));
    return jsonResponse({
      type: "FeatureCollection",
      features: geoJsonFeatures(count, offset + 1),
      numberMatched: total,
      numberReturned: count,
    });
  });
  const first = await source.query({ pagination: { offset: 0, limit: 10 } });
  expect(first.exceededTransferLimit).toBe(true);
  const lastOffset = total === 25 ? 20 : 10;
  const last = await source.query({ pagination: { offset: lastOffset, limit: 10 } });
  expect(last.exceededTransferLimit).toBe(false);
}

async function verifyNextLinkPaging(target: PagingTarget): Promise<void> {
  const source = createPagingSource(target, (url) => {
    const offset = Number(url.searchParams.get("offset") ?? "0");
    const limit = Number(url.searchParams.get("limit") ?? "5");
    const links =
      offset === 0
        ? [
            { rel: "self", href: url.toString() },
            { rel: "next", href: `${url.origin}${url.pathname}?offset=${offset + limit}&limit=${limit}` },
          ]
        : [{ rel: "self", href: url.toString() }];
    return jsonResponse({ type: "FeatureCollection", features: geoJsonFeatures(limit, offset + 1), links });
  });
  const page1 = await source.query({ pagination: { offset: 0, limit: 5 } });
  const page2 = await source.query({ pagination: { offset: 5, limit: 5 } });
  expect(page1.exceededTransferLimit).toBe(true);
  expect(page2.exceededTransferLimit).toBe(false);
}

async function verifyPageSizeFallback(target: PagingTarget): Promise<void> {
  const source = createPagingSource(target, (url) => {
    const offset = Number(url.searchParams.get("offset") ?? "0");
    const limit = Number(url.searchParams.get("limit") ?? "5");
    const count = Math.max(0, Math.min(limit, 10 - offset));
    return jsonResponse({ type: "FeatureCollection", features: geoJsonFeatures(count, offset + 1) });
  });
  const sizes: number[] = [];
  for (let offset = 0, step = 0; step < 10; step += 1) {
    const page = await source.query({ pagination: { offset, limit: 5 } });
    sizes.push(page.features.length);
    if (!page.exceededTransferLimit) break;
    offset += page.features.length;
  }
  expect(sizes).toEqual([5, 5, 0]);
}

describe("collection pagination exceededTransferLimit accuracy", () => {
  it.each(PAGING_TARGETS)("handles numberMatched with partial and exact-boundary last pages ($name)", async (t) => {
    await verifyMatchedPaging(t, 25);
    await verifyMatchedPaging(t, 20);
  });

  it.each(PAGING_TARGETS)("handles rel=next link presence and absence without numberMatched ($name)", async (t) => {
    await verifyNextLinkPaging(t);
  });

  it.each(PAGING_TARGETS)("falls back to page size without links or numberMatched ($name)", async (t) => {
    await verifyPageSizeFallback(t);
  });
});

function createOgcParityHarness(capabilityNames: readonly ("query" | "queryAggregate")[] = ["query"]) {
  const observedUrls: URL[] = [];
  const descriptor: SourceDescriptor = {
    id: "parcels",
    protocol: "ogc-features",
    locator: { url: "https://features.example.test", collectionId: "parcels", geometryName: "geom" },
    capabilities: capabilities(capabilityNames),
    schema: { primaryKey: "id" },
  };
  const client = new HonuaClient({
    baseUrl: descriptor.locator.url,
    fetchFn: vi.fn(async (input) => {
      const url = new URL(String(input));
      observedUrls.push(url);
      return jsonResponse({ type: "FeatureCollection", features: geoJsonFeatures(4), numberMatched: 4 });
    }),
  });
  const source = createDataset({
    id: "ds",
    client,
    capabilityPolicy: "degraded",
    skipCompatibilityCheck: true,
    sources: [descriptor],
  }).source<ItemAttrs>("parcels")!;
  return { descriptor, source, observedUrls };
}

function toSortedParams(entries: Iterable<[string, string]>): Record<string, string> {
  return Object.fromEntries([...entries].sort(([a], [b]) => a.localeCompare(b)));
}

function expectedOgcSearchParams(compiled: OgcApiFeaturesCompiledQueryV1): Record<string, string> {
  const wire = ogcItemsRequestFromCompiled(compiled);
  const entries: Array<[string, string]> = [["f", "json"]];
  const pairs: ReadonlyArray<readonly [string, unknown]> = [
    ["limit", wire.limit],
    ["offset", wire.offset],
    ["bbox", wire.bbox],
    ["datetime", wire.datetime],
    ["filter", wire.filter],
    ["filter-lang", wire.filterLang],
    ["ids", Array.isArray(wire.ids) ? wire.ids.join(",") : wire.ids],
    ["properties", Array.isArray(wire.properties) ? wire.properties.join(",") : wire.properties],
    ["sortby", wire.sortby],
    ["crs", wire.crs],
  ];
  for (const [key, value] of pairs) {
    if (value !== undefined) entries.push([key, String(value)]);
  }
  return toSortedParams(entries);
}

describe("OGC API Features explainQuery vs execution parity", () => {
  it("sends the exact compiled request in both executeQueryPlan and source.query", async () => {
    const { descriptor, source, observedUrls } = createOgcParityHarness();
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
    const compiled = (plan.steps[0] as { compiled: OgcApiFeaturesCompiledQueryV1 }).compiled;
    await executeQueryPlan(plan, source);
    await source.query(request);
    expect(toSortedParams(observedUrls[0]!.searchParams.entries())).toEqual(expectedOgcSearchParams(compiled));
    expect(toSortedParams(observedUrls[1]!.searchParams.entries())).toEqual(expectedOgcSearchParams(compiled));
  });

  it("agrees on includeGeometry: false wire parameters and suppresses result geometry", async () => {
    const { descriptor, source, observedUrls } = createOgcParityHarness();
    const request: Query<ItemAttrs> = { fields: ["id"], includeGeometry: false, pagination: { offset: 0, limit: 5 } };
    const plan = explainQuery({ descriptor, query: request });
    const compiled = (plan.steps[0] as { compiled: OgcApiFeaturesCompiledQueryV1 }).compiled;
    const planned = await executeQueryPlan(plan, source);
    const direct = await source.query(request);
    expect(toSortedParams(observedUrls[0]!.searchParams.entries())).toEqual(expectedOgcSearchParams(compiled));
    expect(toSortedParams(observedUrls[1]!.searchParams.entries())).toEqual(expectedOgcSearchParams(compiled));
    expect(planned.result.features.every((f) => f.geometry === null)).toBe(true);
    expect(direct.features.every((f) => f.geometry === null)).toBe(true);
  });
});

describe("OGC API Features explainQuery vs execution aggregation parity", () => {
  it("agrees on bounded-local aggregation HTTP request between explainQuery and executeQueryPlan", async () => {
    const { descriptor, source, observedUrls } = createOgcParityHarness(["query", "queryAggregate"]);
    const plan = explainQuery({
      descriptor,
      capabilityPolicy: "degraded",
      fallback: { mode: "bounded-local", maxRows: 25 },
      query: {
        where: "acres >= 5",
        aggregation: { groupBy: ["district"], metrics: [{ fn: "sum", field: "acres", alias: "total_acres" }] },
      },
    });
    const compiled = (plan.steps[0] as { compiled: OgcApiFeaturesCompiledQueryV1 }).compiled;
    const execution = await executeQueryPlan(plan, source, { capabilityPolicy: "degraded" } as never);
    expect(toSortedParams(observedUrls[0]!.searchParams.entries())).toEqual(expectedOgcSearchParams(compiled));
    expect(execution.result.aggregateRows).toEqual([
      { district: "central", total_acres: 20 },
      { district: "windward", total_acres: 30 },
    ]);
  });
});
