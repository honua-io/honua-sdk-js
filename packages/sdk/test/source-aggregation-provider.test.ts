import {
  HonuaAbortError,
  HonuaAuthError,
  HonuaCapabilityNotSupportedError,
  type HonuaQuery,
  HonuaRateLimitError,
  type HonuaSource,
  type QueryResult,
  createHonua,
  filter,
} from "@honua/sdk";
import { createSourceAggregationProvider } from "@honua/sdk/analytics";
import { queryAll } from "@honua/sdk/query";
import type { WidgetAggregationProvider } from "@honua/ui";
import type { BBox, Feature, Geometry, Polygon } from "geojson";
import { describe, expect, it, vi } from "vitest";
import { openPointLayer } from "./support/point-layer.js";

type SourceProtocol = HonuaSource["protocol"];

interface SampleProps extends Record<string, unknown> {
  readonly id: number;
  readonly zone: string;
  readonly value: number;
  readonly recordedAt: string;
  readonly name: string;
}

const makeFeature = (props: SampleProps): Feature<Geometry, SampleProps> => ({
  type: "Feature",
  id: props.id,
  geometry: { type: "Point", coordinates: [-157.86 + props.id * 0.01, 21.29 + props.id * 0.01] },
  properties: props,
});

const SAMPLE_FEATURES: Feature<Geometry, SampleProps>[] = [
  makeFeature({ id: 1, zone: "North", value: 10, recordedAt: "2025-01-01T00:00:00Z", name: "Alpha" }),
  makeFeature({ id: 2, zone: "North", value: 30, recordedAt: "2025-01-02T00:00:00Z", name: "Beta" }),
  makeFeature({ id: 3, zone: "South", value: 20, recordedAt: "2025-01-03T00:00:00Z", name: "Gamma" }),
  makeFeature({ id: 4, zone: "South", value: 40, recordedAt: "2025-01-04T00:00:00Z", name: "Delta" }),
  makeFeature({ id: 5, zone: "", value: 50, recordedAt: "2025-01-05T00:00:00Z", name: "Alpine" }),
];

const STUDY_POLYGON: Polygon = {
  type: "Polygon",
  coordinates: [
    [
      [-157.9, 21.2],
      [-157.8, 21.2],
      [-157.8, 21.4],
      [-157.9, 21.4],
      [-157.9, 21.2],
    ],
  ],
};

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function makeQueryResult<P extends Record<string, unknown>>(
  features: Feature<Geometry, P>[],
  protocol: SourceProtocol,
  extra?: { readonly truncated?: boolean; readonly nextOffset?: number },
): QueryResult<P> {
  const truncated = extra?.truncated ?? false;
  return {
    type: "FeatureCollection",
    features,
    truncated,
    ...(extra?.nextOffset !== undefined && { nextOffset: extra.nextOffset }),
    receipt: {
      sourceId: "test-layer",
      protocol,
      durationMs: 1,
      featureCount: features.length,
      truncated,
      pushdown: [],
      timestamp: "2025-01-01T00:00:00Z",
    },
  };
}

function createSpySource(
  config: {
    readonly protocol?: SourceProtocol;
    readonly url?: string;
    readonly features?: Feature<Geometry, SampleProps>[];
    readonly countValue?: number;
    readonly fetch?: typeof globalThis.fetch;
  } = {},
) {
  const protocol = config.protocol ?? "geoservices";
  const features = config.features ?? SAMPLE_FEATURES;
  const query = vi.fn(async (request: HonuaQuery = {}, _opts?: { readonly signal?: AbortSignal }) => {
    const { offset = 0, limit = features.length } = request;
    const nextOffset = offset + limit;
    const more = nextOffset < features.length ? { truncated: true, nextOffset } : {};
    return makeQueryResult(features.slice(offset, nextOffset), protocol, more);
  });
  const count = vi.fn(
    async (_q?: HonuaQuery, _opts?: { readonly signal?: AbortSignal }) => config.countValue ?? features.length,
  );
  const url = config.url ?? "https://api.honua.io/rest/services/parcels/FeatureServer/0";
  const client = createHonua({ baseUrl: "https://api.honua.io", retries: 0, fetch: config.fetch });
  const opened = client.layer<SampleProps>("parcels", 0, { protocol: "geoservices" });
  const source: HonuaSource<SampleProps> = Object.assign(opened, { id: "test-layer", protocol, url, query, count });
  return { source, query, count };
}

