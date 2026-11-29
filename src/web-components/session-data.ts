/**
 * Read a user's own file or URL into a session-only layer. Files are read in
 * the browser and URLs are only downloaded (GET), never uploaded anywhere.
 * Every failure is a {@link HonuaSessionDataError} with a code a control can
 * show; nothing here throws anything else for bad input.
 */

/** Formats a session layer can be read from. */
export type HonuaSessionDataFormat = "geojson" | "csv" | "geoparquet" | "pmtiles";

export interface HonuaSessionDataLimits {
  /** Largest file or download read, in bytes. @default 52428800 (50 MiB) */
  readonly maxBytes?: number;
  /** Most features a layer may hold. @default 50000 */
  readonly maxFeatures?: number;
}

export const DEFAULT_SESSION_DATA_LIMITS: Required<HonuaSessionDataLimits> = Object.freeze({
  maxBytes: 50 * 1024 * 1024,
  maxFeatures: 50_000,
});

export type HonuaSessionDataErrorCode =
  | "unsupported-format"
  | "too-large"
  | "too-many-features"
  | "invalid-content"
  | "invalid-url"
  | "unreachable"
  | "reader-missing"
  | "map-unavailable";

export class HonuaSessionDataError extends Error {
  public constructor(
    public readonly code: HonuaSessionDataErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "HonuaSessionDataError";
  }
}

export interface HonuaSessionFeature {
  readonly type: "Feature";
  readonly geometry: { readonly type: string; readonly coordinates?: unknown; readonly geometries?: unknown } | null;
  readonly properties: Readonly<Record<string, unknown>>;
}

export interface HonuaSessionFeatureCollection {
  readonly type: "FeatureCollection";
  readonly features: readonly HonuaSessionFeature[];
}

/** A layer read from the user's data: features drawn from GeoJSON, or a PMTiles archive drawn as tiles. */
export type HonuaSessionData =
  | {
      readonly kind: "features";
      readonly format: "geojson" | "csv" | "geoparquet";
      readonly name: string;
      readonly data: HonuaSessionFeatureCollection;
      /** CSV rows left out because their coordinates were missing or out of range. */
      readonly skippedRows?: number;
    }
  | {
      readonly kind: "tiles";
      readonly format: "pmtiles";
      readonly name: string;
      /** MapLibre source URL, `pmtiles://…`. */
      readonly url: string;
      /** Releases the object URL of a local archive. */
      readonly release?: () => void;
    };

/** Reads GeoParquet into features; `createGeoparquetSessionReader()` in `@honua/sdk-js/geoparquet` provides one. */
export interface HonuaGeoparquetSessionReader {
  read(input: {
    readonly name: string;
    readonly bytes?: Uint8Array;
    readonly url?: string;
    /** Return at most this many features. */
    readonly limit: number;
    readonly signal?: AbortSignal;
  }): Promise<HonuaSessionFeatureCollection>;
}

export interface ReadSessionDataOptions {
  readonly limits?: HonuaSessionDataLimits;
  readonly geoparquet?: HonuaGeoparquetSessionReader;
  readonly fetch?: typeof fetch;
  readonly signal?: AbortSignal;
}

/** A dropped or chosen file. A browser `File` satisfies it. */
export interface HonuaSessionFile {
  readonly name: string;
  readonly size: number;
  readonly type?: string;
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

const EXTENSION_FORMATS: Readonly<Record<string, HonuaSessionDataFormat>> = {
  geojson: "geojson",
  json: "geojson",
  csv: "csv",
  parquet: "geoparquet",
  geoparquet: "geoparquet",
  pmtiles: "pmtiles",
};

/** How deeply each geometry type nests its positions (a Point is a single position). */
const COORDINATE_DEPTHS: Readonly<Record<string, number>> = {
  Point: 0,
  MultiPoint: 1,
  LineString: 1,
  MultiLineString: 2,
  Polygon: 2,
  MultiPolygon: 3,
};

const GEOMETRY_TYPES = new Set([...Object.keys(COORDINATE_DEPTHS), "GeometryCollection"]);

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
  return bytes >= 1024 * 1024 ? `${Math.round(bytes / (1024 * 1024))} MB` : `${Math.round(bytes / 1024)} KB`;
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
    return geoparquetLayer(file.name, { bytes }, limits, options);
  }
  return featureLayer(file.name, format, await file.text(), limits);
}

