import { HonuaCapabilityNotSupportedError, HonuaValidationError, createHonua } from "@honua/sdk";
import { queryODataCollection } from "@honua/sdk/odata";
import { queryAll } from "@honua/sdk/query";
import { describe, expect, it } from "vitest";
import { openGrpcLayer } from "./support/grpc-server.js";
import { COLLECTION, strictOgcServer } from "./support/ogc-server.js";

const SPELLINGS = [
  3857,
  "3857",
  "EPSG:3857",
  "urn:ogc:def:crs:EPSG::3857",
  "http://www.opengis.net/def/crs/EPSG/0/3857",
];
const WGS84_SPELLINGS = [4326, "EPSG:4326", "urn:ogc:def:crs:EPSG::4326", "OGC:CRS84", "urn:ogc:def:crs:OGC:1.3:CRS84"];
const LAYER = "https://gis.test/rest/services/roads/FeatureServer/0";
const GEOJSON = { type: "FeatureCollection", features: [] };

/** A client whose server gives one reply, and the parameters of the last request. */
function answering(body: object, headers?: HeadersInit) {
  const sent: URLSearchParams[] = [];
  const client = createHonua({
    fetch: async (input) => {
      sent.push(new URL(String(input)).searchParams);
      return Response.json(body, { headers });
    },
  });
  return { client, sent };
}

const square = (x: number, size: number) => [
  [x, 0],
  [x, size],
  [x + size, size],
  [x + size, 0],
  [x, 0],
];

describe("GeoServices", () => {
  it.each(SPELLINGS)("reads and names the coordinates asked for as %s", async (crs) => {
    const reply = { spatialReference: { wkid: 102100, latestWkid: 3857 }, features: [{ geometry: { x: 5, y: 6 } }] };
    const { client, sent } = answering(reply);
    const result = await (await client.open(LAYER)).query({ crs });
    expect(sent[0].get("outSR")).toBe("3857");
    expect(sent[0].get("f")).toBe("json");
    expect(result.crs).toBe("EPSG:3857");
    expect(result.features[0].geometry).toEqual({ type: "Point", coordinates: [5, 6] });
  });

  it.each([undefined, ...WGS84_SPELLINGS])("returns longitude and latitude for %s", async (crs) => {
    const { client, sent } = answering(GEOJSON);
    const source = await client.open(LAYER);
    expect((await source.query({ crs })).crs).toBe("OGC:CRS84");
    expect((await queryAll(source, { crs })).crs).toBe("OGC:CRS84");
    expect(sent[0].get("outSR")).toBe("4326");
    expect(sent[0].get("f")).toBe("geojson");
  });
});

describe("the geometry of a GeoServices reply", () => {
  it("keeps the parts, holes and dates that a GeoJSON reply would have", async () => {
    const hole = square(12, 1).reverse();
    const { client } = answering({
      spatialReference: { wkid: 26904 },
      fields: [{ name: "seen", type: "esriFieldTypeDate" }],
      features: [
        { attributes: { seen: 1767226200000 }, geometry: { rings: [square(0, 5), square(10, 5), hole] } },
        { attributes: { seen: null }, geometry: { rings: [square(10, 5), hole] } },
      ],
    });
    const { features } = await (await client.open(LAYER)).query({ crs: 26904 });
    expect(features[0].geometry).toEqual({
      type: "MultiPolygon",
      coordinates: [[square(0, 5)], [square(10, 5), hole]],
    });
    expect(features[1].geometry).toEqual({ type: "Polygon", coordinates: [square(10, 5), hole] });
    expect(features.map(({ properties }) => properties?.seen)).toEqual(["2026-01-01T00:10:00Z", null]);
  });

  it("refuses coordinates in another system than the one asked for", async () => {
    const { client } = answering({ spatialReference: { wkid: 4326 }, features: [{ geometry: { x: 5, y: 6 } }] });
    await expect((await client.open(LAYER)).query({ crs: 3857 })).rejects.toBeInstanceOf(
      HonuaCapabilityNotSupportedError,
    );
  });
});

