import { HonuaHttpError, createHonua } from "@honua/sdk";
import { createSourceAggregationProvider } from "@honua/sdk/analytics";
import { queryODataCollection } from "@honua/sdk/odata";
import { queryAll } from "@honua/sdk/query";
import { expect, it } from "vitest";

const rows = [2, 5, 11].map((value, i) => ({
  type: "Feature" as const,
  id: i + 1,
  properties: { value },
  geometry: { type: "Point" as const, coordinates: [i * 10, i * 20] },
}));
const odataRows = rows.map(({ id, properties, geometry }) => ({ id, ...properties, Geometry: geometry }));
const odataRowsFrom = (start: number, end: number) =>
  Array.from({ length: Math.max(0, end - start) }, (_, i) => ({ id: start + i + 1 }));
const pageSize = 2;

const addresses = {
  geoservices: "https://example.test/rest/services/Roads/FeatureServer/0",
  ogc: "https://example.test/collections/roads",
  stac: "https://example.test/collections/scenes",
  wfs: "https://example.test/wfs?typeNames=roads",
  odata: "https://example.test/odata/Roads",
} as const;
type Protocol = keyof typeof addresses;

interface Reply {
  readonly more: boolean;
  readonly next: string;
}
const signals = {
  "top-level transfer limit": ({ more }: Reply) => ({ exceededTransferLimit: more }),
  "transfer limit under properties": ({ more }: Reply) => (more ? { properties: { exceededTransferLimit: true } } : {}),
  "transfer limit beside a false truncated flag": ({ more }: Reply) => ({
    truncated: false,
    exceededTransferLimit: more,
  }),
  "next link": ({ more, next }: Reply) => ({ links: more ? [{ rel: "next", href: next }] : [] }),
  "matched count": () => ({ numberMatched: rows.length }),
  "total count": () => ({ totalFeatures: rows.length }),
  "plain count": () => ({ count: rows.length }),
  "OData next link": ({ more, next }: Reply) => (more ? { "@odata.nextLink": next } : {}),
  "OData count": () => ({ "@odata.count": rows.length }),
};
const cases: { protocol: Protocol; signal: keyof typeof signals }[] = [
  ...(
    [
      "top-level transfer limit",
      "transfer limit under properties",
      "transfer limit beside a false truncated flag",
    ] as const
  ).map((signal) => ({ protocol: "geoservices" as const, signal })),
  ...(["ogc", "stac"] as const).flatMap((protocol) =>
    (["next link", "matched count"] as const).map((signal) => ({ protocol, signal })),
  ),
  { protocol: "wfs", signal: "next link" },
  { protocol: "wfs", signal: "matched count" },
  { protocol: "wfs", signal: "total count" },
  { protocol: "wfs", signal: "plain count" },
  { protocol: "odata", signal: "OData next link" },
  { protocol: "odata", signal: "OData count" },
];

const OFFSETS = ["resultOffset", "offset", "startIndex", "$skip"];
const LIMITS = ["resultRecordCount", "limit", "count", "$top"];
const readNumber = (url: URL, names: readonly string[]) => {
  const name = names.find((key) => url.searchParams.has(key));
  return name && Number(url.searchParams.get(name));
};

function pagedServer(protocol: Protocol, signal?: keyof typeof signals) {
  return async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    if (url.searchParams.has("outStatistics")) return Response.json({ error: { code: 400, message: "Unsupported" } });
    const start = readNumber(url, OFFSETS) || 0;
    const end = start + Math.min(pageSize, readNumber(url, LIMITS) || pageSize);
    const next = new URL(url);
    next.searchParams.set("offset", String(end));
    const reply = { more: end < rows.length, next: next.href };
    const page =
      protocol === "odata" ? { value: odataRows.slice(start, end) } : { type: "x", features: rows.slice(start, end) };
    return Response.json({ ...page, ...(signal ? signals[signal](reply) : {}) });
  };
}

