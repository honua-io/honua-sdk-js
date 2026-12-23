import { createHonua } from "@honua/sdk";
import { expect, it, vi } from "vitest";

function wkbPoint(x: number, y: number): Uint8Array {
  const buf = new ArrayBuffer(21);
  const view = new DataView(buf);
  view.setUint8(0, 1);
  view.setUint32(1, 1, true);
  view.setFloat64(5, x, true);
  view.setFloat64(13, y, true);
  return new Uint8Array(buf);
}

function makeCoveringRowGroup(numRows: number, bbox: readonly [number, number, number, number]) {
  const [x0, y0, x1, y1] = bbox;
  return {
    num_rows: BigInt(numRows),
    columns: [
      { meta_data: { path_in_schema: ["bbox", "xmin"], statistics: { min_value: x0, max_value: x1 } } },
      { meta_data: { path_in_schema: ["bbox", "ymin"], statistics: { min_value: y0, max_value: y1 } } },
      { meta_data: { path_in_schema: ["bbox", "xmax"], statistics: { min_value: x0, max_value: x1 } } },
      { meta_data: { path_in_schema: ["bbox", "ymax"], statistics: { min_value: y0, max_value: y1 } } },
    ],
  };
}

function createStrictRangeFetch(fileSize: number) {
  const requests: Array<{ method: string; range: string | null }> = [];
  const mockFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const range = new Headers(init?.headers).get("range");
    requests.push({ method, range });
    if (method === "HEAD") {
      return new Response(null, {
        status: 200,
        headers: { "content-length": String(fileSize), "accept-ranges": "bytes" },
      });
    }
    const m = range ? /^bytes=(\d+)-(\d+)$/.exec(range) : null;
    if (!m) throw new Error(`Expected Range header, got: ${String(range)}`);
    const [start, end] = [Number(m[1]), Number(m[2])];
    return new Response(new Uint8Array(end - start + 1), {
      status: 206,
      headers: { "content-range": `bytes ${start}-${end}/${fileSize}` },
    });
  });
  return { requests, mockFetch };
}

const COVERING_GEO_META = JSON.stringify({
  version: "1.1.0",
  primary_column: "geometry",
  columns: {
    geometry: {
      encoding: "WKB",
      geometry_types: ["Point"],
      bbox: [-157, 20, -73, 41],
      covering: {
        bbox: { xmin: ["bbox", "xmin"], ymin: ["bbox", "ymin"], xmax: ["bbox", "xmax"], ymax: ["bbox", "ymax"] },
      },
    },
  },
});

const COVERING_ROWS = [
  { id: "maui-1", name: "Lahaina", geometry: wkbPoint(-156.68, 20.88) },
  { id: "maui-2", name: "Kahului", geometry: wkbPoint(-156.47, 20.89) },
  { id: "sf-1", name: "Ferry Building", geometry: wkbPoint(-122.39, 37.79) },
  { id: "sf-2", name: "Golden Gate", geometry: wkbPoint(-122.48, 37.82) },
  { id: "nyc-1", name: "Manhattan", geometry: wkbPoint(-73.98, 40.75) },
  { id: "nyc-2", name: "Brooklyn", geometry: wkbPoint(-73.95, 40.68) },
];

const COVERING_SCHEMA = [
  { name: "id", type: "BYTE_ARRAY" },
  { name: "name", type: "BYTE_ARRAY" },
  { name: "geometry", type: "BYTE_ARRAY" },
];

