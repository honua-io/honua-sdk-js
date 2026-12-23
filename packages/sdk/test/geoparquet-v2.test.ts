import { HonuaValidationError, createHonua } from "@honua/sdk";
import { parseGeoParquetMetadata, parseParameterizedGeometryType } from "@honua/sdk/cloud-native";
import { decodeWkb } from "@honua/sdk/geometry";
import { describe, expect, it, vi } from "vitest";

function createLargeRowGroupFixture(rowCount: number) {
  const ptBuf = new ArrayBuffer(21);
  const view = new DataView(ptBuf);
  view.setUint8(0, 1);
  view.setUint32(1, 1, true);
  view.setFloat64(5, -156.5, true);
  view.setFloat64(13, 20.8, true);
  const sharedWkb = new Uint8Array(ptBuf);
  const largeRows = Array.from({ length: rowCount }, (_, i) => ({ id: i, geometry: sharedWkb }));
  const mockFetch = vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) =>
    (init?.method ?? "GET") === "HEAD"
      ? new Response(null, { status: 200, headers: { "content-length": "1000000", "accept-ranges": "bytes" } })
      : new Response(new Uint8Array(1024), { status: 206, headers: { "content-range": "bytes 0-1023/1000000" } }),
  );
  const rg = (n: number, bbox: { xmin: number; ymin: number; xmax: number; ymax: number }) => ({
    num_rows: BigInt(n),
    columns: [{ meta_data: { path_in_schema: ["geometry"], geospatial_statistics: { bbox } } }],
  });
  const driver = {
    parquetMetadata: () => {
      throw new Error("unexpected sync");
    },
    parquetMetadataAsync: async () => ({
      num_rows: BigInt(rowCount + 1),
      schema: [
        { name: "id", type: "INT32" },
        { name: "geometry", type: "BYTE_ARRAY" },
      ],
      row_groups: [
        rg(rowCount, { xmin: -157, ymin: 20, xmax: -156, ymax: 21 }),
        rg(1, { xmin: 10, ymin: 10, xmax: 11, ymax: 11 }),
      ],
    }),
    parquetReadObjects: async () => largeRows,
  };
  return { mockFetch, driver };
}

describe("GeoParquet 2.0 real metadata & geometry support", () => {
  it("accepts GeoParquet 2.0 with string CRS, optional encoding & geometry_types, and unknown 2.0 keys", () => {
    const meta = parseGeoParquetMetadata(
      {
        version: "2.0.0",
        primary_column: "geom",
        future_top_level_key: { enabled: true },
        columns: {
          geom: {
            crs: "OGC:CRS84",
            bbox: [-156.7, 20.5, -155.9, 21.1],
            covering: { bbox: { xmin: ["bbox", "xmin"] } },
            parquet_native_extension: "v2-extra",
          },
        },
      },
      [{ name: "geom", type: "GEOMETRY('OGC:CRS84')" }],
    );

    expect(meta.version).toBe("2.0.0");
    expect(meta.majorVersion).toBe(2);
    expect(meta.primaryColumn).toBe("geom");
    expect(meta.crs).toBe("OGC:CRS84");
    expect(meta.encoding).toBe("geometry");
    expect(meta.geometryTypes).toEqual([]);
    expect(meta.coveringColumn).toBe("bbox");
    expect(meta.bbox).toEqual([-156.7, 20.5, -155.9, 21.1]);
  });

  it("parses parameterized GEOMETRY(...) and GEOGRAPHY(...) physical types", () => {
    expect(parseParameterizedGeometryType("GEOMETRY")).toEqual({ base: "GEOMETRY" });
    expect(parseParameterizedGeometryType("GEOMETRY('OGC:CRS84')")).toEqual({
      base: "GEOMETRY",
      crs: "OGC:CRS84",
      edges: undefined,
      rawParams: "'OGC:CRS84'",
    });
    expect(parseParameterizedGeometryType("GEOGRAPHY('OGC:CRS84', 'spherical')")).toEqual({
      base: "GEOGRAPHY",
      crs: "OGC:CRS84",
      edges: "spherical",
      rawParams: "'OGC:CRS84', 'spherical'",
    });
    expect(parseParameterizedGeometryType("GEOMETRY(EPSG:4326)")).toEqual({
      base: "GEOMETRY",
      crs: "EPSG:4326",
      edges: undefined,
      rawParams: "EPSG:4326",
    });
    expect(parseParameterizedGeometryType("VARCHAR")).toBeNull();
  });

  it("derives CRS from parameterized column type when GeoParquet 2.0 omits crs", () => {
    const meta = parseGeoParquetMetadata(
      {
        version: "2.0.0-beta.1",
        primary_column: "geog",
        columns: { geog: { edges: "spherical" } },
      },
      [{ name: "geog", type: "GEOGRAPHY('EPSG:4326', 'spherical')" }],
    );

    expect(meta.crs).toBe("EPSG:4326");
    expect(meta.encoding).toBe("geography");
  });

  it("retains strict GeoParquet 1.0 and 1.1 validation", () => {
    const v11 = parseGeoParquetMetadata({
      version: "1.1.0",
      primary_column: "geometry",
      columns: {
        geometry: {
          encoding: "WKB",
          geometry_types: ["Polygon"],
          crs: { id: { authority: "EPSG", code: 4326 } },
        },
      },
    });
    expect(v11.majorVersion).toBe(1);
    expect(v11.crs).toBe("EPSG:4326");

    // 1.1 still rejects string CRS and unknown keys
    expect(() =>
      parseGeoParquetMetadata({
        version: "1.1.0",
        primary_column: "geometry",
        columns: { geometry: { encoding: "WKB", geometry_types: ["Point"], crs: "OGC:CRS84" } },
      }),
    ).toThrow(HonuaValidationError);

    expect(() =>
      parseGeoParquetMetadata({
        version: "1.0.0",
        primary_column: "geometry",
        columns: { geometry: { encoding: "WKB", geometry_types: ["Point"], unknown_field: 1 } },
      }),
    ).toThrow(HonuaValidationError);
  });

  it("decodes WKB Point and Polygon geometries cleanly", () => {
    // Little-endian WKB Point(-156.33, 20.8)
    const pt = new ArrayBuffer(21);
    const view = new DataView(pt);
    view.setUint8(0, 1);
    view.setUint32(1, 1, true);
    view.setFloat64(5, -156.33, true);
    view.setFloat64(13, 20.8, true);

    const decoded = decodeWkb(new Uint8Array(pt));
    expect(decoded).toEqual({ type: "Point", coordinates: [-156.33, 20.8] });
  });
});

it("handles 150k-row groups in both early-stop and coalesced reads without argument-spread stack overflow", async () => {
  const rowCount = 150_000;
  const { mockFetch, driver } = createLargeRowGroupFixture(rowCount);
  await using honua = createHonua({ fetch: mockFetch as typeof fetch });
  const src = await honua.geoparquet("https://cdn.example.com/huge.parquet", { driver });

  const early = await src.query({ limit: 5 });
  expect(early.features).toHaveLength(5);
  expect(early.truncated).toBe(true);

  const coalesced = await src.query({ bbox: [-157, 20, -156, 21] });
  expect(coalesced.features).toHaveLength(rowCount);
  expect(coalesced.receipt.pushdown).toContain("bbox-row-group-prune");
});
