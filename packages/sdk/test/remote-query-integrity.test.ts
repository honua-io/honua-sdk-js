import { HonuaCapabilityNotSupportedError, createHonua } from "@honua/sdk";
import { createSourceAggregationProvider } from "@honua/sdk/analytics";
import type { Polygon } from "geojson";
import { expect, it, vi } from "vitest";

const layer = "https://example.org/FeatureServer/0";
const odata = "https://example.org/odata/Features";
const ogc = "https://example.org/collections/roads";
const polygon: Polygon = {
  type: "Polygon",
  coordinates: [
    [
      [0, 0],
      [0, 1],
      [1, 1],
      [1, 0],
      [0, 0],
    ],
  ],
};
const first = { type: "Feature", id: 1, geometry: { type: "Point", coordinates: [0, 0] }, properties: { value: 2 } };
const last = { type: "Feature", id: 2, geometry: { type: "Point", coordinates: [10, 20] }, properties: { value: 5 } };
const sum = { kind: "sum", field: "value" } as const;

it("sends the filter geometry and the feature-relative GeoServices containment predicate", async () => {
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const params = new URL(String(input)).searchParams;
    const within = params.get("spatialRel") === "esriSpatialRelContains";
    return Response.json({ features: within ? [first] : [last], exceededTransferLimit: false });
  });
  await using client = createHonua({ fetch });
  const source = await client.open(layer);
  const result = await source.query({ within: polygon });
  expect(result.features.map((f) => f.id)).toEqual([1]);
  expect(result.receipt.pushdown).toContain("within");
  const params = new URL(String(fetch.mock.calls[0][0])).searchParams;
  expect(params.get("geometryType")).toBe("esriGeometryPolygon");
  expect(params.get("inSR")).toBe("4326");
  expect(JSON.parse(params.get("geometry")!)).toMatchObject({ rings: polygon.coordinates });
  await source.query({ contains: { type: "Point", coordinates: [0, 0] } });
  expect(new URL(String(fetch.mock.calls[1][0])).searchParams.get("spatialRel")).toBe("esriSpatialRelWithin");
  await expect(source.query({ within: polygon, bbox: [0, 0, 1, 1] })).rejects.toBeInstanceOf(
    HonuaCapabilityNotSupportedError,
  );
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("rejects unsupported spatial filters before dispatch and pushes OData sort order", async () => {
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const params = new URL(String(input)).searchParams;
    return Response.json({
      value: params.get("$orderby") === "value desc" ? [{ id: 2 }, { id: 1 }] : [{ id: 1 }, { id: 2 }],
    });
  });
  await using client = createHonua({ fetch });
  const source = await client.open(odata);
  const orderBy = [{ field: "value", dir: "desc" }] as const;
  await expect(source.query({ contains: polygon, orderBy })).rejects.toBeInstanceOf(HonuaCapabilityNotSupportedError);
  await expect(source.query({ within: polygon })).rejects.toBeInstanceOf(HonuaCapabilityNotSupportedError);
  expect(fetch).not.toHaveBeenCalled();
  await expect((await client.open(ogc)).query({ within: polygon })).rejects.toBeInstanceOf(
    HonuaCapabilityNotSupportedError,
  );
  expect(fetch.mock.calls.map(([input]) => String(input))).toEqual(["https://example.org/conformance"]);
  const result = await source.query({ orderBy });
  expect(result.features.map((f) => f.id)).toEqual([2, 1]);
  expect(result.receipt.pushdown).toContain("orderBy");
});

it("appends operations to the layer path and preserves existing parameters", async () => {
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    return Response.json(
      url.pathname.endsWith("/applyEdits")
        ? { deleteResults: [{ objectId: 7, success: true }] }
        : { features: [first], exceededTransferLimit: false },
    );
  });
  await using client = createHonua({ fetch });
  const source = await client.open(`${layer}/?f=json&tenant=org%2F`);
  await source.query();
  await source.applyEdits({ deletes: [7] });
  const [query, edit] = fetch.mock.calls.map(([url]) => new URL(String(url)));
  expect(query.pathname).toBe("/FeatureServer/0/query");
  expect(query.searchParams.getAll("f")).toEqual(["geojson"]);
  expect(edit.pathname).toBe("/FeatureServer/0/applyEdits");
  expect(edit.searchParams.getAll("f")).toEqual(["json"]);
  for (const url of [query, edit]) expect(url.searchParams.get("tenant")).toBe("org/");
});

