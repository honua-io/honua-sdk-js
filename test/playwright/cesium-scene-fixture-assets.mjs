/**
 * Deterministic 3D fixture assets for the real-Cesium scene-adapter browser lane.
 *
 * Every asset the fixture serves — the glTF/GLB model, the 3D-Tiles tilesets and
 * their tile content (glTF and `.pnts` point cloud), the server styling sidecar,
 * the quantized-mesh terrain layer descriptor and its terrain tiles, the imagery
 * tiles, and the ArcGIS MapServer service description — is generated here
 * in-process with nothing but the Node standard library. Two properties fall out
 * of that and both are load-bearing for honua-sdk-js#928:
 *
 *  1. The repository carries no binary blobs for this lane, so the fixture is
 *     reviewable as source and cannot drift from what the spec asserts.
 *  2. The fixture server can answer every request the real CesiumJS runtime
 *     makes without a single byte of network egress (REQ-001 / AC-5).
 *
 * The geometry is deliberately minimal (a single triangle, a two-triangle
 * terrain tile). The point of this lane is that the adapter's *bindings* reach
 * real Cesium loaders, GPU resources, and workers — not that the fixture is a
 * pretty scene.
 *
 * @module
 */

import zlib from "node:zlib";

/** Fixture anchor: offshore of Honolulu, matching the rest of the repo's demo data. */
export const FIXTURE_ORIGIN = Object.freeze({ longitude: -157.858, latitude: 21.307, height: 400 });

const GLTF_MAGIC = 0x46546c67; // "glTF"
const JSON_CHUNK_TYPE = 0x4e4f534a; // "JSON"
const BIN_CHUNK_TYPE = 0x004e4942; // "BIN\0"
const ARRAY_BUFFER_TARGET = 34962;
const ELEMENT_ARRAY_BUFFER_TARGET = 34963;
const COMPONENT_TYPE_FLOAT = 5126;
const COMPONENT_TYPE_UNSIGNED_SHORT = 5123;

/**
 * Build a valid, self-contained glTF 2.0 binary (`.glb`) holding one shaded
 * triangle in a local east-north-up frame.
 *
 * Used twice: directly as the `model-layer` (`glb`) primitive's asset, and as
 * the 3D-Tiles root tile's content — Cesium routes a tile whose payload starts
 * with the `glTF` magic through its glTF tile loader, so one generator covers
 * both model formats the adapter materializes.
 */
export function buildTriangleGlb() {
  const positions = new Float32Array([0, 0, 0, 40, 0, 0, 0, 40, 30]);
  const indices = new Uint16Array([0, 1, 2]);
  const positionBytes = Buffer.from(positions.buffer, positions.byteOffset, positions.byteLength);
  const indexBytes = Buffer.from(indices.buffer, indices.byteOffset, indices.byteLength);
  const binary = padTo4(Buffer.concat([positionBytes, indexBytes]), 0x00);

  const gltf = {
    asset: { version: "2.0", generator: "honua-sdk-js scene fixture" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: "honua-fixture-triangle" }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [
      {
        name: "honua-fixture-material",
        doubleSided: true,
        pbrMetallicRoughness: {
          baseColorFactor: [0.16, 0.63, 0.94, 1],
          metallicFactor: 0,
          roughnessFactor: 1,
        },
      },
    ],
    buffers: [{ byteLength: binary.byteLength }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: positionBytes.byteLength, target: ARRAY_BUFFER_TARGET },
      {
        buffer: 0,
        byteOffset: positionBytes.byteLength,
        byteLength: indexBytes.byteLength,
        target: ELEMENT_ARRAY_BUFFER_TARGET,
      },
    ],
    accessors: [
      {
        bufferView: 0,
        componentType: COMPONENT_TYPE_FLOAT,
        count: 3,
        type: "VEC3",
        min: [0, 0, 0],
        max: [40, 40, 30],
      },
      { bufferView: 1, componentType: COMPONENT_TYPE_UNSIGNED_SHORT, count: 3, type: "SCALAR" },
    ],
  };

  return encodeGlb(gltf, binary);
}

