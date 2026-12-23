import type { BBox } from "geojson";
import { HonuaValidationError } from "./errors.js";
import type { GeoParquetColumnMetadata, GeoParquetMetadata } from "./types.js";

const GP10_KEYS = new Set("encoding geometry_types crs edges orientation bbox epoch".split(" "));
const GP11_KEYS = new Set([...GP10_KEYS, "covering"]);
const GP11_ENC = new Set("WKB point linestring polygon multipoint multilinestring multipolygon".split(" "));
const VERSION_RE = /^(1|2)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$/;
const PARAMETERIZED_GEOM_RE = /^(GEOMETRY|GEOGRAPHY)(?:\s*\(([\s\S]*)\))?$/i;

export interface ParquetColumnSchema {
  readonly name: string;
  readonly type: string;
}

export interface ParameterizedGeometryType {
  readonly base: "GEOMETRY" | "GEOGRAPHY";
  readonly crs?: string;
  readonly edges?: "planar" | "spherical";
  readonly rawParams?: string;
}

/**
 * Parses DuckDB / Parquet-native geometry type declarations, including
 * GeoParquet 2.0 parameterized types such as `GEOMETRY('OGC:CRS84')` and
 * `GEOGRAPHY('OGC:CRS84', 'spherical')`.
 */
export function parseParameterizedGeometryType(columnType: string): ParameterizedGeometryType | null {
  const match = PARAMETERIZED_GEOM_RE.exec(columnType.trim());
  if (!match) return null;
  const base = match[1].toUpperCase() as "GEOMETRY" | "GEOGRAPHY";
  const rawParams = match[2]?.trim();
  if (!rawParams) return { base };
  const parts = rawParams
    .split(",")
    .map((p) => p.trim().replace(/^['"]|['"]$/g, ""))
    .filter((p) => p.length > 0);
  const p1 = parts[1]?.toLowerCase();
  const edges = p1 === "spherical" || p1 === "planar" ? p1 : base === "GEOGRAPHY" ? "spherical" : undefined;
  return { base, crs: parts[0], edges, rawParams };
}

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function extractCrsString(crs: unknown): string | null {
  if (crs === undefined) return "OGC:CRS84";
  if (crs === null) return null;
  if (typeof crs === "string") return crs.trim() || null;
  if (isPlainRecord(crs)) {
    const id = crs.id;
    if (
      isPlainRecord(id) &&
      typeof id.authority === "string" &&
      (typeof id.code === "string" || typeof id.code === "number")
    ) {
      return `${id.authority}:${id.code}`;
    }
    if (typeof crs.name === "string" && crs.name.trim()) return crs.name.trim();
    return "PROJJSON";
  }
  return null;
}

export function asStringPath(v: unknown): readonly string[] | undefined {
  return Array.isArray(v) && v.length > 0 && v.every((s) => typeof s === "string" && s.length > 0) ? v : undefined;
}

export function getCoveringBBox(covering: unknown): Record<string, unknown> | undefined {
  return isPlainRecord(covering) && isPlainRecord(covering.bbox) ? covering.bbox : undefined;
}

function extractCoveringColumn(covering: unknown): string | undefined {
  return asStringPath(getCoveringBBox(covering)?.xmin)?.[0];
}

export function toBBox(raw: unknown): BBox | undefined {
  if (!Array.isArray(raw) || (raw.length !== 4 && raw.length !== 6)) return undefined;
  if (!raw.every((n) => typeof n === "number" && Number.isFinite(n))) return undefined;
  return raw.length === 4 ? [raw[0], raw[1], raw[2], raw[3]] : [raw[0], raw[1], raw[2], raw[3], raw[4], raw[5]];
}

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((s) => typeof s === "string");
}

function parseGeoFail(msg: string, cause?: unknown): never {
  throw new HonuaValidationError(msg, cause ? { cause } : undefined);
}

export function parseGeoMetadataDoc(raw: string | object): Record<string, unknown> {
  let doc: unknown = raw;
  if (typeof raw === "string") {
    try {
      doc = JSON.parse(raw);
    } catch (err) {
      parseGeoFail("Invalid GeoParquet metadata JSON", err);
    }
  }
  if (!isPlainRecord(doc)) parseGeoFail("GeoParquet metadata must be a JSON object");
  return doc;
}

function validateGeoParquetColumn(
  colName: string,
  colValue: Record<string, unknown>,
  version: { readonly major: 1 | 2; readonly minor: number },
): void {
  const hasCrs = Object.hasOwn(colValue, "crs");
  if (version.major === 1) {
    const keys = version.minor === 0 ? GP10_KEYS : GP11_KEYS;
    const badKey = Object.keys(colValue).find((k) => !keys.has(k));
    if (badKey) parseGeoFail(`Unknown GeoParquet 1.${version.minor} key "${badKey}" on "${colName}"`);
    const validEnc =
      typeof colValue.encoding === "string" &&
      (version.minor === 0 ? colValue.encoding === "WKB" : GP11_ENC.has(colValue.encoding));
    if (!validEnc) parseGeoFail(`Invalid encoding "${String(colValue.encoding)}" on "${colName}"`);
    if (!isStringArray(colValue.geometry_types)) parseGeoFail(`Invalid geometry_types on "${colName}"`);
    if (hasCrs && colValue.crs !== null && !isPlainRecord(colValue.crs)) parseGeoFail(`Invalid CRS on "${colName}"`);
  } else {
    if (colValue.encoding !== undefined && typeof colValue.encoding !== "string") {
      parseGeoFail(`Invalid encoding on "${colName}"`);
    }
    if (colValue.geometry_types !== undefined && !isStringArray(colValue.geometry_types)) {
      parseGeoFail(`Invalid geometry_types on "${colName}"`);
    }
    if (hasCrs && colValue.crs !== null && typeof colValue.crs !== "string" && !isPlainRecord(colValue.crs)) {
      parseGeoFail(`Invalid CRS on "${colName}"`);
    }
  }
  if (colValue.edges !== undefined && colValue.edges !== "planar" && colValue.edges !== "spherical") {
    parseGeoFail(`Invalid edges "${String(colValue.edges)}" on "${colName}"`);
  }
}

function normalizeGeoParquetColumns(
  rawColumns: Record<string, unknown>,
  version: { readonly major: 1 | 2; readonly minor: number },
  schemaMap: Map<string, ParquetColumnSchema>,
): Record<string, GeoParquetColumnMetadata> {
  const columns: Record<string, GeoParquetColumnMetadata> = {};
  for (const [colName, colValue] of Object.entries(rawColumns)) {
    if (!isPlainRecord(colValue)) parseGeoFail(`GeoParquet column "${colName}" must be an object`);
    validateGeoParquetColumn(colName, colValue, version);
    const paramGeom = schemaMap.has(colName) ? parseParameterizedGeometryType(schemaMap.get(colName)!.type) : null;
    const normalizedCrs =
      colValue.crs !== undefined ? (colValue.crs as GeoParquetColumnMetadata["crs"]) : paramGeom?.crs;
    columns[colName] = {
      ...(colValue as GeoParquetColumnMetadata),
      ...(normalizedCrs !== undefined ? { crs: normalizedCrs } : {}),
    };
  }
  return columns;
}

/**
 * Parses and validates GeoParquet 1.0, 1.1, and 2.0 metadata JSON.
 */
export function parseGeoParquetMetadata(
  raw: string | object,
  schemaColumns?: readonly ParquetColumnSchema[],
): GeoParquetMetadata {
  const doc = parseGeoMetadataDoc(raw);
  if (typeof doc.version !== "string") parseGeoFail("GeoParquet metadata missing version");
  const versionMatch = VERSION_RE.exec(doc.version.trim());
  if (!versionMatch) parseGeoFail(`Unsupported GeoParquet version: "${doc.version}"`);
  const major = Number(versionMatch[1]) as 1 | 2;
  const minor = Number(versionMatch[2]);

  if (typeof doc.primary_column !== "string" || !doc.primary_column.trim()) {
    parseGeoFail("GeoParquet metadata missing primary_column");
  }
  if (!isPlainRecord(doc.columns) || !Object.hasOwn(doc.columns, doc.primary_column)) {
    parseGeoFail(`GeoParquet primary_column "${doc.primary_column}" not found in columns`);
  }

  const schemaMap = new Map(schemaColumns?.map((c) => [c.name, c]));
  const columns = normalizeGeoParquetColumns(doc.columns, { major, minor }, schemaMap);
  const primary = columns[doc.primary_column];
  const paramPrimary = schemaMap.has(doc.primary_column)
    ? parseParameterizedGeometryType(schemaMap.get(doc.primary_column)!.type)
    : null;

  return {
    version: doc.version.trim(),
    majorVersion: major,
    primaryColumn: doc.primary_column,
    columns,
    crs: primary.crs !== undefined ? extractCrsString(primary.crs) : (paramPrimary?.crs ?? "OGC:CRS84"),
    encoding: primary.encoding ?? (paramPrimary ? paramPrimary.base.toLowerCase() : undefined),
    geometryTypes: Array.isArray(primary.geometry_types) ? primary.geometry_types : [],
    bbox: toBBox(primary.bbox),
    coveringColumn: extractCoveringColumn(primary.covering),
  };
}
