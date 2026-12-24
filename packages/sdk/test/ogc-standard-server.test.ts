import { HonuaCapabilityNotSupportedError, createHonua, filter } from "@honua/sdk";
import { queryAll } from "@honua/sdk/query";
import type { Polygon } from "geojson";
import { describe, expect, it, vi } from "vitest";
import { COLLECTION, FILTER_CLASSES, ROADS, strictOgcServer } from "./support/ogc-server.js";

const IDS = ROADS.map(({ id }) => id);
const NEAR: Polygon = {
  type: "Polygon",
  coordinates: [
    [
      [0, 0],
      [5, 0],
      [5, 20],
      [0, 0],
    ],
  ],
};

async function openStrict(options?: Parameters<typeof strictOgcServer>[0]) {
  const server = strictOgcServer(options);
  const source = await createHonua({ fetch: server.fetch, retries: 0 }).open(COLLECTION);
  return { ...server, source };
}

describe("a server that has only the core of OGC API Features", () => {
  it("answers a query for every row", async () => {
    const { source } = await openStrict();
    expect((await queryAll(source)).features.map(({ id }) => id)).toEqual(IDS);
  });

  it("keeps the chosen fields and leaves out the shapes", async () => {
    const { source } = await openStrict();
    const { features } = await source.query({ fields: ["name"], includeGeometry: false, limit: 1 });
    expect(features).toEqual([{ type: "Feature", id: 1, geometry: null, properties: { name: "Ala Moana" } }]);
  });

  it("counts without reading the rows", async () => {
    const { source, itemRequests } = await openStrict();
    expect(await source.count({ bbox: [2, 0, 3, 20], fields: ["name"] })).toBe(2);
    expect(itemRequests().map(({ search }) => search)).toEqual(["?bbox=2%2C0%2C3%2C20&limit=1"]);
  });

  it("finds the extent", async () => {
    const { source } = await openStrict();
    expect(await source.extent()).toEqual([1, 10, 3, 10]);
  });

  it("selects by box and by time", async () => {
    const { source, itemRequests } = await openStrict();
    const time = ["2026-01-01T00:00:00Z", new Date("2026-02-01T00:00:00Z")] as const;
    const { features } = await source.query({ bbox: [2, 0, 2, 20], time });
    expect(features.map(({ id }) => id)).toEqual([2]);
    expect(itemRequests()[0].searchParams.get("datetime")).toBe("2026-01-01T00:00:00Z/2026-02-01T00:00:00.000Z");
  });
});

describe("a server without extensions", () => {
  it.each([
    ["filter", { filter: filter.eq("name", "Beretania") }],
    ["filter", { where: "name = 'Beretania'" }],
    ["intersects", { intersects: NEAR }],
    ["within", { within: NEAR }],
    ["orderBy", { orderBy: [{ field: "name" }] }],
    ["offset", { offset: 1 }],
  ])("says that it has no %s", async (capability, query) => {
    const { source, itemRequests } = await openStrict();
    const refusal = source.query(query);
    await expect(refusal).rejects.toBeInstanceOf(HonuaCapabilityNotSupportedError);
    await expect(refusal).rejects.toThrow(capability);
    expect(itemRequests()).toEqual([]);
  });

  it("describes the collection and does not claim to stream", async () => {
    const { source } = await openStrict();
    const metadata = await source.inspect();
    expect(metadata.bbox).toEqual([1, 10, 3, 10]);
    expect(metadata.capabilities.stream).toBe(false);
    expect(() => source.stream()).toThrow(HonuaCapabilityNotSupportedError);
  });
});

describe("a server that says it filters", () => {
  const server = { classes: FILTER_CLASSES, extensions: ["filter", "filter-lang"] };

  it("receives the filter and the shape as one CQL2 expression", async () => {
    const { source, itemRequests, requests } = await openStrict(server);
    const query = { filter: filter.eq("name", "Beretania"), intersects: NEAR };
    const { receipt } = await source.query(query);
    await source.query(query);
    const { searchParams } = itemRequests()[0];
    expect(searchParams.get("filter")).toBe(
      "name = 'Beretania' AND S_INTERSECTS(geometry,POLYGON((0 0,5 0,5 20,0 0)))",
    );
    expect(searchParams.get("filter-lang")).toBe("cql2-text");
    expect(receipt.pushdown).toEqual(expect.arrayContaining(["filter", "intersects"]));
    expect(requests.filter(({ pathname }) => pathname === "/api/conformance")).toHaveLength(1);
  });

  it("refuses a spatial relation that the server does not list", async () => {
    const { source } = await openStrict(server);
    await expect(source.query({ within: NEAR })).rejects.toBeInstanceOf(HonuaCapabilityNotSupportedError);
  });
});

const UNLISTED = {
  classes: FILTER_CLASSES.filter((name) => !name.endsWith("spatial-functions")),
  extensions: ["filter", "filter-lang"],
};

