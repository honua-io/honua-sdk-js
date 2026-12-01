import { expect, it, vi } from "vitest";

import {
  HonuaSessionDataError,
  type HonuaSessionFile,
  parseCsvFeatures,
  parseGeoJsonFeatures,
  readSessionDataFile,
  readSessionDataUrl,
  sessionDataFormat,
} from "../src/web-components/index.js";

const POINTS = JSON.stringify({
  type: "FeatureCollection",
  features: [
    { type: "Feature", geometry: { type: "Point", coordinates: [-157.8, 21.3] }, properties: { name: "A" } },
    { type: "Feature", geometry: null, properties: { name: "No geometry" } },
  ],
});

function file(name: string, text: string, size = text.length): HonuaSessionFile {
  return {
    name,
    size,
    text: async () => text,
    arrayBuffer: async () => new TextEncoder().encode(text).buffer as ArrayBuffer,
  };
}

async function failure(promise: Promise<unknown>): Promise<HonuaSessionDataError> {
  const error = await promise.then(
    () => undefined,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(HonuaSessionDataError);
  return error as HonuaSessionDataError;
}

it("sessionDataFormat: recognises formats by extension, ignoring query and fragment", () => {
  expect(sessionDataFormat("parcels.GeoJSON")).toBe("geojson");
  expect(sessionDataFormat("https://example.test/a/sites.csv?token=x#top")).toBe("csv");
  expect(sessionDataFormat("buildings.parquet")).toBe("geoparquet");
  expect(sessionDataFormat("basemap.pmtiles")).toBe("pmtiles");
  expect(sessionDataFormat("notes.txt")).toBeUndefined();
  expect(sessionDataFormat("README")).toBeUndefined();
});

it("parseGeoJsonFeatures: accepts a collection, a single feature and a bare geometry", () => {
  expect(parseGeoJsonFeatures("a", POINTS, 10).features).toHaveLength(2);
  const feature = JSON.stringify({
    type: "Feature",
    geometry: { type: "Point", coordinates: [1, 2] },
    properties: null,
  });
  expect(parseGeoJsonFeatures("b", feature, 10).features[0]?.properties).toEqual({});
  const geometry = JSON.stringify({
    type: "LineString",
    coordinates: [
      [0, 0],
      [1, 1],
    ],
  });
  expect(parseGeoJsonFeatures("c", geometry, 10).features[0]?.geometry?.type).toBe("LineString");
});

it("parseGeoJsonFeatures: rejects malformed JSON, non-GeoJSON, projected coordinates and empty collections", () => {
  expect(() => parseGeoJsonFeatures("bad", "{", 10)).toThrow('"bad" is not valid JSON.');
  expect(() => parseGeoJsonFeatures("obj", '{"hello":1}', 10)).toThrow('"obj" is not GeoJSON.');
  const projected = JSON.stringify({ type: "Point", coordinates: [500000, 2350000] });
  expect(() => parseGeoJsonFeatures("utm", projected, 10)).toThrow(/WGS84/);
  const empty = JSON.stringify({ type: "Point", coordinates: [] });
  expect(() => parseGeoJsonFeatures("empty", empty, 10)).toThrow(/WGS84/);
  const flatPolygon = JSON.stringify({ type: "Polygon", coordinates: [0, 0] });
  expect(() => parseGeoJsonFeatures("flat", flatPolygon, 10)).toThrow(/WGS84/);
  expect(() => parseGeoJsonFeatures("none", '{"type":"FeatureCollection","features":[]}', 10)).toThrow(
    "contains no features",
  );
});

it("parseGeoJsonFeatures: enforces the feature limit", () => {
  try {
    parseGeoJsonFeatures("big", POINTS, 1);
    expect.unreachable();
  } catch (error) {
    expect((error as HonuaSessionDataError).reason).toBe("too-many-features");
  }
});

it("parseCsvFeatures: builds points from latitude/longitude columns with quoted fields, CRLF and a BOM", () => {
  const csv = '﻿name,Latitude,Longitude,count\r\n"Ala Moana, Mall",21.29,-157.84,12\r\n"Say ""hi""",21.3,-157.85,\r\n';
  const { data, skippedRows } = parseCsvFeatures("sites.csv", csv, 10);
  expect(skippedRows).toBe(0);
  expect(data.features.map((feature) => feature.properties.name)).toEqual(["Ala Moana, Mall", 'Say "hi"']);
  expect(data.features[0]?.geometry).toEqual({ type: "Point", coordinates: [-157.84, 21.29] });
  expect(data.features[0]?.properties.count).toBe(12);
  expect(data.features[1]?.properties.count).toBeNull();
});

it("parseCsvFeatures: skips rows with missing or out-of-range coordinates and counts them", () => {
  const csv = "lat,lon\n21.3,-157.8\n,-157.8\n95,10\n";
  const { data, skippedRows } = parseCsvFeatures("s.csv", csv, 10);
  expect(data.features).toHaveLength(1);
  expect(skippedRows).toBe(2);
});

it("parseCsvFeatures: rejects CSV without coordinate columns or valid rows, and over the row limit", () => {
  expect(() => parseCsvFeatures("s.csv", "name,city\nA,B\n", 10)).toThrow(/latitude and longitude columns/);
  expect(() => parseCsvFeatures("s.csv", "lat,lon\nx,y\n", 10)).toThrow(/no rows with valid coordinates/);
  expect(() => parseCsvFeatures("s.csv", "lat,lon\n1,1\n2,2\n", 1)).toThrow(/more than 1 rows/);
});

it("readSessionDataFile: reads GeoJSON and CSV files locally", async () => {
  const geojson = await readSessionDataFile(file("points.geojson", POINTS));
  expect(geojson).toMatchObject({ kind: "features", format: "geojson", name: "points.geojson" });
  const csv = await readSessionDataFile(file("sites.csv", "lat,lon\n21.3,-157.8\nbad,row\n"));
  expect(csv).toMatchObject({ kind: "features", format: "csv", skippedRows: 1 });
});

it("readSessionDataFile: refuses an over-limit file before reading it", async () => {
  const text = vi.fn(async () => POINTS);
  const error = await failure(
    readSessionDataFile({ ...file("points.geojson", POINTS, 10_000), text }, { limits: { maxBytes: 1024 } }),
  );
  expect(error.reason).toBe("too-large");
  expect(error.message).toBe('"points.geojson" is larger than the 1 KB limit.');
  expect(text).not.toHaveBeenCalled();
});

it("readSessionDataFile: rejects an unsupported file type", async () => {
  expect((await failure(readSessionDataFile(file("notes.txt", "hi")))).reason).toBe("unsupported-format");
});

it("readSessionDataFile: reads GeoParquet only through a configured reader and wraps reader failures", async () => {
  expect((await failure(readSessionDataFile(file("b.parquet", "PAR1")))).reason).toBe("reader-missing");
  const read = vi.fn(async () => JSON.parse(POINTS));
  const layer = await readSessionDataFile(file("b.parquet", "PAR1"), {
    geoparquet: { read },
    limits: { maxFeatures: 5 },
  });
  expect(layer).toMatchObject({ kind: "features", format: "geoparquet" });
  expect(read).toHaveBeenCalledWith(
    expect.objectContaining({ name: "b.parquet", limit: 6, bytes: expect.any(Uint8Array) }),
  );
  const broken = { read: async () => Promise.reject(new Error("not parquet")) };
  expect((await failure(readSessionDataFile(file("b.parquet", "x"), { geoparquet: broken }))).reason).toBe(
    "invalid-content",
  );
});

it("readSessionDataFile: opens a local PMTiles archive through an object URL", async () => {
  const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:local/archive");
  const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockReturnValue(undefined);
  const layer = await readSessionDataFile(file("roads.pmtiles", ""));
  expect(layer).toMatchObject({ kind: "tiles", url: "pmtiles://blob:local/archive" });
  if (layer.kind === "tiles") layer.release?.();
  expect(revokeObjectURL).toHaveBeenCalledWith("blob:local/archive");
  createObjectURL.mockRestore();
  revokeObjectURL.mockRestore();
});

function response(body: string, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  return new Response(body, { status: init.status ?? 200, headers: init.headers ?? {} });
}

it("readSessionDataUrl: downloads GeoJSON with GET and no credentials", async () => {
  const fetch = vi.fn(async () => response(POINTS));
  const layer = await readSessionDataUrl("https://example.test/data/points.geojson", { fetch });
  expect(layer).toMatchObject({ kind: "features", name: "points.geojson" });
  expect(fetch).toHaveBeenCalledWith(
    "https://example.test/data/points.geojson",
    expect.objectContaining({ method: "GET", credentials: "omit" }),
  );
});

it("readSessionDataUrl: references a PMTiles URL without downloading it", async () => {
  const fetch = vi.fn();
  const layer = await readSessionDataUrl("https://tiles.example.test/roads.pmtiles", { fetch });
  expect(layer).toMatchObject({ kind: "tiles", url: "pmtiles://https://tiles.example.test/roads.pmtiles" });
  expect(fetch).not.toHaveBeenCalled();
});

it("readSessionDataUrl: stops a download over the byte limit, by header or by streamed size", async () => {
  const declared = vi.fn(async () => response(POINTS, { headers: { "content-length": "999999" } }));
  expect(
    (await failure(readSessionDataUrl("https://e.test/a.geojson", { fetch: declared, limits: { maxBytes: 100 } })))
      .reason,
  ).toBe("too-large");
  const streamed = vi.fn(async () => response(POINTS));
  expect(
    (await failure(readSessionDataUrl("https://e.test/a.geojson", { fetch: streamed, limits: { maxBytes: 100 } })))
      .reason,
  ).toBe("too-large");
});

it("readSessionDataUrl: reports unreachable URLs, HTTP errors and non-http schemes", async () => {
  const offline = vi.fn(async () => Promise.reject(new TypeError("Failed to fetch")));
  expect((await failure(readSessionDataUrl("https://e.test/a.csv", { fetch: offline }))).reason).toBe("unreachable");
  const missing = vi.fn(async () => response("", { status: 404 }));
  const notFound = await failure(readSessionDataUrl("https://e.test/a.csv", { fetch: missing }));
  expect(notFound.message).toBe('"https://e.test/a.csv" answered HTTP 404.');
  expect((await failure(readSessionDataUrl("file:///etc/data.csv"))).reason).toBe("invalid-url");
  expect((await failure(readSessionDataUrl("not a url"))).reason).toBe("invalid-url");
});

it("parseCsvFeatures: refuses a stray quote inside an unquoted field", () => {
  expect(() => parseCsvFeatures("s.csv", 'lat,lon,name\n21,-157,o"ops\n', 10)).toThrow(/malformed quoted field/);
});

it("parseGeoJsonFeatures: refuses a one-position line and an open polygon ring", () => {
  const line = JSON.stringify({ type: "LineString", coordinates: [[0, 0]] });
  expect(() => parseGeoJsonFeatures("line", line, 10)).toThrow(/WGS84/);
  const open = JSON.stringify({
    type: "Polygon",
    coordinates: [
      [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ],
    ],
  });
  expect(() => parseGeoJsonFeatures("open", open, 10)).toThrow(/WGS84/);
  const closed = JSON.stringify({
    type: "Polygon",
    coordinates: [
      [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 0],
      ],
    ],
  });
  expect(parseGeoJsonFeatures("closed", closed, 10).features).toHaveLength(1);
});
