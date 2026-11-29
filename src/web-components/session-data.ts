/**
 * Read a user's own file or URL into a session-only layer. Files are read in
 * the browser and URLs are only downloaded (GET), never uploaded anywhere.
 * Every failure is a {@link HonuaSessionDataError} with a code a control can
 * show; nothing here throws anything else for bad input.
 */

import { parseCsvFeatures } from "./session-data-csv.js";
import { parseGeoJsonFeatures, validatedCollection } from "./session-data-geojson.js";
import {
  BYTES_PER_KIB,
  BYTES_PER_MIB,
  DEFAULT_SESSION_DATA_LIMITS,
  type HonuaSessionData,
  HonuaSessionDataError,
  type HonuaSessionDataFormat,
  type HonuaSessionDataLimits,
  type HonuaSessionFeatureCollection,
  type HonuaSessionFile,
  type ReadSessionDataOptions,
  invalidContent,
} from "./session-data-types.js";

const EXTENSION_FORMATS: Readonly<Record<string, HonuaSessionDataFormat>> = {
  geojson: "geojson",
  json: "geojson",
  csv: "csv",
  parquet: "geoparquet",
  geoparquet: "geoparquet",
  pmtiles: "pmtiles",
};

/** The format a file name or URL path names by its extension. */
export function sessionDataFormat(nameOrUrl: string): HonuaSessionDataFormat | undefined {
  const path = nameOrUrl.split(/[?#]/)[0] ?? "";
  const extension = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  return path.includes(".") ? EXTENSION_FORMATS[extension] : undefined;
}

function resolvedLimits(limits: HonuaSessionDataLimits | undefined): Required<HonuaSessionDataLimits> {
  return { ...DEFAULT_SESSION_DATA_LIMITS, ...limits };
}

function requireFormat(nameOrUrl: string): HonuaSessionDataFormat {
  const format = sessionDataFormat(nameOrUrl);
  if (!format) {
    throw new HonuaSessionDataError(
      "unsupported-format",
      `"${nameOrUrl}" is not GeoJSON (.geojson, .json), CSV (.csv), GeoParquet (.parquet) or PMTiles (.pmtiles).`,
    );
  }
  return format;
}

function tooLarge(name: string, maxBytes: number): HonuaSessionDataError {
  return new HonuaSessionDataError("too-large", `"${name}" is larger than the ${formatBytes(maxBytes)} limit.`);
}

function formatBytes(bytes: number): string {
  return bytes >= BYTES_PER_MIB ? `${Math.round(bytes / BYTES_PER_MIB)} MB` : `${Math.round(bytes / BYTES_PER_KIB)} KB`;
}

/** Read a local file. The file never leaves the browser. */
export async function readSessionDataFile(
  file: HonuaSessionFile,
  options: ReadSessionDataOptions = {},
): Promise<HonuaSessionData> {
  const limits = resolvedLimits(options.limits);
  const format = requireFormat(file.name);
  if (format === "pmtiles") return localArchive(file);
  if (file.size > limits.maxBytes) throw tooLarge(file.name, limits.maxBytes);
  if (format === "geoparquet") {
    const bytes = new Uint8Array(await file.arrayBuffer());
    return geoparquetLayer({ name: file.name, bytes }, limits, options);
  }
  return featureLayer({ name: file.name, format, text: await file.text() }, limits);
}

/** Download a URL (GeoJSON, CSV or GeoParquet) or reference a PMTiles archive by URL. */
export async function readSessionDataUrl(url: string, options: ReadSessionDataOptions = {}): Promise<HonuaSessionData> {
  const limits = resolvedLimits(options.limits);
  const parsed = parseHttpUrl(url);
  const name = decodeURIComponent(parsed.pathname.split("/").pop() || parsed.hostname);
  const format = requireFormat(parsed.pathname);
  if (format === "pmtiles") return { kind: "tiles", format, name, url: `pmtiles://${parsed.href}` };
  if (format === "geoparquet") return geoparquetLayer({ name, url: parsed.href }, limits, options);
  const text = await downloadText(parsed.href, limits.maxBytes, options);
  return featureLayer({ name, format, text }, limits);
}

function parseHttpUrl(url: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    throw new HonuaSessionDataError("invalid-url", "Enter a full http or https URL.");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new HonuaSessionDataError("invalid-url", "Only http and https URLs can be added.");
  }
  return parsed;
}

function localArchive(file: HonuaSessionFile): HonuaSessionData {
  const objectUrls = globalThis.URL as typeof URL & { createObjectURL?(blob: unknown): string };
  if (typeof objectUrls.createObjectURL !== "function") {
    throw new HonuaSessionDataError("unsupported-format", "This browser cannot open a local PMTiles archive.");
  }
  const objectUrl = objectUrls.createObjectURL(file);
  return {
    kind: "tiles",
    format: "pmtiles",
    name: file.name,
    url: `pmtiles://${objectUrl}`,
    release: () => URL.revokeObjectURL(objectUrl),
  };
}

async function downloadText(url: string, maxBytes: number, options: ReadSessionDataOptions): Promise<string> {
  const fetcher = options.fetch ?? globalThis.fetch;
  let response: Response;
  try {
    response = await fetcher(url, {
      method: "GET",
      credentials: "omit",
      ...(options.signal ? { signal: options.signal } : {}),
    });
  } catch (cause) {
    throw new HonuaSessionDataError("unreachable", `"${url}" could not be downloaded.`, { cause });
  }
  if (!response.ok) {
    throw new HonuaSessionDataError("unreachable", `"${url}" answered HTTP ${response.status}.`);
  }
  if (Number(response.headers.get("content-length") ?? 0) > maxBytes) throw tooLarge(url, maxBytes);
  const bytes = await readBounded(response, url, maxBytes);
  return new TextDecoder().decode(bytes);
}

async function readBounded(response: Response, url: string, maxBytes: number): Promise<Uint8Array> {
  const reader = response.body?.getReader();
  if (!reader) {
    const buffer = new Uint8Array(await response.arrayBuffer());
    if (buffer.byteLength > maxBytes) throw tooLarge(url, maxBytes);
    return buffer;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    total += chunk.value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw tooLarge(url, maxBytes);
    }
    chunks.push(chunk.value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

async function geoparquetLayer(
  input: { readonly name: string; readonly bytes?: Uint8Array; readonly url?: string },
  limits: Required<HonuaSessionDataLimits>,
  options: ReadSessionDataOptions,
): Promise<HonuaSessionData> {
  const { name } = input;
  if (!options.geoparquet) {
    throw new HonuaSessionDataError(
      "reader-missing",
      "GeoParquet needs a reader: assign createGeoparquetSessionReader() from @honua/sdk-js/geoparquet.",
    );
  }
  let data: HonuaSessionFeatureCollection;
  try {
    data = await options.geoparquet.read({
      ...input,
      limit: limits.maxFeatures + 1,
      ...(options.signal ? { signal: options.signal } : {}),
    });
  } catch (cause) {
    throw invalidContent(`"${name}" could not be read as GeoParquet.`, { cause });
  }
  return { kind: "features", format: "geoparquet", name, data: validatedCollection(name, data, limits.maxFeatures) };
}

function featureLayer(
  { name, format, text }: { readonly name: string; readonly format: "geojson" | "csv"; readonly text: string },
  limits: Required<HonuaSessionDataLimits>,
): HonuaSessionData {
  if (format === "geojson") {
    return { kind: "features", format, name, data: parseGeoJsonFeatures(name, text, limits.maxFeatures) };
  }
  const { data, skippedRows } = parseCsvFeatures(name, text, limits.maxFeatures);
  return { kind: "features", format, name, data, ...(skippedRows > 0 ? { skippedRows } : {}) };
}

/** Parse GeoJSON text (a FeatureCollection, a Feature or a bare geometry) into WGS84 features. */