it("createSourceAggregationProvider is structurally assignable to @honua/ui WidgetAggregationProvider with zero casts", async () => {
  const { source } = createSpySource({ countValue: 3 });
  const provider = createSourceAggregationProvider(source);
  const uiProvider: WidgetAggregationProvider = provider;
  expect(typeof uiProvider.aggregate).toBe("function");
  expect(typeof uiProvider.queryPage).toBe("function");
  const page = await uiProvider.queryPage?.({ offset: 0, limit: 2, filters: filter.eq("zone", "North"), extent: null });
  expect(page?.features).toHaveLength(2);
  expect(page?.totalCount).toBe(3);
});

it("pushes count aggregations directly to source.count() with composed filters, extent, and intersects", async () => {
  const { source, query, count } = createSpySource({ countValue: 42_500 });
  const provider = createSourceAggregationProvider(source);
  const result = await provider.aggregate({
    kind: "count",
    filters: [filter.eq("zone", "North"), filter.gte("value", 10)],
    extent: [-158, 21, -157, 22],
    spatialFilters: [STUDY_POLYGON],
  });
  expect(result).toEqual({ value: 42_500, count: 42_500, totalCount: 42_500 });
  expect(query).not.toHaveBeenCalled();
  expect(count).toHaveBeenCalledTimes(1);
  expect(count.mock.calls[0][0]).toEqual({
    filter: filter.and(filter.eq("zone", "North"), filter.gte("value", 10)),
    bbox: [-158, 21, -157, 22],
    intersects: STUDY_POLYGON,
  });
});

it("pushes scalar GeoServices statistics via outStatistics with 0 feature transfer", async () => {
  const urls: string[] = [];
  const mockFetch: typeof globalThis.fetch = async (input) => {
    urls.push(String(input));
    return makeJsonResponse({ features: [{ attributes: { STAT_VALUE: 1_250_000, STAT_COUNT: 50_000 } }] });
  };
  const { source, query } = createSpySource({ fetch: mockFetch });
  const provider = createSourceAggregationProvider(source);
  const result = await provider.aggregate({
    kind: "sum",
    field: "value",
    filters: [filter.eq("zone", "North")],
    extent: [-158, 21, -157, 22],
  });
  expect(result).toEqual({ value: 1_250_000, count: 50_000, totalCount: 50_000 });
  expect(query).not.toHaveBeenCalled();
  const params = new URL(urls[0]).searchParams;
  expect(params.get("f")).toBe("json");
  expect(params.get("returnGeometry")).toBe("false");
  expect(params.get("where")).toBe("\"zone\" = 'North'");
  expect(JSON.parse(params.get("outStatistics") ?? "[]")).toEqual([
    { statisticType: "sum", onStatisticField: "value", outStatisticFieldName: "stat_value" },
    { statisticType: "count", onStatisticField: "value", outStatisticFieldName: "stat_count" },
  ]);
  expect(JSON.parse(params.get("geometry") ?? "{}")).toMatchObject({ xmin: -158, ymin: 21, xmax: -157, ymax: 22 });
});

