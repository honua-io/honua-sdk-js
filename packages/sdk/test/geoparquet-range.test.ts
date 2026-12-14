import { createHonua } from "@honua/sdk";
import { describe, expect, it, vi } from "vitest";

function wkbPoint(x: number, y: number): Uint8Array {
  const buf = new ArrayBuffer(21);
  const view = new DataView(buf);
  view.setUint8(0, 1);
  view.setUint32(1, 1, true);
  view.setFloat64(5, x, true);
  view.setFloat64(13, y, true);
  return new Uint8Array(buf);
}

describe("GeoParquet HTTP Range AsyncBuffer & row-group bbox pruning", () => {
  it("fetches only HTTP Range slices and prunes non-intersecting row groups using GeoParquet 1.1 covering stats", async () => {
    const fileSize = 10_000_000;
    const requests: Array<{ method: string; range: string | null }> = [];
    const decodedRanges: Array<{ rowStart?: number; rowEnd?: number }> = [];

    const mockFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const headers = new Headers(init?.headers);
      const range = headers.get("range");
      requests.push({ method, range });

      if (method === "HEAD") {
        return new Response(null, {
          status: 200,
          headers: { "content-length": String(fileSize), "accept-ranges": "bytes" },
        });
      }
      if (!range) {
        throw new Error("Unexpected full-file GET without Range header");
      }
      const m = /^bytes=(\d+)-(\d+)$/.exec(range);
      if (!m) throw new Error(`Invalid Range header: ${range}`);
      const start = Number(m[1]);
      const end = Number(m[2]);
      const len = end - start + 1;
      return new Response(new Uint8Array(len), {
        status: 206,
        headers: { "content-range": `bytes ${start}-${end}/${fileSize}` },
      });
    });

    const geoMeta = JSON.stringify({
      version: "1.1.0",
      primary_column: "geometry",
      columns: {
        geometry: {
          encoding: "WKB",
          geometry_types: ["Point"],
          bbox: [-157, 20, -73, 41],
          covering: {
            bbox: {
              xmin: ["bbox", "xmin"],
              ymin: ["bbox", "ymin"],
              xmax: ["bbox", "xmax"],
              ymax: ["bbox", "ymax"],
            },
          },
        },
      },
    });

    const makeRg = (numRows: number, x0: number, y0: number, x1: number, y1: number) => ({
      num_rows: BigInt(numRows),
      columns: [
        { meta_data: { path_in_schema: ["bbox", "xmin"], statistics: { min_value: x0, max_value: x1 } } },
        { meta_data: { path_in_schema: ["bbox", "ymin"], statistics: { min_value: y0, max_value: y1 } } },
        { meta_data: { path_in_schema: ["bbox", "xmax"], statistics: { min_value: x0, max_value: x1 } } },
        { meta_data: { path_in_schema: ["bbox", "ymax"], statistics: { min_value: y0, max_value: y1 } } },
      ],
    });

    const allRows = [
      { id: "maui-1", name: "Lahaina", geometry: wkbPoint(-156.68, 20.88) },
      { id: "maui-2", name: "Kahului", geometry: wkbPoint(-156.47, 20.89) },
      { id: "sf-1", name: "Ferry Building", geometry: wkbPoint(-122.39, 37.79) },
      { id: "sf-2", name: "Golden Gate", geometry: wkbPoint(-122.48, 37.82) },
      { id: "nyc-1", name: "Manhattan", geometry: wkbPoint(-73.98, 40.75) },
      { id: "nyc-2", name: "Brooklyn", geometry: wkbPoint(-73.95, 40.68) },
    ];

    const driver = {
      parquetMetadata() {
        throw new Error("Should use parquetMetadataAsync on ranged AsyncBuffer");
      },
      async parquetMetadataAsync(file: { byteLength: number; slice(s: number, e?: number): Promise<ArrayBuffer> }) {
        // Simulate reading only the last 4 KB footer
        await file.slice(file.byteLength - 4096, file.byteLength);
        return {
          num_rows: BigInt(allRows.length),
          schema: [
            { name: "id", type: "BYTE_ARRAY" },
            { name: "name", type: "BYTE_ARRAY" },
            { name: "geometry", type: "BYTE_ARRAY" },
          ],
          key_value_metadata: [{ key: "geo", value: geoMeta }],
          row_groups: [makeRg(2, -157, 20, -156, 21), makeRg(2, -123, 37, -122, 38), makeRg(2, -74, 40, -73, 41)],
        };
      },
      async parquetRead(opts: {
        file: { slice(s: number, e?: number): Promise<ArrayBuffer> };
        rowStart?: number;
        rowEnd?: number;
        onComplete: (rows: Record<string, unknown>[]) => void;
      }) {
        decodedRanges.push({ rowStart: opts.rowStart, rowEnd: opts.rowEnd });
        // Simulate reading only the requested row group byte range (8 KB)
        const rgIndex = Math.floor((opts.rowStart ?? 0) / 2);
        await opts.file.slice(rgIndex * 8192, (rgIndex + 1) * 8192);
        opts.onComplete(allRows.slice(opts.rowStart ?? 0, opts.rowEnd ?? allRows.length));
      },
    };

    await using honua = createHonua({ fetch: mockFetch as typeof fetch });
    const src = await honua.geoparquet<{ id: string; name: string }>("https://cdn.example.com/places.parquet", {
      driver,
    });

    // inspect() should read only HEAD + footer, decoding 0 row groups
    const meta = await src.inspect();
    expect(meta.featureCount).toBe(6);
    expect(meta.geoparquet?.coveringColumn).toBe("bbox");
    expect(decodedRanges).toHaveLength(0);

    // Query SF bbox -> only row group 1 (rows 2..4) should be fetched & decoded
    const result = await src.query({ bbox: [-122.6, 37.7, -122.3, 37.9] });
    expect(result.features.map((f) => f.id)).toEqual(["sf-1", "sf-2"]);
    expect(decodedRanges).toEqual([{ rowStart: 2, rowEnd: 4 }]);
    expect(result.receipt.pushdown).toContain("http-range");
    expect(result.receipt.pushdown).toContain("bbox-row-group-prune");
    expect(result.receipt.pushdown).toContain("bbox-covering");

    // Verify no full-file GET ever occurred; only HEAD + footer Range + 1 row-group Range
    expect(requests).toEqual([
      { method: "HEAD", range: null },
      { method: "GET", range: `bytes=${fileSize - 4096}-${fileSize - 1}` },
      { method: "GET", range: "bytes=8192-16383" },
    ]);
  });

  it("falls back to Range: bytes=0-0 probe when HEAD is 405 and prunes via Parquet geospatial_statistics", async () => {
    const fileSize = 500_000;
    const parquetRead = vi.fn();

    const mockFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? "GET") === "HEAD") {
        return new Response(null, { status: 405 });
      }
      const range = new Headers(init?.headers).get("range");
      if (range === "bytes=0-0") {
        return new Response(new Uint8Array(1), {
          status: 206,
          headers: { "content-range": `bytes 0-0/${fileSize}` },
        });
      }
      return new Response(new Uint8Array(1024), {
        status: 206,
        headers: { "content-range": `bytes ${fileSize - 1024}-${fileSize - 1}/${fileSize}` },
      });
    });

    const driver = {
      parquetMetadata() {
        throw new Error("unexpected sync");
      },
      async parquetMetadataAsync(file: { byteLength: number; slice(s: number, e?: number): Promise<ArrayBuffer> }) {
        await file.slice(file.byteLength - 1024, file.byteLength);
        return {
          num_rows: 4n,
          schema: [{ name: "geom", type: "GEOMETRY('OGC:CRS84')" }],
          key_value_metadata: [
            {
              key: "geo",
              value: JSON.stringify({
                version: "2.0.0",
                primary_column: "geom",
                columns: { geom: { crs: "OGC:CRS84" } },
              }),
            },
          ],
          row_groups: [
            {
              num_rows: 2n,
              columns: [
                {
                  meta_data: {
                    path_in_schema: ["geom"],
                    geospatial_statistics: { bbox: { xmin: -10, ymin: -10, xmax: 0, ymax: 0 } },
                  },
                },
              ],
            },
            {
              num_rows: 2n,
              columns: [
                {
                  meta_data: {
                    path_in_schema: ["geom"],
                    geospatial_statistics: { bbox: { xmin: 10, ymin: 10, xmax: 20, ymax: 20 } },
                  },
                },
              ],
            },
          ],
        };
      },
      parquetRead,
    };

    await using honua = createHonua({ fetch: mockFetch as typeof fetch });
    const src = await honua.geoparquet("https://cdn.example.com/native2.parquet", { driver });
    const res = await src.query({ bbox: [100, 50, 110, 60] });

    expect(res.features).toHaveLength(0);
    expect(parquetRead).not.toHaveBeenCalled();
    expect(res.receipt.pushdown).toEqual(["http-range", "bbox-row-group-prune"]);
  });

  it("gracefully falls back to full ArrayBuffer when server does not support 206 Partial Content", async () => {
    const fullBytes = new Uint8Array([1, 2, 3, 4]);
    const mockFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? "GET") === "HEAD") {
        return new Response(null, { status: 405 });
      }
      // Server ignores Range header and sends 200 OK full body
      return new Response(fullBytes, { status: 200 });
    });

    const driver = {
      parquetMetadata(buf: ArrayBuffer) {
        expect(buf.byteLength).toBe(4);
        return {
          num_rows: 1n,
          schema: [
            { name: "geometry", type: "BYTE_ARRAY" },
            { name: "label", type: "BYTE_ARRAY" },
          ],
          row_groups: [{ num_rows: 1n, columns: [] }],
        };
      },
      async parquetRead(opts: { file: ArrayBuffer; onComplete: (rows: Record<string, unknown>[]) => void }) {
        expect(opts.file).toBeInstanceOf(ArrayBuffer);
        opts.onComplete([{ id: "a", label: "fallback", geometry: wkbPoint(1, 2) }]);
      },
    };

    await using honua = createHonua({ fetch: mockFetch as typeof fetch });
    const src = await honua.geoparquet<{ label: string }>("https://legacy.example.com/data.parquet", { driver });
    const res = await src.query();

    expect(res.features).toHaveLength(1);
    expect(res.features[0].properties.label).toBe("fallback");
    expect(res.receipt.pushdown).not.toContain("http-range");
    // HEAD + single GET (reused 200 body from Range probe without extra request)
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("reads count() from footer num_rows without decoding row groups, projects columns via parquetReadObjects, and stops row groups early on limit", async () => {
    const fileSize = 5_000_000;
    const mockFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? "GET") === "HEAD") {
        return new Response(null, {
          status: 200,
          headers: { "content-length": String(fileSize), "accept-ranges": "bytes" },
        });
      }
      return new Response(new Uint8Array(1024), {
        status: 206,
        headers: { "content-range": `bytes 0-1023/${fileSize}` },
      });
    });

    const allRows = [
      { id: "r1", name: "Alpha", extra: "huge-1", geometry: wkbPoint(-156.6, 20.8) },
      { id: "r2", name: "Beta", extra: "huge-2", geometry: wkbPoint(-156.5, 20.8) },
      { id: "r3", name: "Gamma", extra: "huge-3", geometry: wkbPoint(-156.4, 20.8) },
      { id: "r4", name: "Delta", extra: "huge-4", geometry: wkbPoint(-156.3, 20.8) },
      { id: "r5", name: "Epsilon", extra: "huge-5", geometry: wkbPoint(-156.2, 20.8) },
      { id: "r6", name: "Zeta", extra: "huge-6", geometry: wkbPoint(-156.1, 20.8) },
    ];
    const readCalls: Array<{ rowStart?: number; rowEnd?: number; columns?: readonly string[] }> = [];

    const driver = {
      parquetMetadata() {
        throw new Error("unexpected sync");
      },
      async parquetMetadataAsync() {
        return {
          num_rows: 6n,
          schema: [
            { name: "id", type: "BYTE_ARRAY" },
            { name: "name", type: "BYTE_ARRAY" },
            { name: "extra", type: "BYTE_ARRAY" },
            { name: "geometry", type: "BYTE_ARRAY" },
          ],
          row_groups: [
            { num_rows: 2n, columns: [] },
            { num_rows: 2n, columns: [] },
            { num_rows: 2n, columns: [] },
          ],
        };
      },
      async parquetReadObjects(opts: { rowStart?: number; rowEnd?: number; columns?: readonly string[] }) {
        readCalls.push({ rowStart: opts.rowStart, rowEnd: opts.rowEnd, columns: opts.columns });
        const slice = allRows.slice(opts.rowStart ?? 0, opts.rowEnd ?? allRows.length);
        if (!opts.columns) return slice;
        return slice.map((r) => Object.fromEntries(opts.columns!.map((c) => [c, r[c as keyof typeof r]])));
      },
      parquetRead() {
        throw new Error("should prefer parquetReadObjects when available");
      },
    };

    await using honua = createHonua({ fetch: mockFetch as typeof fetch });
    const src = await honua.geoparquet<{ id?: string; name: string; extra?: string }>(
      "https://cdn.example.com/opt.parquet",
      { driver },
    );

    // 1. count() without filters reads footer num_rows directly with 0 decoded row groups
    expect(await src.count()).toBe(6);
    expect(readCalls).toHaveLength(0);

    // 2. limit + fields projects only [geometry, ...fields] and stops after row group 0
    const page1 = await src.query({ fields: ["name", "name"], limit: 2 });
    expect(page1.features.map((f) => f.properties)).toEqual([{ name: "Alpha" }, { name: "Beta" }]);
    expect(page1.truncated).toBe(true);
    expect(page1.nextOffset).toBe(2);
    expect(readCalls).toEqual([{ rowStart: 0, rowEnd: 2, columns: ["geometry", "name"] }]);

    // 3. offset + limit stops after row group 1 (never reads row group 2)
    readCalls.length = 0;
    const page2 = await src.query({ fields: ["id", "name"], offset: 1, limit: 2 });
    expect(page2.features.map((f) => f.properties)).toEqual([
      { id: "r2", name: "Beta" },
      { id: "r3", name: "Gamma" },
    ]);
    expect(page2.truncated).toBe(true);
    expect(page2.nextOffset).toBe(3);
    expect(readCalls).toEqual([
      { rowStart: 0, rowEnd: 2, columns: ["geometry", "id", "name"] },
      { rowStart: 2, rowEnd: 4, columns: ["geometry", "id", "name"] },
    ]);
  });
});