/**
 * A horizontal textured quad (glTF is y-up, so it lies in the x/-z plane) whose
 * base-colour texture is an *external* image next to the `.glb` rather than an
 * embedded buffer view.
 *
 * Cesium resolves that image against the model's own resource, so serving it
 * proves the texture request is derived from the tile's resource — which is the
 * only way a protected scene's credential transport can reach it.
 */
export function buildTexturedQuadGlb(imageUri) {
  const positions = new Float32Array([0, 0, 0, 40, 0, 0, 40, 0, -40, 0, 0, -40]);
  const texcoords = new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]);
  const indices = new Uint16Array([0, 1, 2, 0, 2, 3]);
  const views = [positions, texcoords, indices].map((array) =>
    Buffer.from(array.buffer, array.byteOffset, array.byteLength),
  );
  const binary = padTo4(Buffer.concat(views), 0x00);
  return encodeGlb(texturedQuadDocument(imageUri, views, binary.byteLength), binary);
}

function texturedQuadDocument(imageUri, views, binaryByteLength) {
  let byteOffset = 0;
  const bufferViews = views.map((view, index) => {
    const entry = { buffer: 0, byteOffset, byteLength: view.byteLength };
    byteOffset += view.byteLength;
    return { ...entry, target: index === 2 ? ELEMENT_ARRAY_BUFFER_TARGET : ARRAY_BUFFER_TARGET };
  });
  return {
    asset: { version: "2.0", generator: "honua-sdk-js scene fixture" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: "honua-fixture-textured-quad" }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material: 0 }] }],
    materials: [
      {
        doubleSided: true,
        pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 1 },
      },
    ],
    textures: [{ source: 0, sampler: 0 }],
    samplers: [{}],
    images: [{ uri: imageUri, mimeType: "image/png" }],
    buffers: [{ byteLength: binaryByteLength }],
    bufferViews,
    accessors: [
      { bufferView: 0, componentType: COMPONENT_TYPE_FLOAT, count: 4, type: "VEC3", min: [0, 0, -40], max: [40, 0, 0] },
      { bufferView: 1, componentType: COMPONENT_TYPE_FLOAT, count: 4, type: "VEC2" },
      { bufferView: 2, componentType: COMPONENT_TYPE_UNSIGNED_SHORT, count: 6, type: "SCALAR" },
    ],
  };
}

function encodeGlb(gltf, binary) {
  const jsonChunk = padTo4(Buffer.from(JSON.stringify(gltf), "utf8"), 0x20);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(GLTF_MAGIC, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonChunk.byteLength + 8 + binary.byteLength, 8);
  return Buffer.concat([header, chunk(jsonChunk, JSON_CHUNK_TYPE), chunk(binary, BIN_CHUNK_TYPE)]);
}

const WGS84_SEMI_MAJOR_AXIS = 6_378_137;
const WGS84_FIRST_ECCENTRICITY_SQUARED = 6.69437999014e-3;

/**
 * The column-major east-north-up frame at a geodetic position, as a 3D-Tiles
 * `root.transform`. Lets a tileset carry its own placement, the way a server
 * publishes one, instead of relying on the adapter's model-layer position.
 */
export function eastNorthUpTransform({ longitude, latitude, height = 0 }) {
  const lambda = (longitude * Math.PI) / 180;
  const phi = (latitude * Math.PI) / 180;
  const radius = WGS84_SEMI_MAJOR_AXIS / Math.sqrt(1 - WGS84_FIRST_ECCENTRICITY_SQUARED * Math.sin(phi) ** 2);
  const origin = [
    (radius + height) * Math.cos(phi) * Math.cos(lambda),
    (radius + height) * Math.cos(phi) * Math.sin(lambda),
    (radius * (1 - WGS84_FIRST_ECCENTRICITY_SQUARED) + height) * Math.sin(phi),
  ];
  const east = [-Math.sin(lambda), Math.cos(lambda), 0];
  const north = [-Math.sin(phi) * Math.cos(lambda), -Math.sin(phi) * Math.sin(lambda), Math.cos(phi)];
  const up = [Math.cos(phi) * Math.cos(lambda), Math.cos(phi) * Math.sin(lambda), Math.sin(phi)];
  return [...east, 0, ...north, 0, ...up, 0, ...origin, 1];
}