/** Download a URL (GeoJSON, CSV or GeoParquet) or reference a PMTiles archive by URL. */
export async function readSessionDataUrl(url: string, options: ReadSessionDataOptions = {}): Promise<HonuaSessionData> {
  const limits = resolvedLimits(options.limits);
  const parsed = parseHttpUrl(url);
  const name = decodeURIComponent(parsed.pathname.split("/").pop() || parsed.hostname);
  const format = requireFormat(parsed.pathname);
  if (format === "pmtiles") return { kind: "tiles", format, name, url: `pmtiles://${parsed.href}` };
  if (format === "geoparquet") return geoparquetLayer(name, { url: parsed.href }, limits, options);
  const text = await downloadText(parsed.href, limits.maxBytes, options);
  return featureLayer(name, format, text, limits);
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
  name: string,
  input: { readonly bytes?: Uint8Array; readonly url?: string },
  limits: Required<HonuaSessionDataLimits>,
  options: ReadSessionDataOptions,
): Promise<HonuaSessionData> {
  if (!options.geoparquet) {
    throw new HonuaSessionDataError(
      "reader-missing",
      "GeoParquet needs a reader: assign createGeoparquetSessionReader() from @honua/sdk-js/geoparquet.",
    );
  }
  let data: HonuaSessionFeatureCollection;
  try {
    data = await options.geoparquet.read({
      name,
      ...input,
      limit: limits.maxFeatures + 1,
      ...(options.signal ? { signal: options.signal } : {}),
    });
  } catch (cause) {
    throw new HonuaSessionDataError("invalid-content", `"${name}" could not be read as GeoParquet.`, { cause });
  }
  return { kind: "features", format: "geoparquet", name, data: validatedCollection(name, data, limits.maxFeatures) };
}

function featureLayer(
  name: string,
  format: "geojson" | "csv",
  text: string,
  limits: Required<HonuaSessionDataLimits>,
): HonuaSessionData {
  if (format === "geojson") {
    return { kind: "features", format, name, data: parseGeoJsonFeatures(name, text, limits.maxFeatures) };
  }
  const { data, skippedRows } = parseCsvFeatures(name, text, limits.maxFeatures);
  return { kind: "features", format, name, data, ...(skippedRows > 0 ? { skippedRows } : {}) };
}

/** Parse GeoJSON text (a FeatureCollection, a Feature or a bare geometry) into WGS84 features. */
export function parseGeoJsonFeatures(name: string, text: string, maxFeatures: number): HonuaSessionFeatureCollection {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (cause) {
    throw new HonuaSessionDataError("invalid-content", `"${name}" is not valid JSON.`, { cause });
  }
  const value = parsed as { type?: unknown; features?: unknown };
  const features =
    value?.type === "FeatureCollection" && Array.isArray(value.features)
      ? value.features
      : value?.type === "Feature"
        ? [value]
        : GEOMETRY_TYPES.has(String(value?.type))
          ? [{ type: "Feature", geometry: value, properties: {} }]
          : undefined;
  if (!features) throw new HonuaSessionDataError("invalid-content", `"${name}" is not GeoJSON.`);
  return validatedCollection(name, { features }, maxFeatures);
}

function validatedCollection(
  name: string,
  collection: { readonly features: readonly unknown[] },
  maxFeatures: number,
): HonuaSessionFeatureCollection {
  if (collection.features.length > maxFeatures) {
    throw new HonuaSessionDataError(
      "too-many-features",
      `"${name}" has more than ${maxFeatures.toLocaleString("en-US")} features.`,
    );
  }
  const features = collection.features.map((feature, index) => validatedFeature(name, feature, index));
  if (features.length === 0) throw new HonuaSessionDataError("invalid-content", `"${name}" contains no features.`);
  return { type: "FeatureCollection", features };
}

function validatedFeature(name: string, value: unknown, index: number): HonuaSessionFeature {
  const feature = value as { type?: unknown; geometry?: unknown; properties?: unknown } | null;
  const geometry = feature?.geometry as HonuaSessionFeature["geometry"] | undefined;
  if (feature?.type !== "Feature" || (geometry !== null && !isWgs84Geometry(geometry))) {
    throw new HonuaSessionDataError(
      "invalid-content",
      `Feature ${index + 1} of "${name}" is not a GeoJSON feature with WGS84 longitude/latitude coordinates.`,
    );
  }
  const properties =
    feature.properties && typeof feature.properties === "object" ? (feature.properties as Record<string, unknown>) : {};
  return { type: "Feature", geometry: geometry ?? null, properties };
}