it("pushes GeoServices groupBy statistics via groupByFieldsForStatistics and sorts descending", async () => {
  const urls: string[] = [];
  const mockFetch: typeof globalThis.fetch = async (input) => {
    urls.push(String(input));
    return makeJsonResponse({
      features: [
        { attributes: { zone: "North", stat_value: 400, stat_count: 10 } },
        { attributes: { zone: "South", stat_value: 900, stat_count: 25 } },
        { attributes: { zone: null, stat_value: 150, stat_count: 3 } },
      ],
    });
  };
  const { source, query } = createSpySource({ fetch: mockFetch });
  const provider = createSourceAggregationProvider(source);
  const result = await provider.aggregate({ kind: "groupBy", field: "zone", stat: "sum", valueField: "value" });
  expect(query).not.toHaveBeenCalled();
  const params = new URL(urls[0]).searchParams;
  expect(params.get("groupByFieldsForStatistics")).toBe("zone");
  expect(result).toEqual({
    groups: [
      { category: "South", storedValues: ["South"], value: 900, count: 25 },
      { category: "North", storedValues: ["North"], value: 400, count: 10 },
      { category: "Unknown", storedValues: [null], value: 150, count: 3 },
    ],
    count: 38,
    totalCount: 38,
  });
});

it("groups a date of a server by the text that its rows have", async () => {
  const answer = {
    fields: [{ name: "Seen", type: "esriFieldTypeDate" }],
    features: [{ attributes: { Seen: Date.UTC(2026, 0, 5), stat_count: 2 } }],
  };
  const { source } = createSpySource({ fetch: async () => makeJsonResponse(answer) });
  const result = await createSourceAggregationProvider(source).aggregate({ kind: "groupBy", field: "seen" });
  expect(result?.groups).toEqual([
    { category: "2026-01-05T00:00:00Z", storedValues: ["2026-01-05T00:00:00Z"], value: 2, count: 2 },
  ]);
});

it("adds up every row when the server shortened its list of groups", async () => {
  const shortened: typeof globalThis.fetch = async () =>
    makeJsonResponse({
      features: [{ attributes: { zone: "North", stat_value: 10, stat_count: 1 } }],
      exceededTransferLimit: true,
    });
  const provider = createSourceAggregationProvider(createSpySource({ fetch: shortened }).source);
  const result = await provider.aggregate({ kind: "groupBy", field: "zone", stat: "sum", valueField: "value" });
  expect(result?.totalCount).toBe(5);
  expect(result?.groups?.reduce((sum, { value }) => sum + value, 0)).toBe(150);
});

it("falls back cleanly to source.query with projected fields when GeoServices statistics fail", async () => {
  const failingFetch: typeof globalThis.fetch = async () =>
    makeJsonResponse({ error: { code: 400, message: "unsupported" } });
  const { source, query } = createSpySource({ fetch: failingFetch });
  const provider = createSourceAggregationProvider(source, { maxSampleRows: 500 });
  const avgResult = await provider.aggregate({ kind: "avg", field: "value" });
  expect(avgResult).toEqual({ value: 30, count: 5, totalCount: 5 });
  expect(query).toHaveBeenCalledWith({ fields: ["value"], limit: 500, includeGeometry: false }, undefined);
  const ignoredFetch: typeof globalThis.fetch = async () => makeJsonResponse({ features: [{ attributes: { id: 1 } }] });
  const fallbackProvider = createSourceAggregationProvider(createSpySource({ fetch: ignoredFetch }).source);
  const groupResult = await fallbackProvider.aggregate({
    kind: "groupBy",
    field: "zone",
    stat: "sum",
    valueField: "value",
  });
  expect(groupResult?.groups?.[0]).toEqual({ category: "South", storedValues: ["South"], value: 60, count: 2 });
});

it("respects enableServerStatistics: false and uses source.query directly", async () => {
  const mockFetch = vi.fn();
  const { source, query } = createSpySource({ fetch: mockFetch });
  const provider = createSourceAggregationProvider(source, { enableServerStatistics: false });
  const result = await provider.aggregate({ kind: "max", field: "value" });
  expect(mockFetch).not.toHaveBeenCalled();
  expect(query).toHaveBeenCalledTimes(1);
  expect(result).toEqual({ value: 50, count: 5, totalCount: 5 });
});