/**
 * A single-tile 3D-Tiles 1.1 tileset whose root content is {@link buildTriangleGlb}.
 *
 * The bounding volume is an axis-aligned box around the tile-local origin, not a
 * geographic region: the adapter places the tileset itself by assigning
 * `tileset.modelMatrix` from the primitive's `position`, so keeping the tileset's
 * own coordinates local is what makes that placement path observable.
 */
export function buildTilesetJson() {
  return {
    asset: { version: "1.1", tilesetVersion: "honua-fixture-1" },
    geometricError: 64,
    root: {
      boundingVolume: { box: [0, 0, 0, 60, 0, 0, 0, 60, 0, 0, 0, 60] },
      geometricError: 0,
      refine: "ADD",
      content: { uri: "content.glb" },
    },
  };
}

/**
 * A single-tile 3D-Tiles tileset that advertises the Honua server's
 * attribute-driven styling contract (`extras.honua_style`, honua-server#1206).
 *
 * The descriptor sits on the tileset JSON's *top-level* `extras`, which is what
 * CesiumJS surfaces as `Cesium3DTileset.extras` and therefore what the adapter's
 * auto-apply path reads. `uri` is relative, exactly as the contract specifies, so
 * the lane also exercises the resolution of the sidecar against the tileset URL.
 */
export function buildStyledTilesetJson() {
  return {
    asset: { version: "1.1", tilesetVersion: "honua-fixture-styled-1" },
    extras: {
      honua_style: { encoding: "3d-tiles-styling", version: "1.0", uri: HONUA_STYLE_SIDECAR_URI },
    },
    geometricError: 64,
    root: {
      boundingVolume: { box: [0, 0, 0, 60, 0, 0, 0, 60, 0, 0, 0, 60] },
      geometricError: 0,
      refine: "ADD",
      content: { uri: "content.glb" },
    },
  };
}

/** The sidecar's file name, relative to `tileset.json`, per the styling contract. */
export const HONUA_STYLE_SIDECAR_URI = "style.json";

/** The colour the sidecar paints the tileset. Asserted after the style reaches Cesium. */
export const HONUA_STYLE_COLOR = "#ff8800";

/**
 * The `style.json` sidecar the styled tileset advertises.
 *
 * `style.color` / `style.show` are already `Cesium3DTileStyle`-shaped per the
 * contract, so the adapter hands them through verbatim — which is precisely what
 * the spec then reads back off the live `Cesium3DTileStyle`.
 */
export function buildHonuaStyleSidecar() {
  return {
    encoding: "3d-tiles-styling",
    version: "1.0",
    defaultMaterial: { color: HONUA_STYLE_COLOR, opacity: 1 },
    style: {
      color: { conditions: [["true", `color('${HONUA_STYLE_COLOR}')`]] },
      show: { conditions: [["true", "true"]] },
    },
  };
}

/** Points per side of the fixture point cloud's square grid. */
export const POINT_CLOUD_GRID = 20;

/** Half-extent of the point grid, in metres, in the tile-local frame. */
export const POINT_CLOUD_HALF_EXTENT = 100;

/** Total points in {@link buildPointCloudPnts}. */
export const POINT_CLOUD_POINT_COUNT = POINT_CLOUD_GRID * POINT_CLOUD_GRID;

/**
 * A single-tile 3D-Tiles tileset whose root content is {@link buildPointCloudPnts}.
 *
 * Point clouds ride the same `model-layer` / `3d-tiles` path as any other
 * tileset in the renderer-neutral contract, so what makes this a *point-cloud*
 * row is the content format plus the primitive's `pointCloudShading` — not a
 * separate primitive kind.
 */