function createCoveringParquetDriver() {
  const decodedRanges: Array<{ rowStart?: number; rowEnd?: number }> = [];
  const driver = {
    parquetMetadata() {
      throw new Error("Should use parquetMetadataAsync on ranged AsyncBuffer");
    },
    async parquetMetadataAsync(file: { byteLength: number; slice(s: number, e?: number): Promise<ArrayBuffer> }) {
      await file.slice(file.byteLength - 4096, file.byteLength);
      return {
        num_rows: BigInt(COVERING_ROWS.length),
        schema: COVERING_SCHEMA,
        key_value_metadata: [{ key: "geo", value: COVERING_GEO_META }],
        row_groups: [
          makeCoveringRowGroup(2, [-157, 20, -156, 21]),
          makeCoveringRowGroup(2, [-123, 37, -122, 38]),
          makeCoveringRowGroup(2, [-74, 40, -73, 41]),
        ],
      };
    },
    async parquetRead(opts: {
      file: { slice(s: number, e?: number): Promise<ArrayBuffer> };
      rowStart?: number;
      rowEnd?: number;
      onComplete: (rows: Record<string, unknown>[]) => void;
    }) {
      decodedRanges.push({ rowStart: opts.rowStart, rowEnd: opts.rowEnd });
      const rgIndex = Math.floor((opts.rowStart ?? 0) / 2);
      await opts.file.slice(rgIndex * 8192, (rgIndex + 1) * 8192);
      opts.onComplete(COVERING_ROWS.slice(opts.rowStart ?? 0, opts.rowEnd ?? COVERING_ROWS.length));
    },
  };
  return { driver, decodedRanges };
}

it("fetches only HTTP Range slices and prunes non-intersecting row groups using GeoParquet 1.1 covering stats", async () => {
  const fileSize = 10_000_000;
  const { requests, mockFetch } = createStrictRangeFetch(fileSize);
  const { driver, decodedRanges } = createCoveringParquetDriver();

  await using honua = createHonua({ fetch: mockFetch as typeof fetch });
  const src = await honua.geoparquet<{ id: string; name: string }>("https://cdn.example.com/places.parquet", {
    driver,
  });

  const meta = await src.inspect();
  expect(meta.featureCount).toBe(6);
  expect(meta.geoparquet?.coveringColumn).toBe("bbox");
  expect(decodedRanges).toHaveLength(0);

  const result = await src.query({ bbox: [-122.6, 37.7, -122.3, 37.9] });
  expect(result.features.map((f) => f.id)).toEqual(["sf-1", "sf-2"]);
  expect(decodedRanges).toEqual([{ rowStart: 2, rowEnd: 4 }]);
  expect(result.receipt.pushdown).toContain("http-range");
  expect(result.receipt.pushdown).toContain("bbox-row-group-prune");
  expect(result.receipt.pushdown).toContain("bbox-covering");
  expect(requests).toEqual([
    { method: "HEAD", range: null },
    { method: "GET", range: `bytes=${fileSize - 4096}-${fileSize - 1}` },
    { method: "GET", range: "bytes=8192-16383" },
  ]);
});

function makeGeoStatsRowGroup(bbox: { xmin: number; ymin: number; xmax: number; ymax: number }) {
  return {
    num_rows: 2n,
    columns: [{ meta_data: { path_in_schema: ["geom"], geospatial_statistics: { bbox } } }],
  };
}

function createGeoStatsParquetDriver(parquetRead: ReturnType<typeof vi.fn>) {
  const geoValue = JSON.stringify({
    version: "2.0.0",
    primary_column: "geom",
    columns: { geom: { crs: "OGC:CRS84" } },
  });
  return {
    parquetMetadata() {
      throw new Error("unexpected sync");
    },
    async parquetMetadataAsync(file: { byteLength: number; slice(s: number, e?: number): Promise<ArrayBuffer> }) {
      await file.slice(file.byteLength - 1024, file.byteLength);
      return {
        num_rows: 4n,
        schema: [{ name: "geom", type: "GEOMETRY('OGC:CRS84')" }],
        key_value_metadata: [{ key: "geo", value: geoValue }],
        row_groups: [
          makeGeoStatsRowGroup({ xmin: -10, ymin: -10, xmax: 0, ymax: 0 }),
          makeGeoStatsRowGroup({ xmin: 10, ymin: 10, xmax: 20, ymax: 20 }),
        ],
      };
    },
    parquetRead,
  };
}

