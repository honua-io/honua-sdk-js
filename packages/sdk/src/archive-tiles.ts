import type { BBox, Feature } from "geojson";
import { HonuaCapabilityNotSupportedError, HonuaValidationError } from "./errors.js";
import type { SourceAccess } from "./http.js";
import { loadLibrary } from "./optional-peer.js";
import { TILE_TYPE_NAMES } from "./pmtiles.js";
import { discardReply, readBytes } from "./server-reply.js";

interface TileRequest {
  readonly url: string;
}
type TileHandler = (request: TileRequest, abort: AbortController) => Promise<{ readonly data: unknown }>;

interface ProtocolHost {
  addProtocol?: (scheme: string, handler: TileHandler) => void;
}

/** The layers of a vector archive, with rows that stand for the values its description names. */
export interface ArchiveLayers {
  readonly names: readonly string[];
  /** False when the description gives every layer a type and none is an area. */
  readonly mayHaveAreas: boolean;
  /** Values that occur in the layers, which can be only the first ones. */
  readonly listed: readonly Feature[];
  /** Values over the whole range of each number. */
  readonly spread: readonly Feature[];
}

export interface ArchiveTiles {
  /** The source to add to the map. */
  readonly source: Readonly<Record<string, unknown>>;
  /** Absent when the tiles are images. */
  readonly layers?: ArchiveLayers;
  readonly bounds?: BBox;
  close(): void;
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

interface AttributeStatistics {
  readonly attribute: string;
  /** How many different values there are. */
  readonly count?: number;
  readonly values?: readonly unknown[];
  readonly min?: number;
  readonly max?: number;
}

interface ArchiveMetadata {
  readonly vector_layers?: readonly { readonly id: string }[];
  readonly tilestats?: {
    readonly layers?: readonly {
      readonly layer: string;
      readonly geometry?: string;
      readonly attributes?: readonly AttributeStatistics[];
    }[];
  };
}

const RAMP_STEPS = 100;

const listedValues = ({ values = [] }: AttributeStatistics) => values;

/** Every value of an attribute, or steps over the range of a number when only its first values are listed. */
function spreadValues({ values = [], count, min, max }: AttributeStatistics): readonly unknown[] {
  if (values.length === count || typeof min !== "number" || typeof max !== "number") return values;
  return Array.from({ length: RAMP_STEPS + 1 }, (_, step) => min + ((max - min) * step) / RAMP_STEPS);
}

const rowsWith = (
  attributes: readonly AttributeStatistics[],
  valuesOf: (statistics: AttributeStatistics) => readonly unknown[],
): Feature[] =>
  attributes.flatMap((statistics) =>
    valuesOf(statistics).map((value) => ({
      type: "Feature" as const,
      geometry: null as never,
      properties: { [statistics.attribute]: value },
    })),
  );

function layersOf({ vector_layers = [], tilestats }: ArchiveMetadata): ArchiveLayers {
  const names = vector_layers.map(({ id }) => id);
  const described = names.map((name) => tilestats?.layers?.find(({ layer }) => layer === name));
  const attributes = described.flatMap((layer) => layer?.attributes ?? []);
  return {
    names,
    mayHaveAreas: described.some((layer) => !layer?.geometry || layer.geometry.endsWith("Polygon")),
    listed: rowsWith(attributes, listedValues),
    spread: rowsWith(attributes, spreadValues),
  };
}

/** The `pmtiles` peer reads addresses with its own scheme only, which an app may have given to a handler of its own. */
const PEER_SCHEME = "pmtiles";
const SCHEME = `honua-${PEER_SCHEME}`;
const openArchives = new Map<string, TileHandler>();

const readTile: TileHandler = async (request, abort) => {
  const address = request.url.slice(`${SCHEME}://`.length);
  const key = address.replace(/\/\d+\/\d+\/\d+$/, "");
  const read = openArchives.get(key);
  if (!read) throw new HonuaValidationError("The archive is no longer on a map");
  return read({ ...request, url: `${PEER_SCHEME}://${address}` }, abort);
};

function freeKey(url: string): string {
  let key = url;
  for (let n = 2; openArchives.has(key); n += 1) key = `${url}#${n}`;
  return key;
}

interface ArchiveHeader {
  readonly tileType: number;
  readonly minZoom: number;
  readonly maxZoom: number;
  readonly minLon: number;
  readonly minLat: number;
  readonly maxLon: number;
  readonly maxLat: number;
}

/** A header with nothing but zeros does not say where its tiles are. */
function boundsOf({ minLon, minLat, maxLon, maxLat }: ArchiveHeader): BBox | undefined {
  const bounds: BBox = [minLon, minLat, maxLon, maxLat];
  return bounds.some(Boolean) ? bounds : undefined;
}

/** The source to give the map library for the archive that is served under `key`. */
function mapSourceOf(header: ArchiveHeader, key: string) {
  const bounds = boundsOf(header);
  return {
    ...(TILE_TYPE_NAMES[header.tileType] === "mvt" ? { type: "vector" } : { type: "raster", tileSize: 256 }),
    tiles: [`${SCHEME}://${key}/{z}/{x}/{y}`],
    minzoom: header.minZoom,
    maxzoom: header.maxZoom,
    ...(bounds && { bounds }),
  };
}

/**
 * Read what an archive says about itself and serve its tiles under a key of its own, so two sources on one map library
 * never share a sign-in.
 */
export async function openArchiveTiles(
  maplibre: ProtocolHost,
  url: string,
  access: SourceAccess,
): Promise<ArchiveTiles> {
  const cannot = (capability: string) => new HonuaCapabilityNotSupportedError(capability, "pmtiles", url);
  if (typeof maplibre.addProtocol !== "function") throw cannot("tiles (the map library has no `addProtocol`)");
  const peer = await loadLibrary<any>("pmtiles", { driver: access.driver, member: "Protocol", protocol: "pmtiles" });

  const key = freeKey(url);
  const archive = new peer.PMTiles(archiveReader({ url, key }, access, peer));
  const protocol = new peer.Protocol();
  protocol.add(archive);
  const read: TileHandler = protocol.tile.bind(protocol);
  openArchives.set(key, read);
  const close = () => {
    if (openArchives.get(key) === read) openArchives.delete(key);
  };
  try {
    const header: ArchiveHeader = await archive.getHeader();
    const format = TILE_TYPE_NAMES[header.tileType] ?? "unknown";
    if (format === "unknown") throw cannot(`tiles of type ${header.tileType}`);
    const layers = format === "mvt" ? layersOf((await archive.getMetadata()) ?? {}) : undefined;
    if (layers?.names.length === 0) throw cannot("drawing (the archive does not name its layers)");

    maplibre.addProtocol(SCHEME, readTile);
    return { source: mapSourceOf(header, key), layers, bounds: boundsOf(header), close };
  } catch (error) {
    close();
    throw error;
  }
}