it("computes histogram bins with fields projection and includeGeometry: false", async () => {
  const { source, query } = createSpySource({ protocol: "ogc" });
  const provider = createSourceAggregationProvider(source, { maxSampleRows: 2_500 });
  const result = await provider.aggregate({ kind: "histogram", field: "value", bins: 4 });
  expect(query).toHaveBeenCalledWith({ fields: ["value"], limit: 2_500, includeGeometry: false }, undefined);
  expect(result?.count).toBe(5);
  expect(result?.bins).toHaveLength(4);
  expect(result?.bins?.[0]).toEqual({ min: 10, max: 20, count: 1 });
  expect(result?.bins?.[3]).toEqual({ min: 40, max: 50, count: 2 });
  const totalInBins = (result?.bins ?? []).reduce((sum, bin) => sum + bin.count, 0);
  expect(totalInBins).toBe(5);
});

it("computes timeseries points with fields projection for both exact and binned timestamps", async () => {
  const { source, query } = createSpySource({ protocol: "ogc" });
  const provider = createSourceAggregationProvider(source);
  const exact = await provider.aggregate({
    kind: "timeseries",
    field: "recordedAt",
    stat: "sum",
    valueField: "value",
    bins: 10,
  });
  expect(query).toHaveBeenCalledWith(
    { fields: ["recordedAt", "value"], limit: 10_000, includeGeometry: false },
    undefined,
  );
  expect(exact?.points).toHaveLength(5);
  expect(exact?.points?.[0]).toEqual({ time: Date.parse("2025-01-01T00:00:00Z"), value: 10, count: 1 });
  const binned = await provider.aggregate({
    kind: "timeseries",
    field: "recordedAt",
    stat: "sum",
    valueField: "value",
    bins: 2,
  });
  expect(binned?.points).toHaveLength(2);
  expect((binned?.points ?? []).reduce((sum, point) => sum + point.value, 0)).toBe(150);
});

it("executes server-paged queryPage with offset, limit, sort, fields, filter, extent, and totalCount", async () => {
  const honua = createHonua();
  const memorySource = await honua.open<SampleProps>({ id: "parcels", features: SAMPLE_FEATURES });
  const provider = createSourceAggregationProvider(memorySource);
  const page = await provider.queryPage({
    offset: 1,
    limit: 2,
    sortBy: "value",
    sortDir: "desc",
    fields: ["name", "value"],
    filters: [filter.gte("value", 20)],
    extent: [-158, 21, -157, 22],
  });
  expect(page.totalCount).toBe(4);
  expect(page.offset).toBe(1);
  expect(page.limit).toBe(2);
  expect(page.features.map((feat) => feat.properties)).toEqual([
    { name: "Delta", value: 40 },
    { name: "Beta", value: 30 },
  ]);
  await honua.dispose();
});

it("supports searchText in queryPage via server searchFields and client-side search fallback", async () => {
  const honua = createHonua();
  const memorySource = await honua.open<SampleProps>({ id: "parcels", features: SAMPLE_FEATURES });
  const clientSearchProvider = createSourceAggregationProvider(memorySource);
  const clientPage = await clientSearchProvider.queryPage({
    offset: 0,
    limit: 10,
    searchText: "alp",
    fields: ["name"],
  });
  expect(clientPage.totalCount).toBe(2);
  expect(clientPage.features.map((feat) => feat.properties)).toEqual([{ name: "Alpha" }, { name: "Alpine" }]);

  const serverSearchProvider = createSourceAggregationProvider(memorySource, { searchFields: ["name"] });
  const serverPage = await serverSearchProvider.queryPage({
    offset: 0,
    limit: 10,
    searchText: "Gam",
    sortBy: "value",
  });
  expect(serverPage.totalCount).toBe(1);
  expect(serverPage.features[0].properties.name).toBe("Gamma");
  await honua.dispose();
});

