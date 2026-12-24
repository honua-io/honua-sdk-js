import { HonuaCapabilityNotSupportedError, HonuaTimeoutError, createHonua, filter } from "@honua/sdk";
import { queryODataCollection } from "@honua/sdk/odata";
import { createOfflineQueue } from "@honua/sdk/offline";
import { queryAll } from "@honua/sdk/query";
import { expect, it, vi } from "vitest";

const [parks, roads] = ["parks", "roads"];
const index = 0;
const storageId = 37;
const largeId = "9007199254740993";
const parkIds = [1, 2, 3, 4, 5, 6];
const serverCap = 2;
const baseUrl = "https://api.example.org/prefix";
const layerUrl = `${baseUrl}/rest/services/${parks}/FeatureServer/${index}`;

it("resolves stock service indexes consistently across layer and open", async () => {
  await using client = createHonua({ baseUrl });
  const sources = [
    client.layer(parks, index),
    await client.open({ service: parks, layer: index }),
    await client.open(layerUrl),
  ];
  for (const source of sources) {
    expect(source.id).toBe(`${parks}:${index}`);
    expect(source.url).toBe(layerUrl);
    expect(source.protocol).toBe("geoservices");
  }
  expect(client.layer(roads, index).id).not.toBe(sources[0].id);
  expect(client.layer("trail maps", index).url).toContain("trail%20maps");
  expect(() => client.layer(parks, "named")).toThrow(/index/);
  expect(() => client.layer(parks, -1)).toThrow(/index/);
});

it.each([`${baseUrl}/layers/roads/0`, `${baseUrl}/parcels`, "parcels", `${baseUrl}/rest/services/roads/FeatureServer`])(
  "does not guess what %s is",
  async (url) => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    await using client = createHonua({ baseUrl, fetch });
    await expect(client.open(url)).rejects.toMatchObject({
      kind: "validation",
      message: expect.stringContaining("protocol"),
    });
    await expect(client.open(url, { protocol: "honua" as never })).rejects.toThrow('Unknown protocol "honua"');
    expect(fetch).not.toHaveBeenCalled();
  },
);

it.each(["inspect", "query", "count", "extent"] as const)(
  "rejects GeoServices error envelopes returned with HTTP 200 on %s",
  async (operation) => {
    const error = { code: 400, message: "Invalid request", details: ["Unsupported expression"] };
    const fetch = vi.fn(async () => Response.json({ error }));
    await using client = createHonua({ baseUrl, fetch });
    await expect(client.layer(parks, index)[operation]()).rejects.toMatchObject({
      name: "HonuaHttpError",
      kind: "validation",
      message: "Invalid request: Unsupported expression",
      body: { error },
      receipt: { status: 400, method: "GET" },
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  },
);

it("rejects an error on a continuation instead of returning a partial collection", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ features: [{ attributes: { OBJECTID: 1 } }], exceededTransferLimit: true }))
    .mockResolvedValueOnce(Response.json({ error: { code: 404, message: "Not Found" } }));
  await using client = createHonua({ baseUrl, fetch });
  await expect(queryAll(client.layer(parks, index))).rejects.toMatchObject({ status: 404, message: "Not Found" });
});

it("preserves unquoted Int64 IDs in GeoServices edit receipts and reads", async () => {
  const id = largeId;
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response(`{"addResults":[{"objectId":${id},"success":true}]}`))
    .mockResolvedValueOnce(
      new Response(`{"features":[{"attributes":{"OBJECTID":${id}}}],"exceededTransferLimit":false}`),
    )
    .mockResolvedValueOnce(new Response(`{"deleteResults":[{"objectId":${id},"success":true}]}`));
  await using client = createHonua({ baseUrl, fetch });
  const source = client.layer(parks, index);
  const added = await source.applyEdits({ adds: [{ type: "Feature", geometry: null, properties: {} }] });
  expect(added.adds).toEqual([{ id, success: true }]);
  expect((await source.query()).features[0].id).toBe(id);
  expect((await source.applyEdits({ deletes: [id] })).deletes).toEqual([{ id, success: true }]);
});

it.each(["geojson", "ogc"] as const)("preserves unquoted Int64 IDs in %s reads", async (protocol) => {
  const id = largeId;
  const body = `{"type":"FeatureCollection","features":[{"type":"Feature","id":${id},"properties":{},"geometry":null}]}`;
  await using client = createHonua({ baseUrl, fetch: async () => new Response(body) });
  const source = await client.open(`${baseUrl}/collections/parks`, { protocol });
  expect((await source.query()).features[0].id).toBe(id);
});