it("falls back to Range: bytes=0-0 probe when HEAD is 405 and prunes via Parquet geospatial_statistics", async () => {
  const fileSize = 500_000;
  const parquetRead = vi.fn();
  const mockFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    if ((init?.method ?? "GET") === "HEAD") return new Response(null, { status: 405 });
    const range = new Headers(init?.headers).get("range");
    if (range === "bytes=0-0") {
      return new Response(new Uint8Array(1), { status: 206, headers: { "content-range": `bytes 0-0/${fileSize}` } });
    }
    return new Response(new Uint8Array(1024), {
      status: 206,
      headers: { "content-range": `bytes ${fileSize - 1024}-${fileSize - 1}/${fileSize}` },
    });
  });

  await using honua = createHonua({ fetch: mockFetch as typeof fetch });
  const src = await honua.geoparquet("https://cdn.example.com/native2.parquet", {
    driver: createGeoStatsParquetDriver(parquetRead),
  });
  const res = await src.query({ bbox: [100, 50, 110, 60] });

  expect(res.features).toHaveLength(0);
  expect(parquetRead).not.toHaveBeenCalled();
  expect(res.receipt.pushdown).toEqual(["http-range", "bbox-row-group-prune"]);
});

it("gracefully falls back to full ArrayBuffer when server does not support 206 Partial Content", async () => {
  const fullBytes = new Uint8Array([1, 2, 3, 4]);
  const mockFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
    (init?.method ?? "GET") === "HEAD" ? new Response(null, { status: 405 }) : new Response(fullBytes, { status: 200 }),
  );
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
  expect(mockFetch).toHaveBeenCalledTimes(2);
});

const PROJECTED_ROWS = [
  { id: "r1", name: "Alpha", extra: "huge-1", geometry: wkbPoint(-156.6, 20.8) },
  { id: "r2", name: "Beta", extra: "huge-2", geometry: wkbPoint(-156.5, 20.8) },
  { id: "r3", name: "Gamma", extra: "huge-3", geometry: wkbPoint(-156.4, 20.8) },
  { id: "r4", name: "Delta", extra: "huge-4", geometry: wkbPoint(-156.3, 20.8) },
  { id: "r5", name: "Epsilon", extra: "huge-5", geometry: wkbPoint(-156.2, 20.8) },
  { id: "r6", name: "Zeta", extra: "huge-6", geometry: wkbPoint(-156.1, 20.8) },
];

const PROJECTED_META = {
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

function createProjectedParquetFixture() {
  const fileSize = 5_000_000;
  const mockFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
    (init?.method ?? "GET") === "HEAD"
      ? new Response(null, { status: 200, headers: { "content-length": String(fileSize), "accept-ranges": "bytes" } })
      : new Response(new Uint8Array(1024), { status: 206, headers: { "content-range": `bytes 0-1023/${fileSize}` } }),
  );
  const readCalls: Array<{ rowStart?: number; rowEnd?: number; columns?: readonly string[] }> = [];
  const driver = {
    parquetMetadata() {
      throw new Error("unexpected sync");
    },
    async parquetMetadataAsync() {
      return PROJECTED_META;
    },
    async parquetReadObjects(opts: { rowStart?: number; rowEnd?: number; columns?: readonly string[] }) {
      readCalls.push({ rowStart: opts.rowStart, rowEnd: opts.rowEnd, columns: opts.columns });
      const slice = PROJECTED_ROWS.slice(opts.rowStart ?? 0, opts.rowEnd ?? PROJECTED_ROWS.length);
      if (!opts.columns) return slice;
      return slice.map((r) => Object.fromEntries(opts.columns!.map((c) => [c, r[c as keyof typeof r]])));
    },
    parquetRead() {
      throw new Error("should prefer parquetReadObjects when available");
    },
  };
  return { mockFetch, driver, readCalls };
}

