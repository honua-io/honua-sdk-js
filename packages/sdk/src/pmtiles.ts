import type { BBox } from "geojson";
import { HonuaCapabilityNotSupportedError, HonuaValidationError } from "./errors.js";
import { type HttpTransport, type SourceAccess, withSourceAccess } from "./http.js";
import { loadLibrary } from "./optional-peer.js";
import { discardReply, readBytes } from "./server-reply.js";
import type { HonuaSource, OpenOptions, SourceMetadata } from "./types.js";

const PMTILES_MAGIC = "PMTiles";
const TILE_TYPE_NAMES: Record<number, string> = {
  0: "unknown",
  1: "mvt",
  2: "png",
  3: "jpeg",
  4: "webp",
  5: "avif",
};

export interface PMTilesHeaderInfo {
  readonly specVersion: number;
  readonly tileType: string;
  readonly minZoom: number;
  readonly maxZoom: number;
  readonly bounds: BBox;
  readonly center: readonly [number, number, number];
  readonly clustered: boolean;
}

/** Parses the 127-byte PMTiles v3 binary header directly without requiring any runtime peer. */
export function parsePMTilesHeader(buffer: ArrayBuffer): PMTilesHeaderInfo {
  if (buffer.byteLength < 127) {
    throw new HonuaValidationError("PMTiles header truncated (expected at least 127 bytes)");
  }
  const bytes = new Uint8Array(buffer, 0, 127);
  const magic = String.fromCharCode(...bytes.slice(0, 7));
  if (magic !== PMTILES_MAGIC) {
    throw new HonuaValidationError(`Invalid PMTiles magic bytes: "${magic}"`);
  }
  const view = new DataView(buffer, 0, 127);
  const specVersion = view.getUint8(7);
  if (specVersion !== 3) {
    throw new HonuaValidationError(`Unsupported PMTiles spec version: ${specVersion}`);
  }
  const clustered = view.getUint8(97) === 1;
  const tileTypeCode = view.getUint8(99);
  const minZoom = view.getUint8(100);
  const maxZoom = view.getUint8(101);
  const minLon = view.getInt32(102, true) / 1e7;
  const minLat = view.getInt32(106, true) / 1e7;
  const maxLon = view.getInt32(110, true) / 1e7;
  const maxLat = view.getInt32(114, true) / 1e7;
  const centerZoom = view.getUint8(118);
  const centerLon = view.getInt32(119, true) / 1e7;
  const centerLat = view.getInt32(123, true) / 1e7;

  return {
    specVersion,
    tileType: TILE_TYPE_NAMES[tileTypeCode] ?? "unknown",
    minZoom,
    maxZoom,
    bounds: [minLon, minLat, maxLon, maxLat],
    center: [centerLon, centerLat, centerZoom],
    clustered,
  };
}

interface ProtocolHost {
  addProtocol?: (scheme: string, handler: unknown) => void;
}

const registeredProtocols = new WeakMap<ProtocolHost, { readonly protocol: any; readonly peer: any }>();

export async function ensurePMTilesProtocol(maplibre: ProtocolHost, driver?: unknown) {
  if (typeof maplibre.addProtocol !== "function") return undefined;
  const existing = registeredProtocols.get(maplibre);
  if (existing) return existing;
  const peer = await loadLibrary<any>("pmtiles", { driver, member: "Protocol", protocol: "pmtiles" });
  const protocol = new peer.Protocol();
  maplibre.addProtocol("pmtiles", protocol.tile.bind(protocol));
  const registered = { protocol, peer };
  registeredProtocols.set(maplibre, registered);
  return registered;
}

/** Chrome on Windows fails to read partial replies back from its HTTP cache. */
const cannotCacheRanges = () =>
  /Windows/.test(globalThis.navigator?.userAgent ?? "") && /Chrom|Edg|OPR|Brave/.test(navigator.userAgent);