describe("OGC API Features", () => {
  const classes = ["http://www.opengis.net/spec/ogcapi-features-2/1.0/conf/crs"];

  it.each(SPELLINGS)("asks for %s by its address and reads the name from the reply", async (crs) => {
    const server = strictOgcServer({ classes, extensions: ["crs"], contentCrs: SPELLINGS[4] as string });
    const source = await createHonua({ fetch: server.fetch }).open(COLLECTION);
    expect((await source.query({ crs })).crs).toBe("EPSG:3857");
    expect(server.itemRequests()[0].searchParams.get("crs")).toBe("http://www.opengis.net/def/crs/EPSG/0/3857");
  });

  it.each(WGS84_SPELLINGS)("keeps longitude before latitude for %s", async (crs) => {
    const server = strictOgcServer();
    const source = await createHonua({ fetch: server.fetch }).open(COLLECTION);
    expect((await source.query({ crs })).crs).toBe("OGC:CRS84");
    expect(server.itemRequests()[0].searchParams.has("crs")).toBe(false);
  });

  it("says when the server has only its default system", async () => {
    const source = await createHonua({ fetch: strictOgcServer().fetch }).open(COLLECTION);
    await expect(source.query({ crs: 3857 })).rejects.toBeInstanceOf(HonuaCapabilityNotSupportedError);
  });
});

describe("OData", () => {
  const crs = { type: "name", properties: { name: "EPSG:26904" } };
  const rows = { value: [{ ObjectId: 1, Geometry: { type: "Point", coordinates: [5, 6], crs } }] };

  it("names the system in which the layer is stored", async () => {
    const source = await answering(rows).client.open("https://gis.test/odata/Roads");
    expect((await source.query()).crs).toBe("EPSG:26904");
    expect((await source.query({ crs: 26904 })).crs).toBe("EPSG:26904");
    const { client } = answering(rows);
    const options = { basePath: "https://gis.test/odata" };
    expect((await queryODataCollection(client, "Roads", options)).crs).toBe("EPSG:26904");
  });

  it("refuses to convert the coordinates", async () => {
    const source = await answering(rows).client.open("https://gis.test/odata/Roads");
    await expect(source.query({ crs: 4326 })).rejects.toBeInstanceOf(HonuaCapabilityNotSupportedError);
  });
});

it("asks for and names the system over gRPC", async () => {
  const { source, requests } = openGrpcLayer(({ outSr }) => ({ spatialReference: outSr, features: [{ id: 1n }] }));
  expect((await source.query({ crs: "urn:ogc:def:crs:EPSG::3857" })).crs).toBe("EPSG:3857");
  expect((await source.query()).crs).toBe("OGC:CRS84");
  expect((await source.query({ crs: 3857, limit: 0 })).crs).toBe("EPSG:3857");
  expect(requests.map(({ outSr }) => outSr?.wkid)).toEqual([3857, 4326]);
});

it("refuses coordinates in another system than the one asked for over gRPC", async () => {
  const { source } = openGrpcLayer(() => ({ spatialReference: { wkid: 4326 }, features: [{ id: 1n }] }));
  await expect(source.query({ crs: 3857 })).rejects.toBeInstanceOf(HonuaCapabilityNotSupportedError);
});

it("asks a WFS for the system and names the one it used", async () => {
  const { client, sent } = answering({ ...GEOJSON, crs: { properties: { name: "urn:ogc:def:crs:EPSG::3857" } } });
  const source = await client.open("https://gis.test/wfs", { protocol: "wfs", typeName: "roads" });
  expect((await source.query({ crs: 3857 })).crs).toBe("EPSG:3857");
  expect(sent[0].get("srsName")).toBe("EPSG:3857");
});

it("names longitude and latitude for rows held in memory", async () => {
  const source = await createHonua().open({ features: [] });
  expect((await source.query()).crs).toBe("OGC:CRS84");
});

it("refuses a system that it cannot read", async () => {
  const { client, sent } = answering(GEOJSON);
  await expect((await client.open(LAYER)).query({ crs: "NAD83 / UTM zone 4N" })).rejects.toBeInstanceOf(
    HonuaValidationError,
  );
  expect(sent).toEqual([]);
});
