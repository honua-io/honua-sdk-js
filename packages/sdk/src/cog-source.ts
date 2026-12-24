import type { BBox } from "geojson";
import { crsName, requireRowsCrs } from "./crs.js";
import { HonuaCapabilityNotSupportedError, HonuaValidationError, assertNotAborted } from "./errors.js";
import { type HttpTransport, type SourceAccess, withSourceAccess } from "./http.js";
import { requireWhole } from "./memory-query.js";
import { findLibrary } from "./optional-peer.js";
import { discardReply, readBytes, readReplyBytes } from "./server-reply.js";
import type { HonuaQuery, HonuaSource, OpenOptions, SourceCapabilities, SourceMetadata } from "./types.js";

export interface CogHeaderInfo {
  readonly byteOrder: "LE" | "BE";
  readonly bigTiff: boolean;
  readonly width?: number;
  readonly height?: number;
  readonly bbox?: BBox;
}

type CogLoadOpts = OpenOptions & { readonly id: string };

interface GeoTiffClientRequest {
  readonly headers?: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
}

/** The part of the optional `geotiff` peer that reads a file through a caller's own requests. */
export interface GeoTiffDriver<Tiff> {
  fromCustomClient(client: unknown, options?: unknown, signal?: AbortSignal): Promise<Tiff>;
}

export function openGeoTiff<Tiff>(
  driver: GeoTiffDriver<Tiff>,
  url: string,
  { transport, headers }: SourceAccess,
): Promise<Tiff> {
  const client = {
    url,
    request: (range: GeoTiffClientRequest) =>
      transport.request(
        url,
        { headers: { ...headers, ...range.headers }, signal: range.signal },
        async (response, request) => {
          const partial = response.status === 206;
          if (!partial) await discardReply(response, request);
          const data = partial ? await readReplyBytes(response, request) : new ArrayBuffer(0);
          return {
            ok: true,
            status: response.status,
            getHeader: (name: string) => response.headers.get(name) ?? undefined,
            getData: async () => data,
          };
        },
      ),
  };
  return driver.fromCustomClient(client);
}

export function validateTiffHeader(buffer: ArrayBuffer): CogHeaderInfo {
  if (buffer.byteLength < 8) throw new HonuaValidationError("COG header truncated");
  const v = new DataView(buffer, 0, 8);
  const bo = v.getUint16(0);
  if (bo !== 0x4949 && bo !== 0x4d4d) throw new HonuaValidationError("Invalid TIFF/COG byte order");
  const le = bo === 0x4949;
  const magic = v.getUint16(2, le);
  if (magic !== 42 && magic !== 43) throw new HonuaValidationError(`Invalid TIFF/COG magic: ${magic}`);
  return { byteOrder: le ? "LE" : "BE", bigTiff: magic === 43 };
}

export interface GeoKeyImage {
  getGeoKeys?(): Readonly<Record<string, unknown>> | null;
}

/** The code of a system that a file describes itself, or leaves without a name. */
const USER_DEFINED = 32767;
const PROJECTED_MODEL = 1;
const GEOGRAPHIC_MODEL = 2;

const isCode = (code: unknown): code is number => Number.isInteger(code) && Number(code) > 0;

export function resolveCogEpsg(image: GeoKeyImage): number | undefined {
  const { GTModelTypeGeoKey: model, ProjectedCSTypeGeoKey, GeographicTypeGeoKey } = image.getGeoKeys?.() ?? {};
  if (isCode(ProjectedCSTypeGeoKey)) return ProjectedCSTypeGeoKey;
  if (model === PROJECTED_MODEL) return USER_DEFINED;
  if (isCode(GeographicTypeGeoKey)) return GeographicTypeGeoKey;
  return model === GEOGRAPHIC_MODEL ? 4326 : undefined;
}

export function crsOf(image: GeoKeyImage): string | undefined {
  const epsg = resolveCogEpsg(image);
  return epsg === undefined || epsg === USER_DEFINED ? undefined : crsName(epsg);
}

function cogCaps(bbox?: BBox): SourceCapabilities {
  return {
    query: false,
    filter: false,
    spatialFilter: false,
    pagination: false,
    count: false,
    extent: Boolean(bbox),
    edit: false,
    stream: false,
    vectorTiles: false,
    rasterTiles: true,
  };
}

async function loadCogMeta(url: string, transport: HttpTransport, opts: CogLoadOpts): Promise<SourceMetadata> {
  let h = await transport.request(
    url,
    { headers: { Range: "bytes=0-16383", ...opts.headers }, signal: opts.signal },
    async (...reply) => validateTiffHeader(await readBytes(...reply)),
  );
  let crs: string | undefined;
  const mod: any = opts.driver ?? (await findLibrary("geotiff"));
  if (mod?.fromCustomClient) {
    try {
      const img = await (await openGeoTiff<any>(mod, url, { transport, headers: opts.headers })).getImage();
      crs = crsOf(img);
      const b = img.getBoundingBox();
      h = {
        ...h,
        width: img.getWidth(),
        height: img.getHeight(),
        bbox: Array.isArray(b) && b.length === 4 ? [b[0], b[1], b[2], b[3]] : undefined,
      };
    } catch {
      // Keep range-validated header when remote GeoTIFF inspection is unavailable.
      assertNotAborted(opts.signal);
    }
  }
  return {
    id: opts.id,
    protocol: "cog",
    url,
    crs,
    bbox: h.bbox,
    fields: [],
    cog: h as unknown as Record<string, unknown>,
    capabilities: cogCaps(h.bbox),
  };
}

export function createCogSource(
  url: string,
  transport: HttpTransport,
  options: OpenOptions = {},
): HonuaSource<Record<string, unknown>> {
  const id =
    options.id ??
    (url
      .split("/")
      .pop()
      ?.replace(/\.(?:tif|tiff|cog)$/i, "") ||
      "cog");
  let cached: SourceMetadata | undefined;
  const fail = (c: string) => new HonuaCapabilityNotSupportedError(c, "cog", id);
  const no = (c: string) => () => Promise.reject(fail(c));
  const inspect = async (opts?: { readonly refresh?: boolean; readonly signal?: AbortSignal }) => {
    if (!opts?.refresh && cached) return cached;
    cached = await loadCogMeta(url, transport, { ...options, id, signal: opts?.signal ?? options.signal });
    return cached;
  };
  const source: HonuaSource<Record<string, unknown>> = {
    id,
    protocol: "cog",
    url,
    inspect,
    query: no("query"),
    count: no("count"),
    async extent(query: HonuaQuery = {}, opts?) {
      requireWhole(query, source);
      const { crs, bbox } = await inspect({ signal: opts?.signal });
      requireRowsCrs(query, { protocol: "cog", id }, crs);
      return bbox ?? null;
    },
    stream: () => {
      throw fail("stream");
    },
    applyEdits: no("edit"),
  };
  return withSourceAccess(source, { transport, headers: options.headers, driver: options.driver });
}
