import { expect, it, vi } from "vitest";
import {
  QUANTIZED_MESH_HEADER_BYTE_LENGTH,
  TERRAIN_RGB_NODATA_SENTINEL_METERS,
  TerrainClient,
  type TerrainTransport,
  createTerrainClient,
  decodeTerrainRgbElevation,
  encodeTerrainRgbElevation,
  isTerrainRgbNoData,
  parseQuantizedMeshHeader,
} from "../src/core/terrain.js";

function buildQuantizedMeshHeaderBytes(): Uint8Array {
  const bytes = new Uint8Array(QUANTIZED_MESH_HEADER_BYTE_LENGTH + 4);
  const view = new DataView(bytes.buffer);
  view.setFloat64(0, 100.5, true);
  view.setFloat64(8, 200.25, true);
  view.setFloat64(16, 300.75, true);
  view.setFloat32(24, -12.5, true);
  view.setFloat32(28, 1842.5, true);
  view.setFloat64(32, 101.0, true);
  view.setFloat64(40, 201.0, true);
  view.setFloat64(48, 301.0, true);
  view.setFloat64(56, 512.0, true);
  view.setFloat64(64, 0.1, true);
  view.setFloat64(72, 0.2, true);
  view.setFloat64(80, 0.3, true);
  return bytes;
}

it("decodes and encodes Terrain-RGB elevations accurately", () => {
  expect(decodeTerrainRgbElevation(0, 0, 0)).toBe(TERRAIN_RGB_NODATA_SENTINEL_METERS);
  expect(isTerrainRgbNoData(0, 0, 0)).toBe(true);
  expect(isTerrainRgbNoData(1, 134, 160)).toBe(false);
  expect(decodeTerrainRgbElevation(1, 134, 160)).toBeCloseTo(0, 6);
  const everestRgb = encodeTerrainRgbElevation(8848.8);
  expect(decodeTerrainRgbElevation(everestRgb[0], everestRgb[1], everestRgb[2])).toBeCloseTo(8848.8, 1);
  expect(() => decodeTerrainRgbElevation(256, 0, 0)).toThrow(RangeError);
});

it("parses the 88-byte little-endian Quantized-Mesh header and rejects short buffers", () => {
  const header = parseQuantizedMeshHeader(buildQuantizedMeshHeaderBytes());
  expect(header.centerX).toBe(100.5);
  expect(header.centerY).toBe(200.25);
  expect(header.centerZ).toBe(300.75);
  expect(header.minimumHeight).toBe(-12.5);
  expect(header.maximumHeight).toBe(1842.5);
  expect(header.boundingSphereRadius).toBe(512);
  expect(header.horizonOcclusionPointZ).toBeCloseTo(0.3, 6);
  expect(() => parseQuantizedMeshHeader(new Uint8Array(40))).toThrow(RangeError);
});

it("fetches Terrain-RGB tile.json and XYZ PNG tiles", async () => {
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  const calls: string[] = [];
  const transport: TerrainTransport = {
    pipelineFetch: vi.fn(async (_method, path) => {
      calls.push(path);
      if (path.endsWith("/tile.json")) {
        return new Response(
          JSON.stringify({ tilejson: "3.0.0", format: "terrain-rgb", minzoom: 0, maxzoom: 14, tiles: [] }),
          {
            headers: { "Content-Type": "application/json" },
          },
        );
      }
      return new Response(pngBytes, { headers: { "Content-Type": "image/png", ETag: '"t-1"' } });
    }),
  };
  const client = createTerrainClient(transport);
  const metadata = await client.getTileJson("dem-us");
  const tile = await client.getTerrainRgbTile("dem-us", { z: 8, x: 42, y: 99 });
  expect(metadata.format).toBe("terrain-rgb");
  expect(tile.bytes).toEqual(pngBytes);
  expect(tile.etag).toBe('"t-1"');
  expect(calls).toEqual(["/terrain/dem-us/tile.json", "/terrain/dem-us/8/42/99.png"]);
});

it("fetches Quantized-Mesh layer.json and .terrain tiles with optional vertex normals header", async () => {
  const rawMesh = buildQuantizedMeshHeaderBytes();
  const gzipped = new Uint8Array([0x1f, 0x8b, 0x08, 0x00, ...new Uint8Array(90)]);
  const acceptHeaders: string[] = [];
  const transport: TerrainTransport = {
    pipelineFetch: vi.fn(async (_method, path, init) => {
      const headers = new Headers(init?.headers);
      acceptHeaders.push(headers.get("accept") ?? "");
      if (path.endsWith("/layer.json")) {
        return new Response(
          JSON.stringify({ tilejson: "2.1.0", format: "quantized-mesh-1.0", scheme: "tms", tiles: [] }),
          {
            headers: { "Content-Type": "application/json" },
          },
        );
      }
      const body = path.endsWith("/1/0/0.terrain") ? rawMesh : gzipped;
      return new Response(new Uint8Array(body), { headers: { "Content-Type": "application/vnd.quantized-mesh" } });
    }),
  };
  const client = new TerrainClient(transport);
  const layer = await client.getLayerJson("dem-alps");
  const mesh = await client.getQuantizedMeshTile("dem-alps", { z: 1, x: 0, y: 0 }, { includeVertexNormals: true });
  const compressed = await client.getQuantizedMeshTile("dem-alps", { z: 2, x: 1, y: 1 });
  expect(layer.scheme).toBe("tms");
  expect(mesh.header?.maximumHeight).toBe(1842.5);
  expect(compressed.header).toBeUndefined();
  expect(acceptHeaders[1]).toContain("extensions=octvertexnormals");
  expect(acceptHeaders[2]).toBe("application/vnd.quantized-mesh");
});