it("forwards AbortSignal to count, query, and GeoServices fetch without swallowing aborts", async () => {
  const controller = new AbortController();
  const abortFetch: typeof globalThis.fetch = async (_url, init) => {
    controller.abort();
    expect(init?.signal?.aborted).toBe(true);
    throw Object.assign(new Error("Aborted"), { name: "AbortError" });
  };
  const { source, query, count } = createSpySource({ fetch: abortFetch });
  const provider = createSourceAggregationProvider(source);
  await expect(provider.aggregate({ kind: "sum", field: "value", signal: controller.signal })).rejects.toThrow(
    HonuaAbortError,
  );
  expect(query).not.toHaveBeenCalled();

  const active = new AbortController();
  await provider.aggregate({ kind: "count", signal: active.signal });
  await provider.queryPage({ offset: 0, limit: 2, signal: active.signal });
  expect(count).toHaveBeenCalledWith({}, { signal: active.signal });
  expect(query).toHaveBeenCalledWith({ offset: 0, limit: 2 }, { signal: active.signal });
});

it("returns clean empty results across all aggregation kinds and queryPage", async () => {
  const { source } = createSpySource({ protocol: "ogc", features: [], countValue: 0 });
  const provider = createSourceAggregationProvider(source);
  const zero = { count: 0, totalCount: 0 };
  const emptyPage = (limit: number) => ({ features: [], totalCount: 0, offset: 0, limit });
  expect(await provider.aggregate({ kind: "count" })).toEqual({ value: 0, ...zero });
  expect(await provider.aggregate({ kind: "min", field: "value" })).toEqual({ value: null, ...zero });
  expect(await provider.aggregate({ kind: "groupBy", field: "zone" })).toEqual({ groups: [], ...zero });
  expect(await provider.aggregate({ kind: "histogram", field: "value" })).toEqual({ bins: [], ...zero });
  expect(await provider.aggregate({ kind: "timeseries", field: "recordedAt" })).toEqual({ points: [], ...zero });
  expect(await provider.queryPage({ offset: 0, limit: 25 })).toEqual(emptyPage(25));
  expect(await provider.queryPage({ offset: 0, limit: 0 })).toEqual(emptyPage(0));
});

it("counts rows with * or configured objectIdField in GeoServices groupBy so null buckets are counted", async () => {
  const statsRequests: unknown[] = [];
  const mockFetch: typeof globalThis.fetch = async (input) => {
    statsRequests.push(JSON.parse(new URL(String(input)).searchParams.get("outStatistics") ?? "[]"));
    return makeJsonResponse({
      features: [{ attributes: { zone: "North", stat_count: 10 } }, { attributes: { zone: null, stat_count: 4 } }],
    });
  };
  const { source } = createSpySource({ fetch: mockFetch });
  const defaultProvider = createSourceAggregationProvider(source);
  const defaultResult = await defaultProvider.aggregate({ kind: "groupBy", field: "zone" });
  expect(statsRequests[0]).toEqual([
    { statisticType: "count", onStatisticField: "*", outStatisticFieldName: "stat_count" },
  ]);
  expect(defaultResult?.groups).toEqual([
    { category: "North", storedValues: ["North"], value: 10, count: 10 },
    { category: "Unknown", storedValues: [null], value: 4, count: 4 },
  ]);

  const oidProvider = createSourceAggregationProvider(source, { objectIdField: "OBJECTID" });
  await oidProvider.aggregate({ kind: "groupBy", field: "zone", stat: "sum", valueField: "value" });
  expect(statsRequests[1]).toEqual([
    { statisticType: "sum", onStatisticField: "value", outStatisticFieldName: "stat_value" },
    { statisticType: "count", onStatisticField: "OBJECTID", outStatisticFieldName: "stat_count" },
  ]);
});