describe("a server that filters by CQL2 and does not list its spatial functions", () => {
  const filtersOf = (requests: readonly URL[]) => requests.map(({ searchParams }) => searchParams.get("filter"));

  it("is asked once whether it has them, and then selects by a shape", async () => {
    const { source, itemRequests } = await openStrict(UNLISTED);
    expect((await source.inspect()).capabilities.spatialFilter).toBe(true);
    await source.query({ intersects: NEAR });
    await source.count({ intersects: NEAR });
    expect(filtersOf(itemRequests())).toEqual([
      "S_INTERSECTS(geometry,POINT(0 0))",
      "S_INTERSECTS(geometry,POLYGON((0 0,5 0,5 20,0 0)))",
      "S_INTERSECTS(geometry,POLYGON((0 0,5 0,5 20,0 0)))",
    ]);
  });

  it.each([400, 501])(
    "says that it has no intersects when the server answers %i, and inspect() agrees",
    async (refusal) => {
      const { source, itemRequests } = await openStrict({ ...UNLISTED, functions: [], refusal });
      for (let turn = 0; turn < 2; turn += 1) {
        await expect(source.query({ intersects: NEAR })).rejects.toBeInstanceOf(HonuaCapabilityNotSupportedError);
      }
      expect((await source.inspect()).capabilities.spatialFilter).toBe(false);
      expect(itemRequests()).toHaveLength(1);
    },
  );

  it("asks again after a failure that says nothing about the functions", async () => {
    const failing = { ...UNLISTED, functions: [] as string[], refusal: 503 };
    const { source } = await openStrict(failing);
    await expect(source.query({ intersects: NEAR })).rejects.toMatchObject({ status: 503 });
    failing.functions.push("S_INTERSECTS");
    expect((await source.query({ intersects: NEAR })).features).not.toEqual([]);
  });
});

it("keeps the error of another part of a filter with a shape", async () => {
  const { source } = await openStrict(UNLISTED);
  const query = { intersects: NEAR, where: "S_NOPE(geometry)" };
  await expect(source.query(query)).rejects.toMatchObject({ status: 400 });
});

it.each([
  ["has no filters", [], false],
  ["lists the functions", FILTER_CLASSES, true],
])(
  "inspect() tells whether a shape can select when the server %s, without reading rows",
  async (_name, classes, expected) => {
    const { source, itemRequests } = await openStrict({ classes });
    expect((await source.inspect()).capabilities.spatialFilter).toBe(expected);
    expect(itemRequests()).toEqual([]);
  },
);

it("inspect() does not claim a spatial filter over WFS, where a shape is refused", async () => {
  const feature = { type: "Feature", id: 1, geometry: null, properties: {} };
  const reply = async (address: string | URL | Request) =>
    new URL(address instanceof Request ? address.url : address).searchParams.has("request")
      ? Response.json({ type: "FeatureCollection", features: [feature] })
      : new Response("Missing required 'request' parameter", { status: 400 });
  const source = await createHonua({ fetch: reply }).open("https://ogc.test/wfs", { protocol: "wfs" });
  await expect(source.query({ intersects: NEAR })).rejects.toBeInstanceOf(HonuaCapabilityNotSupportedError);
  expect((await source.inspect()).capabilities.spatialFilter).toBe(false);
});

it("orders the rows and starts at an offset where the server can", async () => {
  const classes = ["http://honua.dev/spec/ogcapi-features/1.0/conf/properties-parameter"];
  const { source, itemRequests } = await openStrict({ classes, extensions: ["sortby", "offset", "properties"] });
  const orderBy = [{ field: "lanes", dir: "desc" }, { field: "name" }] as const;
  const { receipt } = await source.query({ orderBy, offset: 1, limit: 1, fields: ["name"] });
  expect(decodeURIComponent(itemRequests()[0].search)).toBe("?limit=1&offset=1&sortby=-lanes,name&properties=name");
  expect(receipt.pushdown).toEqual(["limit", "offset", "orderBy", "fields"]);
});

it("stops at once when a query is cancelled that waits for what the server supports, and leaves the others", async () => {
  const server = strictOgcServer({ classes: FILTER_CLASSES, extensions: ["filter", "filter-lang"] });
  let answer = () => {};
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  const isAsked = vi.fn();
  const client = createHonua({
    retries: 0,
    fetch: async (input, init) => {
      if (!String(input).includes("/conformance")) return server.fetch(input, init);
      isAsked();
      await answered;
      return server.fetch(input, init);
    },
  });
  const source = await client.open(COLLECTION);
  const cancelled = new AbortController();
  const query = { filter: filter.eq("name", "Beretania") };
  const stopped = source.query(query, { signal: cancelled.signal }).catch((error: Error) => error.name);
  const kept = source.query(query);
  await vi.waitFor(() => expect(isAsked).toHaveBeenCalled());
  cancelled.abort();
  const turns = new Promise((resolve) => setTimeout(resolve, 0, "still waits"));
  expect(await Promise.race([stopped, turns])).toBe("HonuaAbortError");
  answer();
  expect((await kept).features).not.toHaveLength(0);
});