it.each([
  { offset: 0, limit: undefined, expectedIds: parkIds, truncated: false },
  { offset: 0, limit: 0, expectedIds: [], truncated: true },
  { offset: 1, limit: 3, expectedIds: [2, 3, 4], truncated: true },
  { offset: 2, limit: 2, expectedIds: [3, 4], truncated: true },
  { offset: 4, limit: 2, expectedIds: [5, 6], truncated: false },
  { offset: 4, limit: 9, expectedIds: [5, 6], truncated: false },
  { offset: 6, limit: undefined, expectedIds: [], truncated: false },
])("collects capped pages with offset $offset and limit $limit", async ({ offset, limit, expectedIds, truncated }) => {
  const requests: number[] = [];
  await using client = createHonua({
    baseUrl,
    fetch: async (input) => {
      const url = new URL(String(input));
      expect(url.href.startsWith(`${layerUrl}/query?`)).toBe(true);
      const start = Number(url.searchParams.get("resultOffset"));
      requests.push(start);
      const size = Math.min(serverCap, Number(url.searchParams.get("resultRecordCount") ?? serverCap));
      const ids = parkIds.slice(start, start + size);
      return Response.json({
        features: ids.map((id) => ({ attributes: { OBJECTID: id } })),
        exceededTransferLimit: start + ids.length < parkIds.length,
      });
    },
  });
  const result = await queryAll(client.layer(parks, index), { offset, limit });
  expect(result.truncated).toBe(truncated);
  expect(result.features.map((f) => f.id)).toEqual(expectedIds);
  expect(requests.length).toBe(limit === 0 ? 0 : Math.max(1, Math.ceil(expectedIds.length / serverCap)));
});

it("inspected capabilities can narrow and refresh the set of writable actions", async () => {
  const answers = ["Query", "Query, Create"];
  const edits = vi.fn();
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.body) edits();
    return Response.json(String(input).includes("/manifest") ? {} : { capabilities: answers.shift() });
  };
  await using client = createHonua({ baseUrl, fetch });
  const source = client.layer(parks, index);
  const initial = await source.inspect();
  expect(initial.capabilities.edit).toBe(false);
  await expect(source.applyEdits({ deletes: [1] })).rejects.toBeInstanceOf(HonuaCapabilityNotSupportedError);
  expect((await source.inspect({ refresh: true })).capabilities.edit).toBe(true);
  expect(initial.capabilities.edit).toBe(false);
  await expect(source.applyEdits({ deletes: [1] })).rejects.toBeInstanceOf(HonuaCapabilityNotSupportedError);
  expect(answers).toEqual([]);
  expect(edits).not.toHaveBeenCalled();
});

it("keeps offline batches tied to the service and requires reconciliation after an incomplete receipt", async () => {
  const replies = [
    { objectId: 1, success: true },
    { objectId: 2, success: false },
  ];
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ deleteResults: replies }));
  await using client = createHonua({ baseUrl, fetch });
  const queue = createOfflineQueue(client, { user: "ana", storage: null });
  const source = await client.open(layerUrl);
  queue.enqueue(source.id, { deletes: [1, 2, 3] });
  await expect(queue.flush(() => client.layer(roads, index))).rejects.toThrow(/mismatch/);
  expect(fetch).not.toHaveBeenCalled();
  await expect(queue.flush(source, { rollbackOnFailure: false })).rejects.toThrow();
  expect(queue.pending()[0].needsReconciliation).toBe(true);
  await expect(queue.flush(source)).rejects.toThrow();
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("shares OData filter encoding, composite keys, exact Int64 IDs and geometry across both APIs", async () => {
  const geometry = { type: "Point", coordinates: [1, 2] };
  const rows = [
    { LayerId: storageId, ObjectId: largeId, Geometry: geometry },
    { LayerId: storageId + 1, ObjectId: largeId, Geometry: null },
  ];
  const body = JSON.stringify({ value: rows }).replaceAll(JSON.stringify(largeId), largeId);
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    expect(url.pathname).toBe("/prefix/odata/Features");
    expect(url.searchParams.get("$filter")).toBe("zone eq 'R-1'");
    return new Response(body);
  });
  await using client = createHonua({ baseUrl, fetch });
  const source = await client.open(`${baseUrl}/odata/Features`, { protocol: "odata" });
  expect(await source.inspect()).toMatchObject({ fields: [], capabilities: { query: true, edit: false } });
  expect(fetch).not.toHaveBeenCalled();
  const query = { filter: filter.eq("zone", "R-1") };
  const result = await source.query(query);
  const dedicated = await queryODataCollection(client, "Features", query);
  expect(result.features).toEqual(dedicated.features);
  expect(result.features.map((f) => f.id)).toEqual(rows.map((row) => `${row.LayerId}:${largeId}`));
  expect(result.features[0].geometry).toEqual(geometry);
  expect(result.features[0].properties.ObjectId).toBe(largeId);
  expect(result.features[0].properties).not.toHaveProperty("Geometry");
  expect(result.features[1].geometry).toBeNull();
  await expect(source.applyEdits({ deletes: [1] })).rejects.toBeInstanceOf(HonuaCapabilityNotSupportedError);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it.each(["Geometry", "geometry"])(
  "preserves nested OData collections in %s and includes their bounds",
  async (field) => {
    const point = { type: "Point", coordinates: [1, 7] };
    const geometry = {
      type: "GeometryCollection",
      geometries: [point, { type: "GeometryCollection", geometries: [{ ...point, coordinates: [8, 3] }] }],
    };
    const fetch = async () => Response.json({ value: [{ [field]: geometry }] });
    await using client = createHonua({ baseUrl, fetch });
    const source = await client.open(`${baseUrl}/odata/Features`, { protocol: "odata" });
    const result = await source.query();
    expect(result.features[0]).toMatchObject({ geometry, properties: {} });
    expect(result.features[0].properties).not.toHaveProperty(field);
    expect((await queryODataCollection(client, "Features")).features).toEqual(result.features);
    expect(await source.extent()).toEqual([1, 3, 8, 7]);
  },
);