it("allows custom sources to advance an opaque cursor with the same callback", async () => {
  const { source, query } = createSpySource({ protocol: "ogc" });
  query.mockImplementation(async () => {
    let index = 0;
    const nextPage = async (): Promise<QueryResult<SampleProps>> => {
      const feature = SAMPLE_FEATURES[index++];
      const truncated = index < SAMPLE_FEATURES.length;
      return { ...makeQueryResult([feature], "ogc", { truncated }), ...(truncated && { nextPage }) };
    };
    return nextPage();
  });
  expect((await queryAll(source)).features).toEqual(SAMPLE_FEATURES);
  const provider = createSourceAggregationProvider(source);
  expect(await provider.aggregate({ kind: "sum", field: "value" })).toEqual({ value: 150, count: 5, totalCount: 5 });
});

it("rejects overlapping samples from a custom source using offset pagination", async () => {
  const { source, query } = createSpySource({ protocol: "ogc" });
  query
    .mockResolvedValueOnce(makeQueryResult(SAMPLE_FEATURES.slice(0, 2), "ogc", { truncated: true, nextOffset: 2 }))
    .mockResolvedValueOnce(makeQueryResult(SAMPLE_FEATURES.slice(1, 3), "ogc"));
  const provider = createSourceAggregationProvider(source);
  await expect(provider.aggregate({ kind: "sum", field: "value" })).rejects.toThrow(/Repeated feature IDs/);
  expect(query).toHaveBeenCalledTimes(2);
});

it("paginates multi-page fallback queries up to maxSampleRows and throws on truncated overflow", async () => {
  const { source, query } = createSpySource({ protocol: "ogc" });
  query.mockImplementation(async (q) => {
    const start = q?.offset ?? 0;
    const page = SAMPLE_FEATURES.slice(start, start + 2);
    const nextOffset = start + page.length;
    return makeQueryResult(page, "ogc", { truncated: nextOffset < SAMPLE_FEATURES.length, nextOffset });
  });
  const okProvider = createSourceAggregationProvider(source, { maxSampleRows: 5 });
  const sum = await okProvider.aggregate({ kind: "sum", field: "value" });
  expect(sum).toEqual({ value: 150, count: 5, totalCount: 5 });
  expect(query).toHaveBeenCalledTimes(3);

  const cappedProvider = createSourceAggregationProvider(source, { maxSampleRows: 4 });
  await expect(cappedProvider.aggregate({ kind: "sum", field: "value" })).rejects.toThrow(
    HonuaCapabilityNotSupportedError,
  );
});

it.each([
  [401, HonuaAuthError],
  [429, HonuaRateLimitError],
])("reports status %i for server statistics instead of reading every row", async (status, expected) => {
  const { source, query } = createSpySource({ fetch: async () => makeJsonResponse({ message: "No" }, status) });
  const provider = createSourceAggregationProvider(source);
  await expect(provider.aggregate({ kind: "sum", field: "value" })).rejects.toBeInstanceOf(expected);
  expect(query).not.toHaveBeenCalled();
});

const OTHER_POLYGON: Polygon = {
  type: "Polygon",
  coordinates: [
    [
      [-157.9, 21.2],
      [-157.8, 21.2],
      [-157.8, 21.3],
      [-157.9, 21.2],
    ],
  ],
};
const twoShapes = { spatialFilters: [STUDY_POLYGON, OTHER_POLYGON] };
const kinds = ["count", "sum", "groupBy", "histogram", "timeseries"] as const;

