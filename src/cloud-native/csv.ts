import { type WktGeoJsonGeometry, formatWktGeometry, parseWktGeometry } from "./wkt.js";

export type { ParsedWktResult, WktGeoJsonGeometry, WktPosition } from "./wkt.js";
export { formatWktGeometry, parseWktGeometry } from "./wkt.js";

export interface CsvGeoJsonFeature {
  readonly type: "Feature";
  readonly id?: string | number;
  readonly geometry: WktGeoJsonGeometry | null;
  readonly properties: Readonly<Record<string, unknown>>;
}

export interface CsvFeatureCollection {
  readonly type: "FeatureCollection";
  readonly features: readonly CsvGeoJsonFeature[];
  readonly warnings: readonly string[];
  readonly srid?: number;
}

export interface ReadCsvFeaturesOptions {
  /** Field delimiter character. Defaults to `","`. */
  readonly delimiter?: string;
  /** Explicit latitude column name (overrides auto-detection). */
  readonly latitudeColumn?: string;
  /** Explicit longitude column name (overrides auto-detection). */
  readonly longitudeColumn?: string;
  /** Explicit WKT/EWKT geometry column name (overrides auto-detection). */
  readonly wktColumn?: string;
  /** Keep detected geometry columns inside `feature.properties`. Defaults to `false`. */
  readonly keepGeometryColumns?: boolean;
  /** Coerce numeric and boolean strings to JS primitives. Defaults to `true`. */
  readonly inferTypes?: boolean;
  /** Maximum number of data rows to parse. */
  readonly maxRows?: number;
}

export interface WriteCsvFeaturesOptions {
  /** Field delimiter character. Defaults to `","`. */
  readonly delimiter?: string;
  /** Geometry serialization mode: `"auto"` (default), `"latlon"`, or `"wkt"`. */
  readonly geometryMode?: "auto" | "latlon" | "wkt";
  /** Column name for WKT output. Defaults to `"wkt"`. */
  readonly wktColumn?: string;
  /** Column name for latitude output. Defaults to `"lat"`. */
  readonly latitudeColumn?: string;
  /** Column name for longitude output. Defaults to `"lon"`. */
  readonly longitudeColumn?: string;
  /** Optional SRID prefix emitted as EWKT when serializing WKT geometries. */
  readonly srid?: number;
  /** Explicit property column order (defaults to union of keys across features). */
  readonly columns?: readonly string[];
}

const LAT_CANDIDATES = new Set(["lat", "latitude", "y", "lat_dd", "y_coord"]);
const LON_CANDIDATES = new Set(["lon", "lng", "long", "longitude", "x", "lon_dd", "x_coord"]);
const WKT_CANDIDATES = new Set(["wkt", "ewkt", "geom", "geometry", "the_geom", "shape_wkt"]);

interface DetectedGeometryColumns {
  readonly mode: "wkt" | "latlon" | "none";
  readonly wktIndex: number;
  readonly latIndex: number;
  readonly lonIndex: number;
}

/** Parse a geospatial CSV string (lat/lon or WKT/EWKT columns) into a GeoJSON `FeatureCollection`. */
export function readCsvFeatures(csvText: string, options: ReadCsvFeaturesOptions = {}): CsvFeatureCollection {
  const delimiter = resolveDelimiter(options.delimiter);
  const rows = parseCsvRows(stripBom(csvText), delimiter, options.maxRows);
  if (rows.length === 0) return { type: "FeatureCollection", features: [], warnings: [] };
  const headers = rows[0].map((cell) => cell.trim());
  const detected = detectGeometryColumns(headers, options);
  const warnings: string[] = [];
  const features: CsvGeoJsonFeature[] = [];
  let detectedSrid: number | undefined;
  const inferTypes = options.inferTypes ?? true;

  for (let rowIdx = 1; rowIdx < rows.length; rowIdx++) {
    const row = rows[rowIdx];
    if (row.length === 1 && row[0].trim() === "") continue;
    const { geometry, srid, warning } = extractRowGeometry(row, rowIdx + 1, detected);
    if (warning) warnings.push(warning);
    if (srid !== undefined && detectedSrid === undefined) detectedSrid = srid;
    const properties = buildRowProperties(headers, row, {
      detected,
      keepGeometryColumns: options.keepGeometryColumns ?? false,
      inferTypes,
    });
    features.push({ type: "Feature", geometry, properties });
  }
  return {
    type: "FeatureCollection",
    features,
    warnings,
    ...(detectedSrid !== undefined ? { srid: detectedSrid } : {}),
  };
}

