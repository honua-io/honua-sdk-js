import { expect, it, vi } from "vitest";
import { HonuaHttpError } from "../src/core/errors.js";
import {
  VectorTileServerClient,
  type VectorTileServerTransport,
  createVectorTileServerClient,
} from "../src/core/vector-tiles.js";

it("reads metadata, styles, sprites, glyphs, and tilemaps", async () => {
  const paths: string[] = [];
  const transport: VectorTileServerTransport = {
    pipelineFetch: vi.fn(async (_method, path) => {
      paths.push(path);
      if (path.endsWith(".png"))
        return new Response(new Uint8Array([1, 2, 3]), { headers: { "Content-Type": "image/png" } });
      if (path.endsWith(".pbf"))
        return new Response(new Uint8Array([9, 8]), { headers: { "Content-Type": "application/x-protobuf" } });
      if (path.includes("/tilemap")) {
        return new Response(
          JSON.stringify({ adjusted: false, location: { left: 0, top: 0, width: 2, height: 2 }, data: [1, 1, 1, 0] }),
        );
      }
      return new Response(JSON.stringify({ name: "basemap", capabilities: "TilesOnly", version: 8, sources: {} }));
    }),
  };
  const client = createVectorTileServerClient(transport, { serviceId: "basemap" });
  const meta = await client.getServiceInfo();
  const style = await client.getDefaultStyle<{ version: number }>();
  const rootStyle = await client.getStyleResource<{ version: number }>("root.json");
  await client.getSpriteJson({ highDpi: true });
  const spriteImg = await client.getSpriteImage({ highDpi: false });
  const glyphs = await client.getGlyphs("DejaVu Sans", "0-255");
  const tileMap = await client.getTileMap({ z: 2, y: 1, x: 1, width: 2, height: 2 });
  expect(meta.capabilities).toBe("TilesOnly");
  expect(style.version).toBe(8);
  expect(rootStyle.version).toBe(8);
  expect(spriteImg.bytes).toEqual(new Uint8Array([1, 2, 3]));
  expect(glyphs.bytes).toEqual(new Uint8Array([9, 8]));
  expect(tileMap.data).toEqual([1, 1, 1, 0]);
  expect(paths).toContain("/rest/services/basemap/VectorTileServer/resources/sprites/sprite@2x.json");
  expect(paths).toContain("/rest/services/basemap/VectorTileServer/resources/fonts/DejaVu%20Sans/0-255.pbf");
  expect(paths).toContain("/rest/services/basemap/VectorTileServer/tilemap/2/1/1/2/2");
});

it("handles HTTP 200 PBF tiles and HTTP 204 empty tiles", async () => {
  const transport: VectorTileServerTransport = {
    pipelineFetch: vi.fn(async (_method, path) => {
      if (path.endsWith("/5/10/12.pbf")) {
        return new Response(null, { status: 204, headers: { ETag: '"empty"' } });
      }
      return new Response(new Uint8Array([0x1a, 0x05]), {
        status: 200,
        headers: { "Content-Type": "application/x-protobuf", ETag: '"tile-1"' },
      });
    }),
  };
  const client = new VectorTileServerClient(transport, { serviceId: "parcels" });
  const populated = await client.getTile({ z: 5, y: 10, x: 11 });
  const empty = await client.getTile({ z: 5, y: 10, x: 12 });
  expect(populated.empty).toBe(false);
  expect(populated.bytes).toEqual(new Uint8Array([0x1a, 0x05]));
  expect(empty.empty).toBe(true);
  expect(empty.status).toBe(204);
  expect(empty.bytes.byteLength).toBe(0);
});

it("rejects traversal paths, bad glyph ranges, and GeoServices JSON error envelopes on JSON and binary routes", async () => {
  const transport: VectorTileServerTransport = {
    pipelineFetch: vi.fn(
      async () =>
        new Response(JSON.stringify({ error: { code: 404, message: "Service not found" } }), {
          headers: { "Content-Type": "application/json" },
        }),
    ),
  };
  const client = new VectorTileServerClient(transport, { serviceId: "parcels" });
  expect(() => client.getStyleResource("../secret.json")).toThrow(RangeError);
  expect(() => client.getGlyphs("DejaVu", "bad-range")).toThrow(RangeError);
  await expect(client.getServiceInfo()).rejects.toThrow(HonuaHttpError);
  await expect(client.getTile({ z: 1, y: 0, x: 0 })).rejects.toThrow(HonuaHttpError);
  await expect(client.getSpriteImage()).rejects.toThrow(HonuaHttpError);
});