it("keeps the OData timeout active while reading a stalled body", async () => {
  const fetch = async (_url: RequestInfo | URL, init?: RequestInit) =>
    new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          init?.signal?.addEventListener("abort", () => controller.error(new DOMException("Aborted", "AbortError")), {
            once: true,
          });
        },
      }),
    );
  await using client = createHonua({ baseUrl, fetch, timeoutMs: 20, retries: 0 });
  await expect(queryODataCollection(client, "Features")).rejects.toThrow(HonuaTimeoutError);
});

it("rejects a recycled result and a repeated feature page even when the server ignores offsets", async () => {
  const fetch = vi.fn(async () =>
    Response.json({
      features: [{ attributes: { OBJECTID: 9 } }],
      exceededTransferLimit: true,
    }),
  );
  await using client = createHonua({ baseUrl, fetch });
  const source = client.layer(parks, index);
  await expect(queryAll(source)).rejects.toThrow(/Repeated feature IDs/);
  expect(fetch).toHaveBeenCalledTimes(2);

  const first = await source.query();
  const cycle: typeof first = { ...first, features: [], nextOffset: undefined, nextPage: async () => cycle };
  vi.spyOn(source, "query").mockResolvedValue(cycle);
  await expect(queryAll(source)).rejects.toThrow(/Repeated pagination result/);
});

it("rejects partially overlapping pages even when the offset advances", async () => {
  const rows = (ids: number[]) => ids.map((OBJECTID) => ({ attributes: { OBJECTID } }));
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ features: rows([1, 2]), exceededTransferLimit: true }))
    .mockResolvedValueOnce(Response.json({ features: rows([2, 3]), exceededTransferLimit: false }));
  await using client = createHonua({ baseUrl, fetch });
  await expect(queryAll(client.layer(parks, index))).rejects.toThrow(/Repeated feature IDs/);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("permits valid empty continuations and stops at a non-advancing offset", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ value: [], "@odata.nextLink": "?cursor=1" }))
    .mockResolvedValueOnce(Response.json({ value: [{ LayerId: storageId, ObjectId: 3 }] }))
    .mockResolvedValueOnce(Response.json({ features: [], exceededTransferLimit: true }));
  await using client = createHonua({ baseUrl, fetch });
  const odata = await client.open(`${baseUrl}/odata/Features`, { protocol: "odata" });
  expect((await queryAll(odata)).features[0].id).toBe(`${storageId}:3`);
  await expect(queryAll(client.layer(parks, index))).rejects.toThrow(/did not advance/);
  expect(fetch).toHaveBeenCalledTimes(3);
});

it("answers an edit without rows itself instead of asking the server", async () => {
  const fetch = vi.fn();
  await using client = createHonua({ baseUrl, fetch });
  const empty = { committed: true, adds: [], updates: [], deletes: [] };
  await expect(client.layer(parks, index).applyEdits({ deletes: [] })).resolves.toMatchObject(empty);
  const wfs = await client.open(`${baseUrl}/wfs?typeName=parks`);
  await expect(wfs.applyEdits({})).resolves.toMatchObject(empty);
  await expect(wfs.applyEdits({}, { signal: AbortSignal.abort() })).rejects.toMatchObject({ kind: "aborted" });
  expect(fetch).not.toHaveBeenCalled();
});