/** Serialize GeoJSON features (or a `FeatureCollection`) into an RFC 4180 CSV string. */
export function writeCsvFeatures(
  input: { readonly features: readonly CsvGeoJsonFeature[] } | readonly CsvGeoJsonFeature[],
  options: WriteCsvFeaturesOptions = {},
): string {
  const features = Array.isArray(input)
    ? input
    : (input as { readonly features: readonly CsvGeoJsonFeature[] }).features;
  const delimiter = resolveDelimiter(options.delimiter);
  const propColumns = options.columns ? [...options.columns] : collectPropertyColumns(features);
  const mode = resolveWriteMode(features, options.geometryMode ?? "auto");
  const wktCol = options.wktColumn ?? "wkt";
  const latCol = options.latitudeColumn ?? "lat";
  const lonCol = options.longitudeColumn ?? "lon";
  const headerCells = mode === "latlon" ? [...propColumns, latCol, lonCol] : [...propColumns, wktCol];
  const lines: string[] = [formatCsvRow(headerCells, delimiter)];

  for (const feature of features) {
    const propCells = propColumns.map((col) => formatPropertyCell(feature.properties?.[col]));
    const geomCells = formatGeometryCells(feature.geometry, mode, options.srid);
    lines.push(formatCsvRow([...propCells, ...geomCells], delimiter));
  }
  return lines.join("\n");
}

function detectGeometryColumns(headers: readonly string[], options: ReadCsvFeaturesOptions): DetectedGeometryColumns {
  const lower = headers.map((h) => h.toLowerCase());
  const wktIndex = findColumnIndex(lower, options.wktColumn, WKT_CANDIDATES);
  if (wktIndex >= 0 && !options.latitudeColumn && !options.longitudeColumn) {
    return { mode: "wkt", wktIndex, latIndex: -1, lonIndex: -1 };
  }
  const latIndex = findColumnIndex(lower, options.latitudeColumn, LAT_CANDIDATES);
  const lonIndex = findColumnIndex(lower, options.longitudeColumn, LON_CANDIDATES);
  if (latIndex >= 0 && lonIndex >= 0) {
    return { mode: "latlon", wktIndex: -1, latIndex, lonIndex };
  }
  if (wktIndex >= 0) return { mode: "wkt", wktIndex, latIndex: -1, lonIndex: -1 };
  return { mode: "none", wktIndex: -1, latIndex: -1, lonIndex: -1 };
}

function findColumnIndex(
  lowerHeaders: readonly string[],
  explicitName: string | undefined,
  candidates: ReadonlySet<string>,
): number {
  if (explicitName) {
    const target = explicitName.trim().toLowerCase();
    const index = lowerHeaders.indexOf(target);
    if (index < 0) throw new RangeError(`CSV column "${explicitName}" was not found in header.`);
    return index;
  }
  return lowerHeaders.findIndex((header) => candidates.has(header));
}

function extractRowGeometry(
  row: readonly string[],
  lineNumber: number,
  detected: DetectedGeometryColumns,
): { readonly geometry: WktGeoJsonGeometry | null; readonly srid?: number; readonly warning?: string } {
  if (detected.mode === "wkt") {
    return parseWktCell(row[detected.wktIndex] ?? "", lineNumber);
  }
  if (detected.mode === "latlon") {
    return parseLatLonCells(row[detected.latIndex] ?? "", row[detected.lonIndex] ?? "", lineNumber);
  }
  return { geometry: null };
}

function parseWktCell(
  raw: string,
  lineNumber: number,
): { readonly geometry: WktGeoJsonGeometry | null; readonly srid?: number; readonly warning?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { geometry: null };
  try {
    return parseWktGeometry(trimmed);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { geometry: null, warning: `Row ${lineNumber}: invalid WKT (${reason}).` };
  }
}

function parseLatLonCells(
  rawLat: string,
  rawLon: string,
  lineNumber: number,
): { readonly geometry: WktGeoJsonGeometry | null; readonly warning?: string } {
  const latStr = rawLat.trim();
  const lonStr = rawLon.trim();
  if (!latStr && !lonStr) return { geometry: null };
  if (!latStr || !lonStr) {
    return { geometry: null, warning: `Row ${lineNumber}: incomplete lat/lon coordinates.` };
  }
  const lat = Number(latStr);
  const lon = Number(lonStr);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return { geometry: null, warning: `Row ${lineNumber}: non-numeric lat/lon coordinates.` };
  }
  return { geometry: { type: "Point", coordinates: [lon, lat] } };
}