/** Archive reads for the `pmtiles` peer, sent through the transport that opened the source. */
function archiveReader(
  { url, key }: { readonly url: string; readonly key: string },
  { transport, headers }: SourceAccess,
  peer: { readonly EtagMismatch: new (message: string) => Error },
) {
  let changed = false;
  return {
    getKey: () => key,
    async getBytes(...[offset, length, signal, etag]: [number, number, AbortSignal?, string?]) {
      const cache = changed ? "reload" : cannotCacheRanges() ? "no-store" : undefined;
      const range = { ...headers, Range: `bytes=${offset}-${offset + length - 1}` };
      const bytes = await transport.request(url, { headers: range, signal, cache }, async (response, request) => {
        const size = Number(response.headers.get("content-length") ?? Number.NaN);
        if (response.status !== 206 && !(size <= length)) {
          await discardReply(response, request);
          throw new HonuaCapabilityNotSupportedError("range requests", "pmtiles", url);
        }
        const tag = response.headers.get("etag");
        return {
          data: await readBytes(response, request),
          etag: tag?.startsWith("W/") ? undefined : (tag ?? undefined),
          cacheControl: response.headers.get("cache-control") ?? undefined,
          expires: response.headers.get("expires") ?? undefined,
        };
      });
      changed = Boolean(etag && bytes.etag && etag !== bytes.etag);
      if (changed) throw new peer.EtagMismatch("The archive changed while it was being read");
      return bytes;
    },
  };
}

/** Serve one opened archive under a key of its own, so two sources on one map library never share a sign-in. */
export async function openArchiveTiles(
  maplibre: ProtocolHost,
  url: string,
  access: SourceAccess,
): Promise<{ readonly url: string; close(): void }> {
  const registered = await ensurePMTilesProtocol(maplibre, access.driver);
  if (!registered) return { url: `pmtiles://${url}`, close() {} };
  const { protocol, peer } = registered;
  let key = url;
  for (let n = 2; protocol.get(key); n += 1) key = `${url}#${n}`;
  protocol.add(new peer.PMTiles(archiveReader({ url, key }, access, peer)));
  return { url: `pmtiles://${key}`, close: () => protocol.tiles.delete(key) };
}

export function createPMTilesSource<P extends Record<string, unknown> = Record<string, unknown>>(
  url: string,
  transport: HttpTransport,
  options: OpenOptions = {},
): HonuaSource<P> {
  const id =
    options.id ??
    (url
      .split("/")
      .pop()
      ?.replace(/\.pmtiles$/i, "") ||
      "pmtiles");
  let cached: SourceMetadata | undefined;

  const source: HonuaSource<P> = {
    id,
    protocol: "pmtiles",
    url,

    async inspect(opts) {
      if (!opts?.refresh && cached) return cached;
      const header = await transport.request(
        url,
        { headers: { Range: "bytes=0-126", ...options.headers }, signal: opts?.signal ?? options.signal },
        async (...reply) => parsePMTilesHeader(await readBytes(...reply)),
      );
      cached = {
        id,
        protocol: "pmtiles",
        url,
        crs: "OGC:CRS84",
        bbox: header.bounds,
        fields: [],
        pmtiles: header as unknown as Record<string, unknown>,
        capabilities: {
          query: false,
          filter: false,
          spatialFilter: false,
          pagination: false,
          count: false,
          extent: true,
          edit: false,
          stream: false,
          vectorTiles: header.tileType === "mvt",
          rasterTiles: header.tileType !== "mvt",
        },
      };
      return cached;
    },

    async query() {
      throw new HonuaCapabilityNotSupportedError("query", "pmtiles", id);
    },

    async count() {
      throw new HonuaCapabilityNotSupportedError("count", "pmtiles", id);
    },

    async extent(_query, opts) {
      const meta = await this.inspect({ signal: opts?.signal });
      return meta.bbox ?? null;
    },

    stream() {
      throw new HonuaCapabilityNotSupportedError("stream", "pmtiles", id);
    },

    async applyEdits() {
      throw new HonuaCapabilityNotSupportedError("edit", "pmtiles", id);
    },
  };
  return withSourceAccess(source, { transport, headers: options.headers, driver: options.driver });
}
