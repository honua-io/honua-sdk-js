import type { BBox } from "geojson";
import { HonuaCapabilityNotSupportedError, HonuaValidationError } from "./errors.js";
import type { HttpTransport } from "./http.js";
import type { HonuaSource, OpenOptions, SourceMetadata } from "./types.js";

export interface CogHeaderInfo {
  readonly byteOrder: "LE" | "BE";
  readonly bigTiff: boolean;
  readonly width?: number;
  readonly height?: number;
  readonly bbox?: BBox;
}

export function validateTiffHeader(buffer: ArrayBuffer): CogHeaderInfo {
  if (buffer.byteLength < 8) {
    throw new HonuaValidationError("COG header truncated (expected at least 8 bytes)");
  }
  const bytes = new Uint8Array(buffer, 0, 8);
  const le = bytes[0] === 0x49 && bytes[1] === 0x49;
  const be = bytes[0] === 0x4d && bytes[1] === 0x4d;
  if (!le && !be) {
    throw new HonuaValidationError("Invalid TIFF/COG byte order marker");
  }
  const view = new DataView(buffer, 0, 8);
  const magic = view.getUint16(2, le);
  if (magic !== 42 && magic !== 43) {
    throw new HonuaValidationError(`Invalid TIFF/COG magic number: ${magic}`);
  }
  return { byteOrder: le ? "LE" : "BE", bigTiff: magic === 43 };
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

  return {
    id,
    protocol: "cog",
    url,

    async inspect(opts) {
      if (!opts?.refresh && cached) return cached;
      const response = await transport.request(url, {
        headers: { Range: "bytes=0-16383", ...options.headers },
        signal: opts?.signal ?? options.signal,
      });
      const buf = await response.arrayBuffer();
      let header = validateTiffHeader(buf);

      const geotiffPkg = "geotiff";
      const geotiff: any = options.driver ?? (await import(/* @vite-ignore */ geotiffPkg).catch(() => null));
      if (geotiff?.fromUrl) {
        try {
          const tiff = await geotiff.fromUrl(url);
          const image = await tiff.getImage();
          const rawBbox = image.getBoundingBox();
          header = {
            ...header,
            width: image.getWidth(),
            height: image.getHeight(),
            bbox:
              Array.isArray(rawBbox) && rawBbox.length === 4
                ? [rawBbox[0], rawBbox[1], rawBbox[2], rawBbox[3]]
                : undefined,
          };
        } catch {
          // Keep range-validated header info when full GeoTIFF remote overview fetch is unavailable.
        }
      }

      cached = {
        id,
        protocol: "cog",
        url,
        crs: "OGC:CRS84",
        bbox: header.bbox,
        fields: [],
        cog: header as unknown as Record<string, unknown>,
        capabilities: {
          query: false,
          filter: false,
          spatialFilter: false,
          pagination: false,
          count: false,
          extent: Boolean(header.bbox),
          edit: false,
          stream: false,
          vectorTiles: false,
          rasterTiles: true,
        },
      };
      return cached;
    },

    async query() {
      throw new HonuaCapabilityNotSupportedError("query", "cog", id);
    },

    async count() {
      throw new HonuaCapabilityNotSupportedError("count", "cog", id);
    },

    async extent(_query, opts) {
      const meta = await this.inspect({ signal: opts?.signal });
      return meta.bbox ?? null;
    },

    stream() {
      throw new HonuaCapabilityNotSupportedError("stream", "cog", id);
    },

    async applyEdits() {
      throw new HonuaCapabilityNotSupportedError("edit", "cog", id);
    },
  };
}