function buildRowProperties(
  headers: readonly string[],
  row: readonly string[],
  context: {
    readonly detected: DetectedGeometryColumns;
    readonly keepGeometryColumns: boolean;
    readonly inferTypes: boolean;
  },
): Record<string, unknown> {
  const props: Record<string, unknown> = {};
  for (let i = 0; i < headers.length; i++) {
    const name = headers[i];
    if (!name) continue;
    if (!context.keepGeometryColumns && isGeometryColumn(i, context.detected)) continue;
    const raw = row[i] ?? "";
    props[name] = context.inferTypes ? inferCellValue(raw) : raw;
  }
  return props;
}

function isGeometryColumn(index: number, detected: DetectedGeometryColumns): boolean {
  return index === detected.wktIndex || index === detected.latIndex || index === detected.lonIndex;
}

function inferCellValue(raw: string): string | number | boolean | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (/^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/.test(trimmed)) {
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed)) return parsed;
  }
  return raw;
}

class CsvRowParser {
  private readonly rows: string[][] = [];
  private row: string[] = [];
  private field = "";
  private inQuotes = false;
  private index = 0;

  public constructor(
    private readonly text: string,
    private readonly delimiter: string,
    private readonly maxTotalRows: number,
  ) {}

  public parse(): string[][] {
    for (; this.index < this.text.length; this.index++) {
      if (this.inQuotes) {
        this.stepQuoted();
        continue;
      }
      if (this.stepUnquoted() && this.rows.length >= this.maxTotalRows) return this.rows;
    }
    if (this.field !== "" || this.row.length > 0) {
      this.row.push(this.field);
      this.rows.push(this.row);
    }
    return this.rows;
  }

  private stepQuoted(): void {
    const ch = this.text[this.index];
    if (ch === '"' && this.text[this.index + 1] === '"') {
      this.field += '"';
      this.index++;
    } else if (ch === '"') {
      this.inQuotes = false;
    } else {
      this.field += ch;
    }
  }

  private stepUnquoted(): boolean {
    const ch = this.text[this.index];
    if (ch === '"' && this.field === "") {
      this.inQuotes = true;
      return false;
    }
    if (ch === this.delimiter) {
      this.row.push(this.field);
      this.field = "";
      return false;
    }
    if (ch !== "\r" && ch !== "\n") {
      this.field += ch;
      return false;
    }
    if (ch === "\r" && this.text[this.index + 1] === "\n") this.index++;
    this.row.push(this.field);
    this.rows.push(this.row);
    this.row = [];
    this.field = "";
    return true;
  }
}

function parseCsvRows(text: string, delimiter: string, maxRows?: number): string[][] {
  const maxTotalRows = maxRows !== undefined ? maxRows + 1 : Number.POSITIVE_INFINITY;
  return new CsvRowParser(text, delimiter, maxTotalRows).parse();
}

function resolveWriteMode(
  features: readonly CsvGeoJsonFeature[],
  requested: "auto" | "latlon" | "wkt",
): "latlon" | "wkt" {
  if (requested !== "auto") return requested;
  const allPoints = features.every((feature) => feature.geometry === null || feature.geometry.type === "Point");
  return allPoints ? "latlon" : "wkt";
}

function collectPropertyColumns(features: readonly CsvGeoJsonFeature[]): string[] {
  const seen = new Set<string>();
  for (const feature of features) {
    for (const key of Object.keys(feature.properties ?? {})) seen.add(key);
  }
  return [...seen];
}

function formatGeometryCells(
  geometry: WktGeoJsonGeometry | null,
  mode: "latlon" | "wkt",
  srid: number | undefined,
): string[] {
  if (mode === "latlon") {
    if (!geometry || geometry.type !== "Point") return ["", ""];
    return [String(geometry.coordinates[1]), String(geometry.coordinates[0])];
  }
  return [formatWktGeometry(geometry, { srid })];
}

function formatPropertyCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function formatCsvRow(cells: readonly string[], delimiter: string): string {
  return cells.map((cell) => escapeCsvCell(cell, delimiter)).join(delimiter);
}

function escapeCsvCell(cell: string, delimiter: string): string {
  if (!cell.includes(delimiter) && !cell.includes('"') && !cell.includes("\n") && !cell.includes("\r")) {
    return cell;
  }
  return `"${cell.replaceAll('"', '""')}"`;
}

function stripBom(text: string): string {
  return text.startsWith("\uFEFF") ? text.slice(1) : text;
}

function resolveDelimiter(delimiter: string | undefined): string {
  const resolved = delimiter ?? ",";
  if (resolved.length !== 1 || resolved === '"' || resolved === "\n" || resolved === "\r") {
    throw new RangeError("delimiter must be a single character other than quote or newline.");
  }
  return resolved;
}