function isWgs84Geometry(geometry: HonuaSessionFeature["geometry"] | undefined): boolean {
  if (!geometry || !GEOMETRY_TYPES.has(geometry.type)) return false;
  if (geometry.type === "GeometryCollection") {
    return (
      Array.isArray(geometry.geometries) &&
      geometry.geometries.every((member) => isWgs84Geometry(member as HonuaSessionFeature["geometry"]))
    );
  }
  return positionsAreWgs84(geometry.coordinates, COORDINATE_DEPTHS[geometry.type] ?? 0);
}

/** True when `value` nests non-empty arrays `depth` deep down to WGS84 positions. */
function positionsAreWgs84(value: unknown, depth: number): boolean {
  if (!Array.isArray(value) || value.length === 0) return false;
  if (depth > 0) return value.every((child) => positionsAreWgs84(child, depth - 1));
  const [longitude, latitude] = value;
  return (
    typeof longitude === "number" &&
    typeof latitude === "number" &&
    Number.isFinite(longitude) &&
    Number.isFinite(latitude) &&
    Math.abs(longitude) <= 180 &&
    Math.abs(latitude) <= 90
  );
}

const LATITUDE_COLUMNS = ["latitude", "lat", "y"];
const LONGITUDE_COLUMNS = ["longitude", "lon", "lng", "long", "x"];

/** Parse CSV with a header row and latitude/longitude columns into point features. */
export function parseCsvFeatures(
  name: string,
  text: string,
  maxFeatures: number,
): { readonly data: HonuaSessionFeatureCollection; readonly skippedRows: number } {
  const [header, ...rows] = parseCsvRows(text).filter((row) => row.some((cell) => cell.trim() !== ""));
  const columns = (header ?? []).map((cell) => cell.trim());
  const latitudeIndex = columnIndex(columns, LATITUDE_COLUMNS);
  const longitudeIndex = columnIndex(columns, LONGITUDE_COLUMNS);
  if (latitudeIndex < 0 || longitudeIndex < 0) {
    throw new HonuaSessionDataError(
      "invalid-content",
      `"${name}" needs latitude and longitude columns (for example "lat" and "lon").`,
    );
  }
  if (rows.length > maxFeatures) {
    throw new HonuaSessionDataError(
      "too-many-features",
      `"${name}" has more than ${maxFeatures.toLocaleString("en-US")} rows.`,
    );
  }
  const features: HonuaSessionFeature[] = [];
  for (const row of rows) {
    const longitude = csvCoordinate(row[longitudeIndex]);
    const latitude = csvCoordinate(row[latitudeIndex]);
    if (!positionsAreWgs84([longitude, latitude], 0)) continue;
    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: [longitude, latitude] },
      properties: Object.fromEntries(columns.map((column, index) => [column, csvValue(row[index])])),
    });
  }
  if (features.length === 0) {
    throw new HonuaSessionDataError("invalid-content", `"${name}" has no rows with valid coordinates.`);
  }
  return { data: { type: "FeatureCollection", features }, skippedRows: rows.length - features.length };
}

function columnIndex(columns: readonly string[], candidates: readonly string[]): number {
  const lower = columns.map((column) => column.toLowerCase());
  for (const candidate of candidates) {
    const index = lower.indexOf(candidate);
    if (index >= 0) return index;
  }
  return -1;
}

function csvCoordinate(cell: string | undefined): number {
  return cell === undefined || cell.trim() === "" ? Number.NaN : Number(cell);
}

function csvValue(cell: string | undefined): string | number | null {
  if (cell === undefined || cell === "") return null;
  const number = Number(cell);
  return cell.trim() !== "" && Number.isFinite(number) ? number : cell;
}

/** RFC 4180 rows: quoted fields may hold commas, doubled quotes and line breaks. */
function parseCsvRows(source: string): string[][] {
  const text = source.startsWith("\uFEFF") ? source.slice(1) : source;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (character === '"') quoted = false;
      else cell += character;
    } else if (character === '"') quoted = true;
    else if (character === ",") {
      row.push(cell);
      cell = "";
    } else if (character === "\n" || character === "\r") {
      if (character === "\r" && text[index + 1] === "\n") index += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += character;
  }
  if (cell !== "" || row.length > 0) rows.push([...row, cell]);
  return rows;
}