export function buildPointCloudTilesetJson() {
  const halfExtent = POINT_CLOUD_HALF_EXTENT + 10;
  return {
    asset: { version: "1.1", tilesetVersion: "honua-fixture-point-cloud-1" },
    geometricError: 64,
    root: {
      boundingVolume: { box: [0, 0, 0, halfExtent, 0, 0, 0, halfExtent, 0, 0, 0, 10] },
      geometricError: 0,
      refine: "ADD",
      content: { uri: "points.pnts" },
    },
  };
}

/**
 * Encode a 3D-Tiles 1.0 Point Cloud (`.pnts`) tile: a flat
 * {@link POINT_CLOUD_GRID}² grid of RGB points in the tile-local frame.
 *
 * `.pnts` rather than a glTF with `mode: POINTS` on purpose. Cesium 1.140 still
 * routes the `pnts` magic through its dedicated `PntsLoader`, and that is the
 * loader a real Honua point-cloud tileset lands on — so this row proves the
 * adapter's tileset path over the *point-cloud content pipeline*, not merely
 * over a glTF that happens to draw points.
 *
 * Layout follows the tile format exactly: a 28-byte header, a feature-table JSON
 * chunk padded with spaces so the binary body starts on an 8-byte boundary (the
 * `POSITION` float view is read straight out of that buffer, so the alignment is
 * load-bearing rather than cosmetic), then `POSITION` (float32 xyz) followed by
 * `RGB` (uint8).
 */
export function buildPointCloudPnts() {
  const positions = new Float32Array(POINT_CLOUD_POINT_COUNT * 3);
  const colors = new Uint8Array(POINT_CLOUD_POINT_COUNT * 3);
  const step = (POINT_CLOUD_HALF_EXTENT * 2) / (POINT_CLOUD_GRID - 1);
  let at = 0;
  for (let row = 0; row < POINT_CLOUD_GRID; row += 1) {
    for (let column = 0; column < POINT_CLOUD_GRID; column += 1) {
      positions[at * 3] = -POINT_CLOUD_HALF_EXTENT + column * step;
      positions[at * 3 + 1] = -POINT_CLOUD_HALF_EXTENT + row * step;
      positions[at * 3 + 2] = 0;
      colors[at * 3] = 60 + Math.round((195 * column) / (POINT_CLOUD_GRID - 1));
      colors[at * 3 + 1] = 60 + Math.round((195 * row) / (POINT_CLOUD_GRID - 1));
      colors[at * 3 + 2] = 220;
      at += 1;
    }
  }
  const positionBytes = Buffer.from(positions.buffer, positions.byteOffset, positions.byteLength);
  const colorBytes = Buffer.from(colors.buffer, colors.byteOffset, colors.byteLength);
  const featureTableBinary = padTo4(Buffer.concat([positionBytes, colorBytes]), 0x00);

  const featureTableJson = {
    POINTS_LENGTH: POINT_CLOUD_POINT_COUNT,
    POSITION: { byteOffset: 0 },
    RGB: { byteOffset: positionBytes.byteLength },
  };
  const rawJson = Buffer.from(JSON.stringify(featureTableJson), "utf8");
  const jsonPadding = (8 - ((PNTS_HEADER_BYTES + rawJson.byteLength) % 8)) % 8;
  const featureTableJsonChunk = Buffer.concat([rawJson, Buffer.alloc(jsonPadding, 0x20)]);

  const header = Buffer.alloc(PNTS_HEADER_BYTES);
  header.write("pnts", 0, "ascii");
  header.writeUInt32LE(1, 4); // version
  header.writeUInt32LE(PNTS_HEADER_BYTES + featureTableJsonChunk.byteLength + featureTableBinary.byteLength, 8);
  header.writeUInt32LE(featureTableJsonChunk.byteLength, 12);
  header.writeUInt32LE(featureTableBinary.byteLength, 16);
  header.writeUInt32LE(0, 20); // batch table JSON
  header.writeUInt32LE(0, 24); // batch table binary
  return Buffer.concat([header, featureTableJsonChunk, featureTableBinary]);
}

