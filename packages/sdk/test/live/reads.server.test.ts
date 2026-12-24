import type { HonuaClient } from "@honua/sdk";
import { HonuaError, filter } from "@honua/sdk";
import { createAdminClient } from "@honua/sdk/admin";
import { queryODataCollection } from "@honua/sdk/odata";
import { queryAll } from "@honua/sdk/query";
import type { Polygon } from "geojson";
import { afterAll, beforeAll, expect, it } from "vitest";
import { bboxToGeometry } from "../../src/bbox-geometry.js";
import { LAYERS, environment, expected, storedExtent } from "./environment.js";
import { type Transport, connect, idsHash, objectIdField, objectIdOf, openLayer } from "./sources.js";

const TRANSPORTS = ["geoservices-rest", "ogc-features", "odata", "grpc", "wfs", "stac"] as const;
const points = expected.layers.points_50k;
const { group3, group3InView } = expected.queries;
const UNSUPPORTED = { code: "honua.capability.unsupported" };
const SELECT_BY_SHAPE: readonly Transport[] = ["geoservices-rest", "ogc-features", "odata", "grpc"];
const GROUP_3 = filter.eq("category", "group-3");
/** STAC serves ten rows a page, so it reads a small layer. */
const layerToReadIn = (transport: Transport) => (transport === "stac" ? "edge" : "points_50k");

let client: HonuaClient;
beforeAll(() => {
  client = connect();
});
afterAll(() => client.dispose());

const open = (transport: Transport, layer: Parameters<typeof openLayer>[0]["layer"] = "points_50k") =>
  openLayer({ transport, layer, client });

/** A case that the SDK or the server still gets wrong. It must fail, so that the fix also removes it from this list. */
const each = (name: string, broken: readonly Transport[], test: (transport: Transport) => Promise<void>) => {
  for (const transport of TRANSPORTS) {
    const register = broken.includes(transport) ? it.fails : it;
    register(`${name} over ${transport}`, () => test(transport));
  }
};

it("reaches a healthy server and reads its version", async () => {
  const admin = createAdminClient(client);
  expect((await admin.health()).status).toBeTruthy();
  expect((await admin.compatibility()).serverVersion).toBeTruthy();
});

each("says that more rows remain after the first page", [], async (transport) => {
  const page = await (await open(transport)).query();
  expect(page.truncated).toBe(true);
  expect(page.features.length).toBeGreaterThan(0);
  expect(page.features.length).toBeLessThan(points.count);
});

each("reads every row once", [], async (transport) => {
  const layer = layerToReadIn(transport);
  const { features, truncated } = await queryAll(await open(transport, layer));
  expect(truncated).toBe(false);
  expect(features).toHaveLength(expected.layers[layer].count);
  expect(idsHash(features)).toBe(expected.layers[layer].idsSha256);
});

each("says that a limited collection is partial", [], async (transport) => {
  const limit = 1_500;
  const { features, truncated } = await queryAll(await open(transport), { limit });
  expect(features).toHaveLength(limit);
  expect(truncated).toBe(true);
});

each("reads on past a limit that is larger than a page of the server", [], async (transport) => {
  const limit = transport === "stac" ? 100 : 5_000;
  const layer = layerToReadIn(transport);
  const ids = new Set<string>();
  let page = await (await open(transport, layer)).query({ limit });
  for (const row of page.features) ids.add(objectIdOf(row));
  while (page.nextPage) {
    page = await page.nextPage();
    for (const row of page.features) ids.add(objectIdOf(row));
  }
  expect(ids.size).toBe(expected.layers[layer].count);
});

each("counts every row", [], async (transport) => {
  const layer = layerToReadIn(transport);
  expect(await (await open(transport, layer)).count()).toBe(expected.layers[layer].count);
});

each("counts filtered rows or says that it cannot", [], async (transport) => {
  const count = (await open(transport)).count({ filter: GROUP_3 });
  if (transport === "stac") await expect(count).rejects.toMatchObject(UNSUPPORTED);
  else expect(await count).toBe(group3.count);
});

each("finds the extent", [], async (transport) => {
  const extent = await (await open(transport, "edge")).extent();
  const stored = await storedExtent("edge");
  expect(extent).toHaveLength(stored.length);
  for (const [i, bound] of stored.entries()) expect(extent?.[i]).toBeCloseTo(bound, 6);
});

it("reports the extent of an OGC collection from its description", async () => {
  const { bbox } = await (await open("ogc-features")).inspect();
  expect(bbox).toHaveLength(4);
  for (const bound of bbox ?? []) expect(bound).toEqual(expect.any(Number));
});

it("reports the fields of an OGC collection from the list that it links to", async () => {
  const { fields } = await (await open("ogc-features")).inspect();
  const types = Object.fromEntries(fields.map(({ name, type }) => [name, type]));
  expect(types).toMatchObject({ name: "string", amount: "number", enabled: "boolean", observed_at: "date" });
  expect(types).not.toHaveProperty("shape");
});

it.each(["geoservices-rest", "grpc"] as const)("reports over %s that the server sends changes", async (transport) => {
  const { url = "" } = await open("geoservices-rest");
  const { origin, pathname } = new URL(url);
  const stated = await fetch(`${origin}${pathname.split("/rest/")[0]}/api/v1/streaming/features/capabilities`);
  const { data } = (await stated.json()) as { data: { enabled: boolean } };
  expect((await (await open(transport)).inspect()).capabilities.stream).toBe(data.enabled);
});