describe("a request with several areas", () => {
  it.each(kinds)("refuses two shapes for %s instead of dropping one", async (kind) => {
    const fetch = vi.fn();
    const { source, query, count } = createSpySource({ fetch });
    const provider = createSourceAggregationProvider(source);
    await expect(provider.aggregate({ kind, field: "value", ...twoShapes })).rejects.toMatchObject({
      code: "honua.capability.unsupported",
    });
    for (const request of [fetch, query, count]) expect(request).not.toHaveBeenCalled();
  });

  it("refuses two shapes for a page of rows", async () => {
    const { source, query } = createSpySource();
    const provider = createSourceAggregationProvider(source);
    await expect(provider.queryPage({ offset: 0, limit: 5, ...twoShapes })).rejects.toMatchObject({
      code: "honua.capability.unsupported",
    });
    expect(query).not.toHaveBeenCalled();
  });

  it("ignores the shapes when the request ignores filters", async () => {
    const { source } = createSpySource({ countValue: 9 });
    const provider = createSourceAggregationProvider(source);
    expect(await provider.aggregate({ kind: "count", ignoreFilters: true, ...twoShapes })).toMatchObject({ value: 9 });
  });
});

describe("the area of server statistics", () => {
  it("is not left out when an extent comes with a shape", async () => {
    const fetch = vi.fn(async () => makeJsonResponse({ features: [{ attributes: { STAT_VALUE: 1, STAT_COUNT: 1 } }] }));
    const { source, query } = createSpySource({ fetch });
    const provider = createSourceAggregationProvider(source);
    const extent: BBox = [-158, 21, -157, 22];
    await provider.aggregate({ kind: "sum", field: "value", extent, spatialFilters: [STUDY_POLYGON] });
    expect(fetch).not.toHaveBeenCalled();
    expect(query.mock.calls[0][0]).toMatchObject({ bbox: extent, intersects: STUDY_POLYGON });
  });

  it.each([
    ["an extent", { extent: [-158, 21, -157, 22] as BBox }, "esriGeometryEnvelope"],
    ["a shape", { spatialFilters: [STUDY_POLYGON] }, "esriGeometryPolygon"],
  ])("names the kind of shape for %s", async (_name, area, geometryType) => {
    const fetch = vi.fn(async (_input: RequestInfo | URL) =>
      makeJsonResponse({ features: [{ attributes: { STAT_VALUE: 1, STAT_COUNT: 1 } }] }),
    );
    const { source } = createSpySource({ fetch });
    await createSourceAggregationProvider(source).aggregate({ kind: "sum", field: "value", ...area });
    expect(new URL(String(fetch.mock.calls[0][0])).searchParams.get("geometryType")).toBe(geometryType);
  });
});

const NOTHING = { count: 0, totalCount: 0 };

it.each([
  ["min", null],
  ["max", null],
  ["avg", null],
  ["sum", 0],
] as const)("answers %s over no rows with %s", async (kind, value) => {
  const replies = [{ features: [] }, { features: [{ attributes: { stat_value: null, stat_count: 0 } }] }];
  for (const reply of replies) {
    const { source } = createSpySource({ fetch: async () => makeJsonResponse(reply) });
    expect(await createSourceAggregationProvider(source).aggregate({ kind, field: "value" })).toEqual({
      value,
      ...NOTHING,
    });
  }
  const { source } = createSpySource({ protocol: "geojson", features: [] });
  expect(await createSourceAggregationProvider(source).aggregate({ kind, field: "value" })).toEqual({
    value,
    ...NOTHING,
  });
});

it("puts a group without any value to compare last", async () => {
  const rows = [
    { zone: "Empty", value: null },
    { zone: "Below zero", value: -5 },
  ].map((properties, id) => ({ type: "Feature" as const, id, geometry: null, properties }));
  await using client = createHonua();
  const provider = createSourceAggregationProvider(await client.open({ features: rows }));
  const result = await provider.aggregate({ kind: "groupBy", field: "zone", stat: "max", valueField: "value" });
  expect(result?.groups?.map(({ category, value }) => [category, value])).toEqual([
    ["Below zero", -5],
    ["Empty", null],
  ]);
});

