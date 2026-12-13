import { HonuaCapabilityNotSupportedError, createHonua } from "@honua/sdk";
import {
  classifyCloudNativeAsset,
  inspectCopcHeader,
  openFlatGeobufSource,
  openHonuaExport,
  openLayerBundle,
  openStaticCatalog,
  resolveLayerBundle,
} from "@honua/sdk/cloud-native";
import type { Feature } from "geojson";
import { describe, expect, it, vi } from "vitest";

function buildMockCopcBuffer(): Uint8Array {
  // LAS 1.4 header (375 bytes) + 54-byte VLR header + 160-byte COPC Info VLR
  const buf = new Uint8Array(375 + 54 + 160);
  const view = new DataView(buf.buffer);
  buf.set([0x4c, 0x41, 0x53, 0x46], 0); // "LASF"
  buf[24] = 1; // version major
  buf[25] = 4; // version minor
  view.setUint16(94, 375, true); // header size
  view.setUint32(96, 375 + 54 + 160, true); // offset to point data
  view.setUint32(100, 1, true); // number of VLRs
  buf[104] = 7; // point data format 7
  view.setFloat64(179, -156.1, true); // maxX
  view.setFloat64(187, -156.6, true); // minX
  view.setFloat64(195, 21.0, true); // maxY
  view.setFloat64(203, 20.6, true); // minY
  view.setFloat64(211, 3055.5, true); // maxZ
  view.setFloat64(219, 0.0, true); // minZ
  view.setBigUint64(247, 1_250_000n, true); // extended point count

  // COPC Info VLR at offset 375
  const vlr = 375;
  buf.set([0x63, 0x6f, 0x70, 0x63], vlr + 2); // "copc"
  view.setUint16(vlr + 18, 1, true); // recordId = 1
  view.setUint16(vlr + 20, 160, true); // recordLengthAfterHeader
  const body = vlr + 54;
  view.setFloat64(body, -156.35, true); // centerX
  view.setFloat64(body + 8, 20.8, true); // centerY
  view.setFloat64(body + 16, 1500, true); // centerZ
  view.setFloat64(body + 24, 5000, true); // halfsize
  view.setFloat64(body + 32, 0.25, true); // spacing
  view.setBigUint64(body + 40, 4096n, true); // rootHierarchyOffset
  view.setBigUint64(body + 48, 256n, true); // rootHierarchySize
  return buf;
}