each("returns only the selected fields", [], async (transport) => {
  const { features } = await (await open(transport)).query({ fields: ["name", "amount"], limit: 3 });
  expect(features).toHaveLength(3);
  for (const { properties } of features) {
    expect(properties).toMatchObject({ name: expect.any(String), amount: expect.any(Number) });
    expect(properties).not.toHaveProperty("category");
  }
});

const REFUSED_IN_VIEW: readonly Transport[] = ["stac"];
each("selects rows in a view exactly or says that it cannot", [], async (transport) => {
  const inView = queryAll(await open(transport), { filter: GROUP_3, bbox: group3InView.bbox });
  if (REFUSED_IN_VIEW.includes(transport)) {
    await expect(inView).rejects.toMatchObject(UNSUPPORTED);
    return;
  }
  const { features } = await inView;
  expect(features).toHaveLength(group3InView.count);
  expect(idsHash(features)).toBe(group3InView.idsSha256);
});

const RELATED: readonly Transport[] = ["geoservices-rest", "grpc"];
it.each(TRANSPORTS)(
  "selects the rows that a shape intersects over %s, or says before that it cannot",
  async (transport) => {
    const source = await open(transport);
    const { capabilities } = await source.inspect();
    const selection = queryAll(source, { filter: GROUP_3, intersects: bboxToGeometry(group3InView.bbox) });
    expect(capabilities.spatialFilter).toBe(SELECT_BY_SHAPE.includes(transport));
    if (!capabilities.spatialFilter) return expect(selection).rejects.toMatchObject(UNSUPPORTED);
    const { features } = await selection;
    expect(features).toHaveLength(group3InView.count);
    expect(idsHash(features)).toBe(group3InView.idsSha256);
  },
);

it.each(RELATED)("selects the rows within a shape over %s", async (transport) => {
  const within = bboxToGeometry(group3InView.bbox);
  const { features } = await queryAll(await open(transport), { filter: GROUP_3, within });
  expect(idsHash(features)).toBe(group3InView.idsSha256);
});

it.each(RELATED)("selects the zone that contains a place over %s", async (transport) => {
  const zones = await open(transport, "zones_utm");
  const [zone] = (await zones.query({ limit: 1 })).features;
  const [corner, , opposite] = (zone.geometry as Polygon).coordinates[0];
  const middle = [(corner[0] + opposite[0]) / 2, (corner[1] + opposite[1]) / 2];
  const { features } = await zones.query({ contains: { type: "Point", coordinates: middle } });
  expect(features.map(objectIdOf)).toContain(objectIdOf(zone));
  expect(features.length).toBeLessThan(expected.layers.zones_utm.count);
});

each("explains that a layer is missing", [], async (transport) => {
  const { protocol, url = "" } = await open(transport);
  const missing = await client.open(
    transport === "wfs"
      ? { url, protocol, typeName: "sdk_conformance:no_such_layer" }
      : { url: url.replace(String(LAYERS.points_50k), "79999"), protocol },
  );
  await expect(missing.query()).rejects.toBeInstanceOf(HonuaError);
});

it("opens one layer by its name and by its address", async () => {
  const byName = client.layer("sdk_conformance", LAYERS.edge);
  const byAddress = await open("geoservices-rest", "edge");
  expect(byAddress.id).toBe(byName.id);
  expect((await byName.inspect()).fields.map(({ name }) => name)).toEqual(expect.arrayContaining(["note", "amount"]));
  const window = { orderBy: [{ field: "objectid" }], offset: 1, limit: 2 };
  const rows = (await byName.query(window)).features;
  expect(rows).toHaveLength(2);
  expect((await byAddress.query(window)).features).toEqual(rows);
  expect((await queryAll(byName, window)).features).toEqual(rows);
});

it("reads the same rows through both OData calls", async () => {
  const layerId = LAYERS.points_50k;
  const query = { filter: filter.and(filter.eq("LayerId", layerId), filter.eq("name", "point 1")) };
  const source = await client.open(`${environment.proxyUrl}/odata/Features`, { protocol: "odata" });
  expect((await source.inspect()).capabilities.edit).toBe(false);
  const { features } = await source.query(query);
  expect(features.map(({ id }) => id)).toEqual([`${layerId}:${points.firstId}`]);
  expect((await queryODataCollection(client, "Features", query)).features).toEqual(features);
});

it("finds a layer among the OGC collections", async () => {
  const address = `${environment.proxyUrl}/ogc/features/collections`;
  const response = await fetch(address, { headers: { "X-API-Key": environment.apiKey } });
  expect(response.ok).toBe(true);
  const { collections } = (await response.json()) as { collections: { id: string }[] };
  const id = String(LAYERS.edge);
  expect(collections.map((collection) => collection.id)).toContain(id);
  const source = await client.open(`${address}/${id}`);
  expect((await source.inspect()).id).toBeTruthy();
  const { features } = await source.query({ limit: 2 });
  expect(features).toHaveLength(2);
});

it("orders rows and starts at an offset", async () => {
  const lastId = points.firstId + points.count - 1;
  for (const transport of ["geoservices-rest", "ogc-features", "odata", "grpc", "wfs"] as const) {
    const orderBy = [{ field: objectIdField(transport), dir: "desc" as const }];
    const { features } = await (await open(transport)).query({ orderBy, offset: 5, limit: 3 });
    expect(features.map((row) => Number(objectIdOf(row)))).toEqual([lastId - 5, lastId - 6, lastId - 7]);
  }
});