it("reports a linked page and follows the opaque link for count, extent, and statistics", async () => {
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    if (url.search === "?cursor=b") return Response.json({ features: [last] });
    return Response.json({ features: [first], links: [{ rel: "next", href: "?cursor=b" }] });
  });
  await using client = createHonua({ fetch });
  const source = await client.open(ogc);
  const page = await source.query({ limit: 1 });
  expect(page.truncated).toBe(true);
  expect(page.receipt.truncated).toBe(true);
  expect(page.features).toHaveLength(1);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect((await page.nextPage?.())?.features).toEqual([last]);
  expect(await source.count()).toBe(2);
  expect(await source.extent()).toEqual([0, 0, 10, 20]);
  await expect(createSourceAggregationProvider(source).aggregate(sum)).resolves.toMatchObject({ value: 7 });
  const limited = createSourceAggregationProvider(source, { maxSampleRows: 1 });
  await expect(limited.aggregate(sum)).rejects.toBeInstanceOf(HonuaCapabilityNotSupportedError);
});

it("asks an OData service for the count, and reads the rows only when it has none", async () => {
  const addresses: string[] = [];
  let reply: object = { "@odata.count": 50_250, value: [] };
  await using client = createHonua({
    fetch: async (input) => {
      addresses.push(decodeURIComponent(String(input)));
      return Response.json(reply);
    },
  });
  const source = await client.open(odata);
  expect(await source.count({ filter: { op: "eq", field: "Kind", value: "road" }, fields: ["Kind"] })).toBe(50_250);
  expect(addresses).toEqual([`${odata}?$filter=Kind+eq+'road'&$count=true&$top=0`]);
  reply = { value: [first, last] };
  expect(await source.count()).toBe(2);
  expect(addresses[2]).toBe(odata);
});

it("resolves each OData link relative to its own page", async () => {
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    if (url.href === "https://example.org/odata/cursor/b?token=c") return Response.json({ value: [last] });
    if (url.pathname === "/odata/cursor/b") return Response.json({ value: [], "@odata.nextLink": "?token=c" });
    return Response.json({ value: [first], "@odata.nextLink": "cursor/b" });
  });
  await using client = createHonua({ fetch });
  const source = await client.open(odata);
  expect(await source.extent()).toEqual([0, 0, 10, 20]);
  expect(fetch).toHaveBeenCalledTimes(3);
});

it("detects a cyclic cursor before count, extent, or analytics can double-count a page", async () => {
  const fetch = vi.fn(async (_input: RequestInfo | URL) =>
    Response.json({ features: [first], links: [{ rel: "next", href: "?cursor=b" }] }),
  );
  await using client = createHonua({ fetch });
  const source = await client.open(ogc);
  await expect(source.count()).rejects.toThrow("Repeated pagination link");
  await expect(source.extent()).rejects.toThrow("Repeated pagination link");
  await expect(createSourceAggregationProvider(source).aggregate(sum)).rejects.toThrow("Repeated pagination link");
  const reads = fetch.mock.calls.filter(([input]) => !String(input).endsWith("/conformance"));
  // The count asks for the number of matches first, and reads the rows because this server does not report it.
  expect(reads).toHaveLength(7);
});

it("uses advancing offsets when no continuation link is supplied", async () => {
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const params = new URL(String(input)).searchParams;
    return Response.json(
      params.get("resultOffset") === "1" ? { features: [last] } : { features: [first], nextOffset: 1 },
    );
  });
  await using client = createHonua({ fetch });
  const source = await client.open(layer);
  expect(await source.extent()).toEqual([0, 0, 10, 20]);
  // The first request asks for the extent, and this server answers it with rows.
  expect(fetch).toHaveBeenCalledTimes(3);
});