it.each(cases)("reads every $protocol row when the server reports more through: $signal", async (testCase) => {
  const { protocol, signal } = testCase;
  await using client = createHonua({ fetch: pagedServer(protocol, signal) });
  const source = await client.open(addresses[protocol], { protocol, geometryProperty: "Geometry" });
  expect((await source.query()).truncated).toBe(true);
  expect((await queryAll(source)).features.map((row) => row.id)).toEqual([1, 2, 3]);
  expect(await source.extent()).toEqual([0, 0, 20, 40]);
  expect(await source.count()).toBe(3);
  const provider = createSourceAggregationProvider(source, { enableServerStatistics: false });
  expect((await provider.aggregate({ kind: "sum", field: "value" }))?.value).toBe(18);
});

it.each(Object.keys(addresses) as Protocol[])(
  "treats a full %s page without any signal as unfinished and a short one as the last",
  async (protocol) => {
    await using client = createHonua({ fetch: pagedServer(protocol) });
    const source = await client.open(addresses[protocol], { protocol });
    const first = await source.query({ limit: pageSize });
    expect(first).toMatchObject({ truncated: true, nextOffset: 2 });
    expect(await first.nextPage?.()).toMatchObject({ truncated: false, features: [{ id: 3 }] });
  },
);

it.each([
  ["ogc", 1],
  ["ogc", 3],
  ["stac", 3],
] as const)("ends after the last full page of an %s server that refuses an offset, in pages of %i", async (...row) => {
  const [protocol, limit] = row;
  const fetch = async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    if (url.searchParams.has("offset")) return Response.json({ title: "Unknown parameter offset" }, { status: 400 });
    const start = Number(url.searchParams.get("cursor"));
    const size = Number(url.searchParams.get("limit"));
    const end = start + size;
    const links = end < rows.length ? [{ rel: "next", href: `?limit=${size}&cursor=${end}` }] : [];
    return Response.json({ type: "FeatureCollection", features: rows.slice(start, end), links });
  };
  await using client = createHonua({ fetch });
  const source = await client.open(addresses[protocol], { protocol });
  const ids: unknown[] = [];
  let page = await source.query({ limit });
  for (ids.push(...page.features.map(({ id }) => id)); page.nextPage; ids.push(...page.features.map(({ id }) => id)))
    page = await page.nextPage();
  expect(ids).toEqual([1, 2, 3]);
  expect(page.truncated).toBe(false);
});

it.each([
  ["ogc", 1],
  ["ogc", 2],
  ["ogc", 3],
  ["stac", 2],
] as const)("does not report an %s layer as complete after %i rows without a word that it is", async (...row) => {
  const [protocol, limit] = row;
  const fetch = async (input: RequestInfo | URL) => {
    const { searchParams } = new URL(String(input));
    if (searchParams.has("offset")) return Response.json({ title: "Unknown parameter offset" }, { status: 400 });
    return Response.json({ type: "FeatureCollection", features: rows.slice(0, Number(searchParams.get("limit"))) });
  };
  await using client = createHonua({ fetch });
  const page = await (await client.open(addresses[protocol], { protocol })).query({ limit });
  expect(page.truncated).toBe(true);
  await expect(page.nextPage?.()).rejects.toMatchObject({ code: "honua.query.end_unknown", cause: { status: 400 } });
});

it.each([
  ["counts more rows", { numberMatched: 9 }, 400],
  ["is out of order", {}, 500],
])("does not take a refused page for the end when the server %s", async (_reason, extra, status) => {
  const fetch = async (input: RequestInfo | URL) =>
    new URL(String(input)).searchParams.has("offset")
      ? new Response("", { status })
      : Response.json({ type: "FeatureCollection", features: rows, ...extra });
  await using client = createHonua({ fetch, retries: 0 });
  const page = await (await client.open(addresses.ogc)).query({ limit: rows.length });
  await expect(page.nextPage?.()).rejects.toMatchObject({ status });
});