const partOfUnknown = (zone: string | null, stat_value: number | null, valueCount: number) => ({
  attributes: { zone, stat_value, stat_count: 10, stat_value_count: valueCount },
});

it.each([
  ["avg", 13, partOfUnknown(null, 40, 1), partOfUnknown("", 10, 9)],
  ["avg", 10, partOfUnknown(null, null, 0), partOfUnknown("", 10, 10)],
  ["avg", null, partOfUnknown(null, null, 0), partOfUnknown("", null, 0)],
  ["min", 5, partOfUnknown(null, null, 0), partOfUnknown("", 5, 1)],
  ["max", -5, partOfUnknown(null, -5, 1), partOfUnknown("", null, 0)],
  ["sum", 5, partOfUnknown(null, null, 0), partOfUnknown("", 5, 1)],
] as const)(
  "puts the %s of the rows without a group together from their values only, as %s",
  async (stat, value, ...parts) => {
    const { source } = createSpySource({ fetch: async () => makeJsonResponse({ features: parts }) });
    const provider = createSourceAggregationProvider(source);
    const result = await provider.aggregate({ kind: "groupBy", field: "zone", stat, valueField: "value" });
    expect(result?.groups).toEqual([{ category: "Unknown", storedValues: [null, ""], value, count: 20 }]);
  },
);

it("asks the server how many values an average has", async () => {
  const urls: URL[] = [];
  const { source } = createSpySource({
    fetch: async (input) => {
      urls.push(new URL(String(input)));
      return makeJsonResponse({ features: [partOfUnknown(null, 40, 1)] });
    },
  });
  await createSourceAggregationProvider(source).aggregate({
    kind: "groupBy",
    field: "zone",
    stat: "avg",
    valueField: "value",
  });
  expect(JSON.parse(urls[0].searchParams.get("outStatistics") ?? "[]")).toContainEqual({
    statisticType: "count",
    onStatisticField: "value",
    outStatisticFieldName: "stat_value_count",
  });
});

it.each(["lists", "does not list"])("searches the named fields of a layer that %s them by type", async (habit) => {
  const { layer, source } = openPointLayer(300);
  const described = await source.inspect();
  if (habit !== "lists") vi.spyOn(source, "inspect").mockResolvedValue({ ...described, fields: [] });
  const provider = createSourceAggregationProvider(source, { searchFields: ["name", "rank"] });
  const expected = layer.select(({ name, rank }) => String(name).includes("7") || rank === 7).length;
  const answer = await provider.aggregate({ kind: "count", searchText: "7" });
  expect(answer?.value).toBe(expected);
});

it("searches a named field as text when the layer does not say its type", async () => {
  const { layer, source } = openPointLayer(300);
  const described = await source.inspect();
  const fields = described.fields.map((field) =>
    field.name === "zone" ? { ...field, type: "unknown" as const } : field,
  );
  vi.spyOn(source, "inspect").mockResolvedValue({ ...described, fields });
  const provider = createSourceAggregationProvider(source, { searchFields: ["name", "zone"] });
  const answer = await provider.aggregate({ kind: "count", searchText: "zone-2" });
  expect(answer?.value).toBe(layer.select(({ zone }) => zone === "zone-2").length);
});

it("reads the first and the last moment from rows with dates as text", async () => {
  const days = ["2026-01-05T10:00:00Z", null, "2026-01-02T00:00:00Z", "2026-01-28"];
  const features = days.map((seen, id) => ({ type: "Feature" as const, id, geometry: null, properties: { seen } }));
  const source = await createHonua().open({ id: "sightings", features });
  const provider = createSourceAggregationProvider(source);
  const [first, last] = await Promise.all(
    (["min", "max"] as const).map((kind) => provider.aggregate({ kind, field: "seen" })),
  );
  expect([first?.value, last?.value]).toEqual([Date.UTC(2026, 0, 2), Date.UTC(2026, 0, 28)]);
});