const PNTS_HEADER_BYTES = 28;

/** ArcGIS layer id the fixture MapServer publishes, and that the primitive requests. */
export const ARCGIS_MAP_SERVER_LAYER_ID = "0";

/**
 * The `?f=json` service description Cesium's `ArcGisMapServerImageryProvider`
 * fetches before it will issue a single image request.
 *
 * `tileInfo` is deliberately absent: without it Cesium falls back to the
 * dynamic-export path (`/export?...f=image`), which is the request shape the
 * adapter's MapServer mapping is actually about. A pre-cached `tileInfo` would
 * route around it and additionally pull in Cesium's missing-tile discard policy,
 * neither of which this row exists to cover.
 */
export function buildMapServerMetadata() {
  return {
    currentVersion: 11.2,
    serviceDescription: "Honua SDK scene-adapter fixture MapServer",
    mapName: "Layers",
    description: "Deterministic offline ArcGIS MapServer for the Cesium scene-adapter fixture.",
    copyrightText: "Honua SDK fixture",
    supportsDynamicLayers: false,
    layers: [{ id: Number(ARCGIS_MAP_SERVER_LAYER_ID), name: "honua-fixture", defaultVisibility: true }],
    spatialReference: { wkid: 4326 },
    singleFusedMapCache: false,
    capabilities: "Map,Query",
    supportedImageFormatTypes: "PNG32,PNG,JPG",
    fullExtent: { xmin: -180, ymin: -90, xmax: 180, ymax: 90, spatialReference: { wkid: 4326 } },
    initialExtent: { xmin: -180, ymin: -90, xmax: 180, ymax: 90, spatialReference: { wkid: 4326 } },
  };
}

/**
 * A quantized-mesh `layer.json` describing a two-level terrain pyramid that the
 * fixture server backs with {@link buildQuantizedMeshTile}.
 *
 * `available` is declared explicitly so Cesium requests exactly the tiles the
 * fixture can serve; nothing 404s, so the terrain path produces no console
 * noise for NFR-002 to trip over.
 */
export function buildTerrainLayerJson() {
  return {
    tilejson: "2.1.0",
    name: "honua-scene-fixture-terrain",
    description: "Deterministic offline quantized-mesh terrain for the Cesium scene-adapter fixture.",
    version: "1.0.0",
    format: "quantized-mesh-1.0",
    attribution: "Honua SDK fixture",
    schema: "tms",
    tiles: ["{z}/{x}/{y}.terrain"],
    projection: "EPSG:4326",
    bounds: [-180, -90, 180, 90],
    maxzoom: 0,
    minzoom: 0,
    extensions: [],
    available: [[{ startX: 0, startY: 0, endX: 1, endY: 0 }]],
  };
}

/**
 * Encode a minimal but structurally valid quantized-mesh 1.0 terrain tile: four
 * corner vertices at a constant height, two triangles, and the four edge-index
 * lists Cesium needs to stitch the tile to its neighbours.
 *
 * Vertex positions are derived by Cesium from the tiling scheme's rectangle plus
 * the quantized u/v/height grid and the min/max height, so the header's centre,
 * bounding sphere, and horizon-occlusion point are culling metadata only. They
 * are left zeroed with a whole-earth bounding radius: the lane asserts that the
 * adapter binds and tears down a real `CesiumTerrainProvider` whose tiles decode
 * without error, not that this particular flat tile survives culling.
 */
