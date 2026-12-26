let crcTable: Uint32Array | undefined;

export type TileEncoder = (
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
) => Promise<ArrayBuffer | ImageBitmap | Uint8Array>;

function crc32(bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
  return out;
}

function buildScanlines(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const rowBytes = width * 4 + 1;
  const raw = new Uint8Array(rowBytes * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * rowBytes] = 0;
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * rowBytes + 1);
  }
  return raw;
}

function wrapStoredZlib(raw: Uint8Array): Uint8Array {
  const maxBlock = 65535;
  const blockCount = Math.max(1, Math.ceil(raw.length / maxBlock));
  const zlib = new Uint8Array(2 + raw.length + blockCount * 5 + 4);
  zlib[0] = 0x78;
  zlib[1] = 0x01;
  let pos = 2;
  let a = 1;
  let b = 0;
  for (let off = 0; off < raw.length || off === 0; off += maxBlock) {
    const len = Math.min(maxBlock, raw.length - off);
    const isFinal = off + len >= raw.length ? 1 : 0;
    zlib[pos++] = isFinal;
    zlib[pos++] = len & 0xff;
    zlib[pos++] = (len >>> 8) & 0xff;
    const nlen = ~len & 0xffff;
    zlib[pos++] = nlen & 0xff;
    zlib[pos++] = (nlen >>> 8) & 0xff;
    for (let i = 0; i < len; i += 1) {
      const byte = raw[off + i];
      zlib[pos++] = byte;
      a = (a + byte) % 65521;
      b = (b + a) % 65521;
    }
    if (isFinal) break;
  }
  new DataView(zlib.buffer).setUint32(pos, ((b << 16) | a) >>> 0, false);
  return zlib.subarray(0, pos + 4);
}

export function encodeRawPng(rgba: Uint8ClampedArray, width: number, height: number): ArrayBuffer {
  const idatData = wrapStoredZlib(buildScanlines(rgba, width, height));
  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const c1 = pngChunk("IHDR", ihdr);
  const c2 = pngChunk("IDAT", idatData);
  const c3 = pngChunk("IEND", new Uint8Array(0));
  const png = new Uint8Array(sig.length + c1.length + c2.length + c3.length);
  png.set(sig, 0);
  png.set(c1, sig.length);
  png.set(c2, sig.length + c1.length);
  png.set(c3, sig.length + c1.length + c2.length);
  return png.buffer;
}

export async function encodeRgbaTile(
  rgba: Uint8ClampedArray,
  size: { readonly width: number; readonly height: number },
  custom?: TileEncoder,
): Promise<ArrayBuffer | ImageBitmap | Uint8Array> {
  const { width, height } = size;
  if (custom) return custom(rgba, width, height);
  if (typeof OffscreenCanvas !== "undefined" && typeof ImageData !== "undefined") {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
      if (typeof canvas.convertToBlob === "function") {
        return (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer();
      }
      if (typeof canvas.transferToImageBitmap === "function") return canvas.transferToImageBitmap();
    }
  }
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      const imgData = ctx.createImageData(width, height);
      imgData.data.set(rgba);
      ctx.putImageData(imgData, 0, 0);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (blob) return blob.arrayBuffer();
    }
  }
  return encodeRawPng(rgba, width, height);
}

const MERCATOR_MAX = 20037508.342789244;

export interface TileDstRect {
  readonly x0: number;
  readonly y0: number;
  readonly width: number;
  readonly height: number;
}

interface Wgs84ResampleSpec {
  readonly dst: TileDstRect;
  readonly tileSize: number;
  readonly mercBBox: readonly [number, number, number, number];
  readonly latRange: readonly [number, number];
}

export function blitRgbaIntoTile(src: Uint8ClampedArray, dst: TileDstRect, tileSize: number): Uint8ClampedArray {
  if (
    !Number.isInteger(tileSize) ||
    tileSize <= 0 ||
    !Number.isInteger(dst.x0) ||
    !Number.isInteger(dst.y0) ||
    !Number.isInteger(dst.width) ||
    !Number.isInteger(dst.height) ||
    dst.x0 < 0 ||
    dst.y0 < 0 ||
    dst.width < 0 ||
    dst.height < 0 ||
    dst.x0 + dst.width > tileSize ||
    dst.y0 + dst.height > tileSize
  ) {
    throw new RangeError("COG tile blit destination rectangle is out of bounds");
  }
  if (dst.x0 === 0 && dst.y0 === 0 && dst.width === tileSize && dst.height === tileSize) return src;
  const out = new Uint8ClampedArray(tileSize * tileSize * 4);
  const rowBytes = dst.width * 4;
  for (let row = 0; row < dst.height; row += 1) {
    const srcOff = row * rowBytes;
    const dstOff = ((dst.y0 + row) * tileSize + dst.x0) * 4;
    out.set(src.subarray(srcOff, srcOff + rowBytes), dstOff);
  }
  return out;
}

function resampleWgs84RgbaToTile(src: Uint8ClampedArray, spec: Wgs84ResampleSpec): Uint8ClampedArray {
  const { dst, tileSize, mercBBox, latRange } = spec;
  const [minLat, maxLat] = latRange;
  const latSpan = maxLat - minLat;
  if (!Number.isFinite(latSpan) || latSpan <= 0) return blitRgbaIntoTile(src, dst, tileSize);
  const out = new Uint8ClampedArray(tileSize * tileSize * 4);
  const rowBytes = dst.width * 4;
  const tileH = mercBBox[3] - mercBBox[1];
  for (let py = 0; py < dst.height; py += 1) {
    const mercY = mercBBox[3] - ((dst.y0 + py + 0.5) / tileSize) * tileH;
    const lat = (Math.atan(Math.sinh((mercY / MERCATOR_MAX) * Math.PI)) * 180) / Math.PI;
    const rawRow = Math.floor(((maxLat - lat) / latSpan) * dst.height);
    const srcY = Math.max(0, Math.min(dst.height - 1, rawRow));
    const srcOff = srcY * rowBytes;
    const dstOff = ((dst.y0 + py) * tileSize + dst.x0) * 4;
    out.set(src.subarray(srcOff, srcOff + rowBytes), dstOff);
  }
  return out;
}

export function blitCogTileRgba(
  rendered: Uint8ClampedArray,
  dst: TileDstRect,
  opts: {
    readonly tileSize: number;
    readonly epsg?: number;
    readonly mercBBox: readonly [number, number, number, number];
    readonly latRange: readonly [number, number];
  },
): Uint8ClampedArray {
  if (opts.epsg !== 4326) return blitRgbaIntoTile(rendered, dst, opts.tileSize);
  return resampleWgs84RgbaToTile(rendered, {
    dst,
    tileSize: opts.tileSize,
    mercBBox: opts.mercBBox,
    latRange: opts.latRange,
  });
}