it("does not take the largest offset of a server for the end of its rows", async () => {
  const fetch = async (input: RequestInfo | URL) => {
    const offset = Number(new URL(String(input)).searchParams.get("offset"));
    if (offset > 1) return Response.json({ title: "offset must not exceed 1" }, { status: 400 });
    return Response.json({ type: "FeatureCollection", features: rows.slice(offset, offset + 1) });
  };
  await using client = createHonua({ fetch });
  const source = await client.open(addresses.stac, { protocol: "stac" });
  const second = await (await source.query({ limit: 1 })).nextPage?.();
  expect(second?.features.map(({ id }) => id)).toEqual([2]);
  await expect(second?.nextPage?.()).rejects.toMatchObject({ status: 400 });
});

interface LayerServer {
  readonly signal?: "top-level transfer limit" | "transfer limit under properties";
  readonly counts?: boolean;
  readonly countStatus?: number;
}

/** Sends at most `cap` rows of a layer at a time, and says what remains only through `signal`. */
function layerServer(cap: number, { signal, counts = true, countStatus = 200 }: LayerServer = {}) {
  const countRequests: URL[] = [];
  const fetch = async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    if (url.searchParams.has("returnCountOnly")) {
      countRequests.push(url);
      if (counts) return Response.json({ count: rows.length }, { status: countStatus });
    }
    const start = readNumber(url, OFFSETS) || 0;
    const size = Math.min(cap, readNumber(url, LIMITS) ?? cap);
    return Response.json({
      features: rows.slice(start, start + size),
      ...(signal && signals[signal]({ more: start + size < rows.length, next: "" })),
    });
  };
  return { fetch, countRequests };
}

it("reads every row of a layer that caps its replies and says nothing about it", async () => {
  const { fetch, countRequests } = layerServer(1);
  await using client = createHonua({ fetch });
  const source = await client.open(addresses.geoservices);
  expect(await source.query()).toMatchObject({ truncated: true, nextOffset: 1 });
  countRequests.length = 0;
  const { features, truncated } = await queryAll(source, { where: "value > 0", orderBy: [{ field: "value" }] });
  expect(features.map(({ id }) => id)).toEqual([1, 2, 3]);
  expect(truncated).toBe(false);
  expect(countRequests.map(({ searchParams }) => searchParams.get("where"))).toEqual(["(value > 0)"]);
});

it("knows from an offset how many rows remain behind a silent reply", async () => {
  await using client = createHonua({ fetch: layerServer(1).fetch });
  const source = await client.open(addresses.geoservices);
  expect((await queryAll(source, { offset: 1 })).features.map(({ id }) => id)).toEqual([2, 3]);
});

it("collects up to a limit above what a silent layer sends at once", async () => {
  await using client = createHonua({ fetch: layerServer(1).fetch });
  const source = await client.open(addresses.geoservices);
  const idsWithin = async (limit: number) => (await queryAll(source, { limit })).features.map(({ id }) => id);
  expect(await idsWithin(2)).toEqual([1, 2]);
  expect(await idsWithin(5)).toEqual([1, 2, 3]);
});

it("does not count behind a page as long as its limit", async () => {
  const { fetch, countRequests } = layerServer(2);
  await using client = createHonua({ fetch });
  const source = await client.open(addresses.geoservices);
  expect(await source.query({ limit: 2 })).toMatchObject({ truncated: true, nextOffset: 2 });
  expect(countRequests).toEqual([]);
});

it("does not present rows as complete when the server refuses to count them", async () => {
  await using client = createHonua({ fetch: layerServer(3, { countStatus: 400 }).fetch });
  const source = await client.open(addresses.geoservices);
  await expect(queryAll(source)).rejects.toBeInstanceOf(HonuaHttpError);
});

