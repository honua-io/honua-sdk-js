import { HonuaHttpError, HonuaValidationError } from "../errors.js";
import type { CopcHeaderInfo, CopcVlrInfo } from "./types.js";

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let end = offset + length;
  while (end > offset && bytes[end - 1] === 0) end -= 1;
  let out = "";
  for (let i = offset; i < end; i += 1) {
    if (bytes[i] === 0) break;
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

async function fetchCopcBytes(
  url: string,
  options: {
    readonly fetch?: typeof globalThis.fetch;
    readonly headers?: Readonly<Record<string, string>>;
    readonly signal?: AbortSignal;
    readonly buffer?: ArrayBuffer | Uint8Array;
  },
): Promise<Uint8Array> {
  if (options.buffer) {
    return options.buffer instanceof Uint8Array ? options.buffer : new Uint8Array(options.buffer);
  }
  const fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
  const res = await fetchImpl(url, {
    headers: { Range: "bytes=0-1023", ...options.headers },
    signal: options.signal,
  });
  if (!res.ok) throw new HonuaHttpError(res.status, res.statusText || `HTTP ${res.status}`, { url, method: "GET" });
  return new Uint8Array(await res.arrayBuffer());
}

function findCopcVlr(bytes: Uint8Array, view: DataView, headerSize: number): CopcVlrInfo | undefined {
  const numberOfVlrs = view.getUint32(100, true);
  let offset = headerSize;
  for (let i = 0; i < numberOfVlrs && offset + 54 <= bytes.byteLength; i += 1) {
    const userId = readAscii(bytes, offset + 2, 16);
    const recordId = view.getUint16(offset + 18, true);
    const recLen = view.getUint16(offset + 20, true);
    const bodyStart = offset + 54;
    if (userId === "copc" && recordId === 1 && bodyStart + 56 <= bytes.byteLength) {
      return {
        center: [
          view.getFloat64(bodyStart, true),
          view.getFloat64(bodyStart + 8, true),
          view.getFloat64(bodyStart + 16, true),
        ],
        halfsize: view.getFloat64(bodyStart + 24, true),
        spacing: view.getFloat64(bodyStart + 32, true),
        rootHierarchyOffset: Number(view.getBigUint64(bodyStart + 40, true)),
        rootHierarchySize: Number(view.getBigUint64(bodyStart + 48, true)),
      };
    }
    offset = bodyStart + recLen;
  }
  return undefined;
}

/** Parse a LAS 1.4 + COPC VLR header directly from a `.copc.laz` file via HTTP Range (`bytes=0-1023`). */
export async function inspectCopcHeader(
  url: string,
  options: {
    readonly fetch?: typeof globalThis.fetch;
    readonly headers?: Readonly<Record<string, string>>;
    readonly signal?: AbortSignal;
    readonly buffer?: ArrayBuffer | Uint8Array;
  } = {},
): Promise<CopcHeaderInfo> {
  const bytes = await fetchCopcBytes(url, options);
  if (bytes.byteLength < 227) throw new HonuaValidationError("COPC/LAS header truncated (expected at least 227 bytes)");
  const magic = readAscii(bytes, 0, 4);
  if (magic !== "LASF") throw new HonuaValidationError(`Invalid LAS/COPC signature "${magic}" (expected "LASF")`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const [versionMajor, versionMinor] = [bytes[24], bytes[25]];
  const extCount =
    versionMajor === 1 && versionMinor >= 4 && bytes.byteLength >= 255 ? Number(view.getBigUint64(247, true)) : 0;
  const copc = findCopcVlr(bytes, view, view.getUint16(94, true));
  return {
    url,
    version: `${versionMajor}.${versionMinor}`,
    pointCount: extCount > 0 ? extCount : view.getUint32(107, true),
    pointDataFormat: bytes[104] & 0x3f,
    bbox: [
      view.getFloat64(187, true),
      view.getFloat64(203, true),
      view.getFloat64(179, true),
      view.getFloat64(195, true),
    ],
    zRange: [view.getFloat64(219, true), view.getFloat64(211, true)],
    isCopc: Boolean(copc),
    ...(copc ? { copc } : {}),
  };
}