it("reads count() from footer num_rows, projects columns via parquetReadObjects, and stops row groups early on limit", async () => {
  const { mockFetch, driver, readCalls } = createProjectedParquetFixture();
  await using honua = createHonua({ fetch: mockFetch as typeof fetch });
  const src = await honua.geoparquet<{ id?: string; name: string; extra?: string }>(
    "https://cdn.example.com/opt.parquet",
    { driver },
  );

  expect(await src.count()).toBe(6);
  expect(readCalls).toHaveLength(0);

  const page1 = await src.query({ fields: ["name", "name"], limit: 2 });
  expect(page1.features.map((f) => f.id)).toEqual(["r1", "r2"]);
  expect(page1.features.map((f) => f.properties)).toEqual([{ name: "Alpha" }, { name: "Beta" }]);
  expect(page1.truncated).toBe(true);
  expect(page1.nextOffset).toBe(2);
  expect(readCalls).toEqual([{ rowStart: 0, rowEnd: 2, columns: ["geometry", "name", "id"] }]);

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

it("preserves stored Feature.id identically when projecting fields without explicitly requesting id", async () => {
  const fixture1 = createProjectedParquetFixture();
  await using honua1 = createHonua({ fetch: fixture1.mockFetch as typeof fetch });
  const srcProjected = await honua1.geoparquet<{ name: string }>("https://cdn.example.com/ids.parquet", {
    driver: fixture1.driver,
  });
  const projected = await srcProjected.query({ fields: ["name"] });

  const fixture2 = createProjectedParquetFixture();
  await using honua2 = createHonua({ fetch: fixture2.mockFetch as typeof fetch });
  const srcFull = await honua2.geoparquet<{ id: string; name: string; extra: string }>(
    "https://cdn.example.com/ids.parquet",
    { driver: fixture2.driver },
  );
  const full = await srcFull.query();

  expect(projected.features.map((f) => f.id)).toEqual(full.features.map((f) => f.id));
  expect(projected.features.map((f) => f.properties)).toEqual(full.features.map((f) => ({ name: f.properties.name })));
  expect(fixture1.readCalls[0].columns).toEqual(["geometry", "name", "id"]);
});

function createDeferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function createOverlappingSignalFixture() {
  const fileSize = 5_000_000;
  const rangeSignals: Array<AbortSignal | null | undefined> = [];
  const firstRgStarted = createDeferred();
  const allowNextRg = createDeferred();
  const mockFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    if ((init?.method ?? "GET") === "HEAD") {
      return new Response(null, {
        status: 200,
        headers: { "content-length": String(fileSize), "accept-ranges": "bytes" },
      });
    }
    rangeSignals.push(init?.signal);
    return new Response(new Uint8Array(1024), {
      status: 206,
      headers: { "content-range": `bytes 0-1023/${fileSize}` },
    });
  });
  const baseDriver = createCoveringParquetDriver().driver;
  const driver = {
    ...baseDriver,
    async parquetRead(opts: {
      file: { slice(s: number, e?: number): Promise<ArrayBuffer> };
      rowStart?: number;
      rowEnd?: number;
      onComplete: (rows: Record<string, unknown>[]) => void;
    }) {
      if ((opts.rowStart ?? 0) === 0) {
        firstRgStarted.resolve();
        await allowNextRg.promise;
      }
      await baseDriver.parquetRead(opts);
    },
  };
  return { mockFetch, driver, rangeSignals, firstRgStarted, allowNextRg };
}

it("isolates per-operation AbortSignals across overlapping query() and inspect() range reads", async () => {
  const { mockFetch, driver, rangeSignals, firstRgStarted, allowNextRg } = createOverlappingSignalFixture();
  await using honua = createHonua({ fetch: mockFetch as typeof fetch, timeoutMs: 0 });
  const src = await honua.geoparquet("https://cdn.example.com/overlap.parquet", { driver });
  const [acA, acB] = [new AbortController(), new AbortController()];
  const queryPromise = src.query({ limit: 4 }, { signal: acA.signal });
  await firstRgStarted.promise;
  await src.inspect({ signal: acB.signal });
  acB.abort();
  allowNextRg.resolve();
  const res = await queryPromise;
  expect(res.features).toHaveLength(4);
  expect(rangeSignals).toHaveLength(3);
  expect(rangeSignals.map((signal) => signal?.aborted)).toEqual([false, false, false]);
});