it.each<{ name: string; cap: number; server: LayerServer; countRequestCount: number }>([
  { name: "a silent reply with every row", cap: 3, server: {}, countRequestCount: 1 },
  { name: "a server that does not count", cap: 3, server: { counts: false }, countRequestCount: 1 },
  {
    name: "a reply that says that nothing remains",
    cap: 3,
    server: { signal: "top-level transfer limit" },
    countRequestCount: 0,
  },
  {
    name: "a last page after one with a mark",
    cap: 2,
    server: { signal: "transfer limit under properties" },
    countRequestCount: 0,
  },
])("reads a layer once, and counts it only when needed: $name", async ({ cap, server, countRequestCount }) => {
  const { fetch, countRequests } = layerServer(cap, server);
  await using client = createHonua({ fetch });
  const collected = await queryAll(await client.open(addresses.geoservices));
  expect(collected.features.map(({ id }) => id)).toEqual([1, 2, 3]);
  expect(collected.truncated).toBe(false);
  expect(countRequests).toHaveLength(countRequestCount);
});

it("reads on when the server splits the requested OData rows over linked pages", async () => {
  const [serverPage, requested, total] = [2, 3, 7];
  const fetch = async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    const start = Number(url.searchParams.get("$skip") ?? 0);
    const wanted = Number(url.searchParams.get("$top"));
    const value = odataRowsFrom(start, Math.min(start + Math.min(wanted, serverPage), total));
    url.searchParams.set("$skip", String(start + serverPage));
    url.searchParams.set("$top", String(wanted - serverPage));
    return Response.json({ value, ...(wanted > serverPage && value.length ? { "@odata.nextLink": url.href } : {}) });
  };
  await using client = createHonua({ fetch });
  const source = await client.open(addresses.odata, { protocol: "odata" });
  const limited = await queryAll(source, { limit: requested });
  expect(limited).toMatchObject({ truncated: true, features: [{ id: 1 }, { id: 2 }, { id: 3 }] });

  const ids: unknown[] = [];
  let page = await source.query({ limit: requested });
  ids.push(...page.features.map(({ id }) => id));
  while (page.nextPage) {
    page = await page.nextPage();
    ids.push(...page.features.map(({ id }) => id));
  }
  expect(ids).toEqual([1, 2, 3, 4, 5, 6, 7]);
  expect(page.truncated).toBe(false);
});

it("treats a full page as complete when the server says nothing remains", async () => {
  await using client = createHonua({
    fetch: async () => Response.json({ features: rows, exceededTransferLimit: false }),
  });
  const source = await client.open(addresses.geoservices);
  expect((await source.query({ limit: rows.length })).truncated).toBe(false);
});

it("does not present shortened server statistics as the whole answer", async () => {
  const groups = [{ attributes: { value: 2, stat_count: 1 } }];
  const read = pagedServer("geoservices", "top-level transfer limit");
  await using client = createHonua({ fetch: read });
  const source = await client.open(addresses.geoservices);
  const provider = createSourceAggregationProvider(source, {
    fetch: async () => Response.json({ features: groups, exceededTransferLimit: true }),
  });
  const result = await provider.aggregate({ kind: "groupBy", field: "value" });
  expect(result?.groups).toHaveLength(3);
  expect(result?.totalCount).toBe(3);
});

it("reports a shortened OData collection page", async () => {
  const client = createHonua({ baseUrl: "https://example.test", fetch: pagedServer("odata", "OData count") });
  const page = await queryODataCollection(client, "Roads");
  expect(page.truncated).toBe(true);
  const last = await queryODataCollection(client, "Roads", { skip: 2 });
  expect(last.truncated).toBe(false);
});

it("says that the rows changed when some are deleted while a silent layer is read", async () => {
  let deleted = false;
  const { fetch } = layerServer(1);
  await using client = createHonua({
    fetch: async (input) => {
      const offset = Number(new URL(String(input)).searchParams.get("resultOffset"));
      return deleted && offset > 0 ? Response.json({ features: [] }) : fetch(String(input));
    },
  });
  const first = await (await client.open(addresses.geoservices)).query();
  deleted = true;
  await expect(first.nextPage?.()).rejects.toMatchObject({
    code: "honua.query.rows_changed",
    message: expect.stringContaining("changed during the read"),
  });
});