export function buildQuantizedMeshTile() {
  const header = Buffer.alloc(88);
  let offset = 0;
  for (const value of [0, 0, 0]) {
    header.writeDoubleLE(value, offset); // tile centre (ECEF), culling metadata
    offset += 8;
  }
  header.writeFloatLE(0, offset); // minimum height
  offset += 4;
  header.writeFloatLE(0, offset); // maximum height
  offset += 4;
  for (const value of [0, 0, 0]) {
    header.writeDoubleLE(value, offset); // bounding sphere center
    offset += 8;
  }
  header.writeDoubleLE(7_000_000, offset); // bounding sphere radius (whole-earth safe)
  offset += 8;
  for (const value of [0, 0, 0]) {
    header.writeDoubleLE(value, offset); // horizon occlusion point
    offset += 8;
  }

  // Four corners of the tile in the 0..32767 quantized u/v/height grid.
  const u = [0, 32767, 0, 32767];
  const v = [0, 0, 32767, 32767];
  const height = [0, 0, 0, 0];
  const vertexData = Buffer.alloc(4 + 3 * 2 * u.length);
  vertexData.writeUInt32LE(u.length, 0);
  writeZigZagDeltas(vertexData, 4, u);
  writeZigZagDeltas(vertexData, 4 + 2 * u.length, v);
  writeZigZagDeltas(vertexData, 4 + 4 * u.length, height);

  const triangles = [
    [0, 1, 2],
    [1, 3, 2],
  ];
  const indexData = Buffer.alloc(4 + 2 * 3 * triangles.length);
  indexData.writeUInt32LE(triangles.length, 0);
  writeHighWaterMarkIndices(indexData, 4, triangles.flat());

  const edges = [
    [0, 2], // west
    [0, 1], // south
    [1, 3], // east
    [2, 3], // north
  ];
  const edgeChunks = edges.map((indices) => {
    const buffer = Buffer.alloc(4 + 2 * indices.length);
    buffer.writeUInt32LE(indices.length, 0);
    indices.forEach((index, position) => buffer.writeUInt16LE(index, 4 + 2 * position));
    return buffer;
  });

  return Buffer.concat([header, vertexData, indexData, ...edgeChunks]);
}

/**
 * Encode a solid-colour 8-bit RGB PNG of the given size with `node:zlib`.
 *
 * Cesium's `UrlTemplateImageryProvider` uploads whatever the tile URL returns to
 * a texture; a real decodable PNG is what makes that a real GPU upload rather
 * than a decode error the spec would then have to tolerate.
 */
export function buildSolidPng(size = 256, rgb = [10, 58, 92]) {
  const stride = size * 3 + 1;
  const raw = Buffer.alloc(stride * size);
  for (let row = 0; row < size; row += 1) {
    const rowStart = row * stride;
    raw[rowStart] = 0; // filter type: none
    for (let column = 0; column < size; column += 1) {
      const pixel = rowStart + 1 + column * 3;
      raw[pixel] = rgb[0];
      raw[pixel + 1] = rgb[1];
      raw[pixel + 2] = rgb[2];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: truecolour
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // adaptive filtering
  ihdr[12] = 0; // no interlace
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function chunk(payload, type) {
  const head = Buffer.alloc(8);
  head.writeUInt32LE(payload.byteLength, 0);
  head.writeUInt32LE(type, 4);
  return Buffer.concat([head, payload]);
}

function padTo4(buffer, fill) {
  const remainder = buffer.byteLength % 4;
  if (remainder === 0) return buffer;
  return Buffer.concat([buffer, Buffer.alloc(4 - remainder, fill)]);
}

function writeZigZagDeltas(buffer, byteOffset, values) {
  let previous = 0;
  values.forEach((value, index) => {
    const delta = value - previous;
    previous = value;
    buffer.writeUInt16LE(((delta << 1) ^ (delta >> 31)) & 0xffff, byteOffset + index * 2);
  });
}

function writeHighWaterMarkIndices(buffer, byteOffset, indices) {
  let highest = 0;
  indices.forEach((index, position) => {
    buffer.writeUInt16LE(highest - index, byteOffset + position * 2);
    if (index === highest) highest += 1;
  });
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, payload) {
  const typeBytes = Buffer.from(type, "ascii");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(payload.byteLength, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBytes, payload])), 0);
  return Buffer.concat([length, typeBytes, payload, crc]);
}
