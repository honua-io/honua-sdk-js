import { createHonua } from "@honua/sdk";
import {
  buildFilterFromRule,
  buildMapServiceRasterSource,
  buildNumericBinsModel,
  buildScatterModel,
  buildWmtsRasterSource,
  readSharedFilters,
  readSharedPreset,
  resolveEventExpression,
} from "@honua/sdk/cartography";
import { openStaticCatalog } from "@honua/sdk/cloud-native";
import { fetchCoverageSubset } from "@honua/sdk/coverages";
import { describe, expect, it, vi } from "vitest";
import { readLayout } from "../src/cog-layout.js";
import { blitCogTileRgba, blitRgbaIntoTile } from "../src/cog-png.js";
import { buildItemsRequest } from "../src/ogc-items.js";

describe("@honua/sdk deep audit round 2 regressions", () => {
  it("readSharedPreset and readSharedFilters reject unsafe prototype keys", () => {
    const preset = readSharedPreset(
      JSON.parse(
        '{"kind":"categorical","field":"zone","categories":{"__proto__":"#ff0000","constructor":"#00ff00","A":"#0000ff"}}',
      ),
    );
    expect(preset).not.toBeNull();
    const cats = (preset as { categories?: Record<string, string> }).categories ?? {};
    expect(Object.keys(cats)).toEqual(["A"]);

    const filters = readSharedFilters(
      JSON.stringify([{ ownerId: "__proto__", expr: { op: "eq", field: "a", value: 1 } }]),
    );
    expect(filters).toBeNull();

    const ctorFilter = readSharedFilters(
      JSON.stringify([{ ownerId: "constructor", expr: { op: "eq", field: "a", value: 1 } }]),
    );
    expect(ctorFilter).toBeNull();
  });

  it("buildScatterModel does not leak prototype properties for category colors", () => {
    const model = buildScatterModel(
      [
        {
          type: "Feature",
          id: "1",
          geometry: null,
          properties: { x: 1, y: 2, cat: "constructor" },
        },
        {
          type: "Feature",
          id: "2",
          geometry: null,
          properties: { x: 2, y: 3, cat: "toString" },
        },
      ],
      ["x", "y"],
      { colorField: "cat", categoryColors: {}, getId: (f) => String(f.id) },
    );
    expect(model?.points[0].color).toBe("var(--honua-accent)");
    expect(model?.points[1].color).toBe("var(--honua-accent)");
  });

  it("buildNumericBinsModel guards invalid binCount instead of throwing RangeError", () => {
    const features = [
      { type: "Feature" as const, id: "1", geometry: null, properties: { v: 10 } },
      { type: "Feature" as const, id: "2", geometry: null, properties: { v: 20 } },
    ];
    expect(buildNumericBinsModel(features, "v", { binCount: 0, fieldLabel: "V" })).toBeNull();
    expect(buildNumericBinsModel(features, "v", { binCount: Number.NaN, fieldLabel: "V" })).toBeNull();
    expect(buildNumericBinsModel(features, "v", { binCount: -3, fieldLabel: "V" })).toBeNull();
  });

  it("resolveEventExpression blocks prototype traversal and buildFilterFromRule rejects unknown ops", () => {
    const payload = {
      type: "feature.selected",
      properties: { name: "Parcel A" },
    };
    expect(resolveEventExpression("$event.properties.__proto__", payload)).toBeUndefined();
    expect(resolveEventExpression("$event.constructor", payload)).toBeUndefined();
    expect(resolveEventExpression("$event.properties.name", payload)).toBe("Parcel A");
    expect(buildFilterFromRule("name", "constructor" as never, "x")).toBeNull();
  });

  it("raster-source rejects protocol-relative URLs", () => {
    expect(() => buildMapServiceRasterSource({ url: "//evil.example/MapServer" })).toThrow();
    expect(() => buildWmtsRasterSource({ tileUrlTemplate: "//evil.example/tiles/{z}/{x}/{y}.png" })).toThrow();
    expect(() => buildWmtsRasterSource({ tileUrlTemplate: "/tiles/{z}/{x}/{y}.png" })).not.toThrow();
  });

  it("cog-png validates blit destination bounds and handles NaN latRange", () => {
    const src = new Uint8ClampedArray(4 * 4 * 4).fill(255);
    expect(() => blitRgbaIntoTile(src, { x0: -1, y0: 0, width: 4, height: 4 }, 8)).toThrow();
    expect(() => blitRgbaIntoTile(src, { x0: 6, y0: 0, width: 4, height: 4 }, 8)).toThrow();

    const out = blitCogTileRgba(
      src,
      { x0: 0, y0: 0, width: 4, height: 4 },
      { tileSize: 4, epsg: 4326, mercBBox: [0, 0, 1000, 1000], latRange: [Number.NaN, 10] },
    );
    expect(out.length).toBe(4 * 4 * 4);
  });

  it("cog-layout handles NaN integer nodata safely and rejects ColorMap length not divisible by 3", async () => {
    const intImage = {
      getSamplesPerPixel: () => 1,
      getGDALNoData: () => Number.NaN,
      fileDirectory: { BitsPerSample: [8], SampleFormat: [1] },
      readRasters: async () => new Uint8Array([1]),
    };
    const layout = await readLayout(intImage, "https://example.test/a.tif");
    expect(layout.blank).toBeNull();
    expect(layout.nodata).toBeNull();

    const badPaletteImage = {
      getSamplesPerPixel: () => 1,
      fileDirectory: { BitsPerSample: [8], SampleFormat: [1], PhotometricInterpretation: 3, ColorMap: [0, 1, 2, 3] },
      readRasters: async () => new Uint8Array([1]),
    };
    await expect(readLayout(badPaletteImage, "https://example.test/p.tif")).rejects.toThrow();
  });

  it("coverages rejects non-finite/non-positive scaleFactor and handles case-insensitive format", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { "content-type": "image/tiff" },
      }),
    );
    try {
      const client = createHonua({ baseUrl: "https://example.test" });
      await expect(fetchCoverageSubset(client, "dem", { scaleFactor: 0 })).rejects.toThrow();
      await expect(fetchCoverageSubset(client, "dem", { scaleFactor: Number.NaN })).rejects.toThrow();
      const res = await fetchCoverageSubset(client, "dem", { format: "GeoTIFF" });
      expect(res.data.byteLength).toBe(3);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      fetchMock.mockRestore();
    }
  });

  it("ogc-items throws HonuaValidationError on invalid Date in time range", async () => {
    await expect(
      buildItemsRequest(
        { time: [new Date("invalid"), new Date("2025-01-01T00:00:00Z")] },
        {
          base: "https://example.test/ogc/collections/a",
          protocol: "ogc",
          id: "a",
          extensions: async () => ({ supports: async () => true }),
        },
      ),
    ).rejects.toMatchObject({ name: "HonuaValidationError" });
  });

  it("openStaticCatalog ignores non-finite bbox values and skips malformed child link hrefs", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("catalog.json")) {
        return new Response(
          JSON.stringify({
            id: "root",
            type: "Catalog",
            bbox: [null, "bad", 10, 10],
            links: [
              { rel: "item", href: "http://[::invalid" },
              { rel: "item", href: "item-1.json" },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.endsWith("item-1.json")) {
        return new Response(JSON.stringify({ id: "item-1", type: "Feature", assets: {} }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("", { status: 404 });
    });
    try {
      const client = createHonua({ baseUrl: "https://example.test" });
      const catalog = await openStaticCatalog(client, "https://example.test/catalog.json", { includeDocs: false });
      expect(catalog.items.map((i) => i.id)).toEqual(["item-1"]);
    } finally {
      fetchMock.mockRestore();
    }
  });
});