describe("@honua/sdk/cloud-native", () => {
  it("classifies all supported cloud-native STAC asset formats", () => {
    expect(classifyCloudNativeAsset("https://cdn.example/dem.tif")).toBe("cog");
    expect(
      classifyCloudNativeAsset("https://cdn.example/layer", "image/tiff; application=geotiff; profile=cloud-optimized"),
    ).toBe("cog");
    expect(classifyCloudNativeAsset("https://cdn.example/parcels.parquet")).toBe("geoparquet");
    expect(
      classifyCloudNativeAsset("https://cdn.example/metrics.parquet", "application/vnd.apache.parquet", ["table"]),
    ).toBe("parquet");
    expect(classifyCloudNativeAsset("https://cdn.example/parcels.pmtiles")).toBe("pmtiles");
    expect(classifyCloudNativeAsset("https://cdn.example/roads.fgb")).toBe("flatgeobuf");
    expect(classifyCloudNativeAsset("https://cdn.example/sst.zarr/zarr.json")).toBe("zarr");
    expect(classifyCloudNativeAsset("https://cdn.example/lidar.copc.laz")).toBe("copc");
    expect(classifyCloudNativeAsset("https://cdn.example/sites.geojson")).toBe("geojson");
    expect(classifyCloudNativeAsset("https://cdn.example/style.json")).toBe("unknown");
  });

  it("traverses static STAC catalogs with bbox pruning, companion README/AGENTS docs, and openAsset()", async () => {
    const docs: Record<string, unknown> = {
      "https://cdn.honua.io/stac/catalog.json": {
        type: "Catalog",
        id: "maui-sdi",
        title: "Maui Cloud-Native SDI",
        links: [
          { rel: "child", href: "./maui/collection.json" },
          { rel: "child", href: "./kauai/collection.json" },
        ],
      },
      "https://cdn.honua.io/stac/maui/collection.json": {
        type: "Collection",
        id: "maui",
        extent: { spatial: { bbox: [[-156.7, 20.5, -155.9, 21.1]] } },
        links: [{ rel: "item", href: "./items/parcels.json" }],
      },
      "https://cdn.honua.io/stac/kauai/collection.json": {
        type: "Collection",
        id: "kauai",
        extent: { spatial: { bbox: [[-159.8, 21.8, -159.2, 22.3]] } },
        links: [{ rel: "item", href: "./items/kauai-parcels.json" }],
      },
      "https://cdn.honua.io/stac/maui/items/parcels.json": {
        type: "Feature",
        id: "maui-parcels",
        bbox: [-156.6, 20.7, -156.2, 20.9],
        assets: {
          tiles: { href: "../parcels.pmtiles", type: "application/vnd.pmtiles" },
          data: { href: "../parcels.parquet", type: "application/geoparquet" },
          dem: { href: "../dem.tif", type: "image/tiff; application=geotiff" },
        },
      },
    };

    const mockFetch: typeof globalThis.fetch = async (input) => {
      const u = String(input);
      if (u === "https://cdn.honua.io/stac/README.md") return new Response("# Maui SDI Docs");
      if (u === "https://cdn.honua.io/stac/AGENTS.md") return new Response("Agent guidance");
      if (u === "https://cdn.honua.io/stac/versions.json") return new Response(JSON.stringify({ current: "v2" }));
      if (u in docs) return new Response(JSON.stringify(docs[u]), { headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    };

    const catalog = await openStaticCatalog("https://cdn.honua.io/stac/catalog.json", {
      fetch: mockFetch,
      bbox: [-156.8, 20.4, -155.8, 21.2],
    });

    expect(catalog.id).toBe("maui-sdi");
    expect(catalog.readme).toBe("# Maui SDI Docs");
    expect(catalog.agents).toBe("Agent guidance");
    expect(catalog.versions).toEqual({ current: "v2" });
    expect(catalog.collections.map((c) => c.id)).toEqual(["maui"]); // kauai pruned by bbox
    expect(catalog.items.map((i) => i.id)).toEqual(["maui-parcels"]);
    expect(catalog.assets.map((a) => a.kind)).toEqual(["pmtiles", "geoparquet", "cog"]);

    const cogSource = await catalog.openAsset(catalog.assets[2]);
    expect("protocol" in cogSource && cogSource.protocol).toBe("cog");
  });

  it("pairs PMTiles + GeoParquet and COG + GeoParquet items as hybrid bundles routing queries to GeoParquet", async () => {
    const pmAndPq = resolveLayerBundle(
      {
        tiles: { href: "./parcels.pmtiles", type: "application/vnd.pmtiles" },
        data: { href: "./parcels.parquet", type: "application/geoparquet" },
        style: { href: "./style.json", type: "application/json" },
      },
      "https://cdn.honua.io/v1/collection.json",
    );
    expect(pmAndPq.mode).toBe("hybrid");
    expect(pmAndPq.visual?.kind).toBe("pmtiles");
    expect(pmAndPq.data?.kind).toBe("geoparquet");
    expect(pmAndPq.styleAsset?.href).toBe("https://cdn.honua.io/v1/style.json");

    const parquetQueryFeature: Feature = {
      type: "Feature",
      id: "p-1",
      geometry: { type: "Point", coordinates: [-156.45, 20.82] },
      properties: { zone: "R-1" },
    };
    const fakeHyparquet = {
      parquetMetadata: vi.fn(() => ({
        key_value_metadata: [
          {
            key: "geo",
            value: JSON.stringify({
              version: "2.0.0",
              primary_column: "geometry",
              columns: { geometry: { encoding: "WKB" } },
            }),
          },
        ],
        schema: [
          { name: "id", type: "BYTE_ARRAY" },
          { name: "zone", type: "BYTE_ARRAY" },
        ],
      })),
      parquetRead: vi.fn(async (opts: { onComplete: (rows: unknown) => void }) => {
        opts.onComplete([{ id: "p-1", zone: "R-1", geometry: parquetQueryFeature.geometry }]);
      }),
    };
    const mockFetch: typeof globalThis.fetch = async () =>
      new Response(new Uint8Array(64), { headers: { "Content-Length": "64" } });

    const bundle = await openLayerBundle(pmAndPq, { fetch: mockFetch }, { drivers: { hyparquet: fakeHyparquet } });
    expect(bundle.mode).toBe("hybrid");
    expect(bundle.renderProtocol).toBe("pmtiles");
    expect(bundle.tileUrl).toBe("https://cdn.honua.io/v1/parcels.pmtiles");
    expect(bundle.dataSource?.protocol).toBe("geoparquet");

    const queried = await bundle.query({ limit: 5 });
    expect(queried.features).toHaveLength(1);
    expect(queried.features[0].properties.zone).toBe("R-1");

    // COG + GeoParquet hybrid bundle
    const cogAndPq = resolveLayerBundle(
      {
        imagery: { href: "./ndvi.tif", type: "image/tiff; application=geotiff" },
        zonal: { href: "./zonal.parquet", type: "application/geoparquet" },
      },
      "https://cdn.honua.io/ndvi/item.json",
    );
    expect(cogAndPq.mode).toBe("hybrid");
    expect(cogAndPq.visual?.kind).toBe("cog");
    expect(cogAndPq.data?.kind).toBe("geoparquet");
  });

  it("opens authenticated Honua exports following current.json redirect and resolving relative assets", async () => {
    const seenAuth: string[] = [];
    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      const u = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (headers["X-API-Key"]) seenAuth.push(`${u}:${headers["X-API-Key"]}`);

      if (u === "https://demo.honua.io/api/v1/exports/maui-parcels/current.json") {
        const res = new Response(
          JSON.stringify({
            id: "maui-parcels-v1",
            type: "Collection",
            assets: {
              tiles: { href: "./parcels.pmtiles", type: "application/vnd.pmtiles" },
              data: { href: "./parcels.parquet", type: "application/geoparquet" },
              style: { href: "./style.json", type: "application/json" },
              thumbnail: { href: "./thumb.png", type: "image/png" },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
        Object.defineProperty(res, "url", {
          value: "https://demo.honua.io/api/v1/exports/maui-parcels/v1/collection.json",
        });
        return res;
      }
      if (u === "https://demo.honua.io/api/v1/exports/maui-parcels/v1/README.md")
        return new Response("# Export README");
      if (u === "https://demo.honua.io/api/v1/exports/maui-parcels/v1/AGENTS.md")
        return new Response("# Export AGENTS");
      return new Response("Not Found", { status: 404 });
    };

    const honua = createHonua({ baseUrl: "https://demo.honua.io", apiKey: "secret-key", fetch: mockFetch });
    const bundle = await openHonuaExport(honua, "maui-parcels");

    expect(bundle.id).toBe("maui-parcels-v1");
    expect(bundle.mode).toBe("hybrid");
    expect(bundle.tileUrl).toBe("https://demo.honua.io/api/v1/exports/maui-parcels/v1/parcels.pmtiles");
    expect(bundle.dataAsset?.href).toBe("https://demo.honua.io/api/v1/exports/maui-parcels/v1/parcels.parquet");
    expect(bundle.styleAsset?.href).toBe("https://demo.honua.io/api/v1/exports/maui-parcels/v1/style.json");
    expect(bundle.thumbnailAsset?.href).toBe("https://demo.honua.io/api/v1/exports/maui-parcels/v1/thumb.png");
    expect(bundle.readme).toBe("# Export README");
    expect(bundle.agents).toBe("# Export AGENTS");
    expect(seenAuth.length).toBeGreaterThanOrEqual(3);
    await honua.dispose();
  });

  it("queries FlatGeobuf with bbox pushdown and inspects LAS 1.4 COPC binary headers via Range requests", async () => {
    const rects: unknown[] = [];
    const fgb = openFlatGeobufSource("https://cdn.honua.io/roads.fgb", {
      driver: {
        async *deserialize(_url, rect) {
          rects.push(rect);
          yield {
            type: "Feature",
            id: "r-1",
            geometry: { type: "Point", coordinates: [-156.45, 20.82] },
            properties: { class: "primary" },
          };
        },
      },
    });
    const res = await fgb.query({ bbox: [-156.7, 20.6, -156.0, 21.0] });
    expect(res.features).toHaveLength(1);
    expect(res.receipt.pushdown).toEqual(["bbox"]);
    expect(rects[0]).toEqual({ minX: -156.7, minY: 20.6, maxX: -156.0, maxY: 21.0 });

    const missingPeer = openFlatGeobufSource("https://cdn.honua.io/roads.fgb");
    await expect(missingPeer.query()).rejects.toBeInstanceOf(HonuaCapabilityNotSupportedError);

    // Inspect real LAS 1.4 + COPC Info VLR bytes via mocked Range fetch
    const copcBuf = buildMockCopcBuffer();
    const copcFetch: typeof globalThis.fetch = async (_u, init) => {
      expect((init?.headers as Record<string, string>).Range).toBe("bytes=0-1023");
      return new Response(copcBuf, { status: 206 });
    };
    const info = await inspectCopcHeader("https://cdn.honua.io/maui.copc.laz", { fetch: copcFetch });
    expect(info.version).toBe("1.4");
    expect(info.pointCount).toBe(1_250_000);
    expect(info.pointDataFormat).toBe(7);
    expect(info.bbox).toEqual([-156.6, 20.6, -156.1, 21.0]);
    expect(info.zRange).toEqual([0, 3055.5]);
    expect(info.isCopc).toBe(true);
    expect(info.copc).toEqual({
      center: [-156.35, 20.8, 1500],
      halfsize: 5000,
      spacing: 0.25,
      rootHierarchyOffset: 4096,
      rootHierarchySize: 256,
    });
  });
});
