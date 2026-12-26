import type { BBox, Geometry } from "geojson";
import { boxesAround, flatBBox } from "../bbox-geometry.js";
import { HonuaCapabilityNotSupportedError, HonuaValidationError } from "../errors.js";
import { COMPARISON_SIGNS } from "../filter.js";
import { isLonLat } from "../query/degrees.js";
import { searchFilter } from "../text-search.js";
import type { FilterExpr, FilterValue, SourceField } from "../types.js";

export type DuckDbSourceFormat = "parquet" | "geoparquet" | "csv" | "geojson" | "json";
export type DuckDbMetricStat = "count" | "sum" | "avg" | "min" | "max";
export type DuckDbAggregationKind = DuckDbMetricStat | "groupBy" | "histogram" | "timeseries";

export interface DuckDbGeometryConfig {
  readonly lngField?: string;
  readonly latField?: string;
  readonly geometryColumn?: string;
  readonly searchFields?: readonly string[];
  readonly searchFieldTypes?: Readonly<Record<string, SourceField["type"]>>;
  /**
   * The coordinate system of the rows, such as "EPSG:32604". Without it they are taken for longitude and latitude, where
   * an extent goes on at the other side of 180°.
   */
  readonly crs?: string | number;
}
export interface DuckDbWhereInput {
  readonly filter?: FilterExpr | null;
  readonly filters?: FilterExpr | null;
  readonly where?: FilterExpr | null;
  readonly extent?: BBox | null;
  readonly spatialFilters?: readonly Geometry[];
  readonly searchText?: string;
  readonly ignoreFilters?: boolean;
}
export interface DuckDbAggregationRequest extends DuckDbWhereInput {
  readonly kind: DuckDbAggregationKind;
  readonly field?: string;
  readonly valueField?: string;
  readonly stat?: DuckDbMetricStat;
  readonly bins?: number;
  readonly excludeOwnerId?: string;
  readonly signal?: AbortSignal;
}
export interface DuckDbPageRequest extends DuckDbWhereInput {
  readonly offset?: number;
  readonly limit?: number;
  readonly sortBy?: string | null;
  readonly sortField?: string | null;
  readonly sortDir?: "asc" | "desc";
  readonly fields?: readonly string[];
  readonly signal?: AbortSignal;
}
export interface DuckDbPageSql {
  readonly dataSql: string;
  readonly countSql: string;
  readonly offset: number;
  readonly limit: number;
}

const READERS: Readonly<Record<DuckDbSourceFormat, string>> = {
  parquet: "read_parquet",
  geoparquet: "read_parquet",
  csv: "read_csv_auto",
  geojson: "read_json_auto",
  json: "read_json_auto",
};
const EXT_FORMATS: Readonly<Record<string, DuckDbSourceFormat>> = {
  geoparquet: "geoparquet",
  parquet: "parquet",
  csv: "csv",
  tsv: "csv",
  geojson: "geojson",
  json: "json",
  ndjson: "json",
  jsonl: "json",
};

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function assertValidUrl(url: string): void {
  if (typeof url !== "string" || url.trim().length === 0 || url.includes("\u0000")) {
    throw new HonuaValidationError("DuckDB virtual table URL must be a non-empty string");
  }
}

/** Quote a DuckDB identifier after validating it is non-empty and free of control characters. */
export function quoteIdent(name: string): string {
  if (typeof name !== "string" || name.trim().length === 0 || hasControlChar(name)) {
    throw new HonuaValidationError("DuckDB identifier must be a non-empty string without control characters");
  }
  return `"${name.replaceAll('"', '""')}"`;
}

const hasDigits = (value: number, most: number): boolean => Number(value.toPrecision(most)) === value;

/**
 * Whether a plain literal, a decimal to DuckDB, finds this fraction. It finds what a person typed, also in a column of
 * 32-bit numbers. A number that such a column or a DOUBLE holds has more digits, and only a DOUBLE is equal to it.
 */
const isTypedFraction = (value: number): boolean => hasDigits(value, Math.fround(value) === value ? 9 : 15);

/** Escape a scalar filter value into a safe DuckDB SQL literal. */
export function quoteSqlLiteral(value: FilterValue): string {
  if (value === null) return "NULL";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new HonuaValidationError("DuckDB SQL numeric literal must be finite");
    return Number.isInteger(value) || isTypedFraction(value) || /e/.test(`${value}`) ? `${value}` : `${value}e0`;
  }
  if (typeof value === "string") {
    if (value.includes("\u0000")) throw new HonuaValidationError("DuckDB SQL string literal cannot contain NUL");
    return `'${value.replaceAll("'", "''")}'`;
  }
  throw new HonuaValidationError("Unsupported DuckDB SQL literal type");
}

/** Infer a DuckDB virtual table format from the URL file extension. */
export function detectDuckDbFormat(url: string): DuckDbSourceFormat {
  assertValidUrl(url);
  const path = url.split(/[?#]/, 1)[0].toLowerCase();
  const segment = path.slice(path.lastIndexOf("/") + 1);
  const dotIdx = segment.lastIndexOf(".");
  const detected = dotIdx >= 0 ? EXT_FORMATS[segment.slice(dotIdx + 1)] : undefined;
  if (!detected) {
    throw new HonuaValidationError(`Unable to infer DuckDB format from URL "${url}"; pass an explicit format option`);
  }
  return detected;
}

function compileInExpr(col: string, values: readonly FilterValue[]): string {
  if (values.length === 0) return "1 = 0";
  const nonNulls = values.filter((v) => v !== null).map(quoteSqlLiteral);
  const parts: string[] = [];
  if (nonNulls.length > 0) parts.push(`${col} IN (${nonNulls.join(", ")})`);
  if (values.includes(null)) parts.push(`${col} IS NULL`);
  return parts.length === 1 ? parts[0] : `(${parts.join(" OR ")})`;
}

/** Compile a Honua `FilterExpr` tree into a safe DuckDB SQL boolean expression. */
export function compileFilterToSql(expr: FilterExpr): string {
  switch (expr.op) {
    case "eq":
      return expr.value === null
        ? `${quoteIdent(expr.field)} IS NULL`
        : `${quoteIdent(expr.field)} = ${quoteSqlLiteral(expr.value)}`;
    case "neq":
      return expr.value === null
        ? `${quoteIdent(expr.field)} IS NOT NULL`
        : `${quoteIdent(expr.field)} <> ${quoteSqlLiteral(expr.value)}`;
    case "gt":
    case "gte":
    case "lt":
    case "lte": {
      const comparison = `${quoteIdent(expr.field)} ${COMPARISON_SIGNS[expr.op]} ${quoteSqlLiteral(expr.value)}`;
      return expr.per ? `(${quoteIdent(expr.per)} > 0 AND ${comparison} * ${quoteIdent(expr.per)})` : comparison;
    }
    case "like":
      return `${quoteIdent(expr.field)} LIKE ${quoteSqlLiteral(expr.value)}`;
    case "containsText":
      return `contains(lower(CAST(${quoteIdent(expr.field)} AS VARCHAR)), lower(${quoteSqlLiteral(expr.value)}))`;
    case "in":
      return compileInExpr(quoteIdent(expr.field), expr.values);
    case "between":
      return `${quoteIdent(expr.field)} BETWEEN ${quoteSqlLiteral(expr.min)} AND ${quoteSqlLiteral(expr.max)}`;
    case "isNull":
      return `${quoteIdent(expr.field)} IS NULL`;
    case "isNotNull":
      return `${quoteIdent(expr.field)} IS NOT NULL`;
    case "and":
      return expr.exprs.length === 0 ? "1 = 1" : `(${expr.exprs.map(compileFilterToSql).join(" AND ")})`;
    case "or":
      return expr.exprs.length === 0 ? "1 = 0" : `(${expr.exprs.map(compileFilterToSql).join(" OR ")})`;
    case "not":
      return `(NOT (${compileFilterToSql(expr.expr)}))`;
  }
}

function compileExtentPredicate(extent: BBox, geomConfig?: DuckDbGeometryConfig, sourceId?: string): string {
  if (!flatBBox(extent).every((side) => Number.isFinite(side))) {
    throw new HonuaValidationError("Extent bbox coordinates must be finite numbers");
  }
  const { geometryColumn, lngField, latField, crs } = geomConfig ?? {};
  const compileBox = ([minX, minY, maxX, maxY]: readonly number[]): string => {
    if (geometryColumn) {
      return `ST_Intersects_Extent(${quoteIdent(geometryColumn)}, ST_MakeEnvelope(${minX}, ${minY}, ${maxX}, ${maxY}))`;
    }
    if (!lngField || !latField) {
      const setting = "extent (configure geometryColumn, or lngField and latField, for DuckDB)";
      throw new HonuaCapabilityNotSupportedError(setting, "duckdb", sourceId);
    }
    const [lng, lat] = [quoteIdent(lngField), quoteIdent(latField)];
    return `(${lng} >= ${minX} AND ${lng} <= ${maxX} AND ${lat} >= ${minY} AND ${lat} <= ${maxY})`;
  };
  const isInDegrees = crs === undefined || isLonLat(crs);
  const boxes = (isInDegrees ? boxesAround(extent) : [flatBBox(extent)]).map(compileBox);
  return boxes.length > 1 ? `(${boxes.join(" OR ")})` : boxes[0];
}

function compileSearch(text: string, geomConfig?: DuckDbGeometryConfig, sourceId?: string): string {
  if (!geomConfig?.searchFields?.length) {
    throw new HonuaCapabilityNotSupportedError("searchText (configure searchFields for DuckDB)", "duckdb", sourceId);
  }
  const typedFields: SourceField[] = geomConfig.searchFields.map((name) => ({
    name,
    type: geomConfig.searchFieldTypes?.[name] ?? "string",
  }));
  const expr = searchFilter(text, typedFields);
  return expr ? compileFilterToSql(expr) : "1 = 0";
}

function compileSpatialPredicates(
  spatialFilters: readonly Geometry[],
  geomConfig?: DuckDbGeometryConfig,
  sourceId?: string,
): string[] {
  if (!geomConfig?.geometryColumn) {
    throw new HonuaCapabilityNotSupportedError(
      "spatialFilters (configure geometryColumn for DuckDB spatial predicates)",
      "duckdb",
      sourceId,
    );
  }
  const col = quoteIdent(geomConfig.geometryColumn);
  return spatialFilters.map(
    (geom) => `ST_Intersects(${col}, ST_GeomFromGeoJSON(${quoteSqlLiteral(JSON.stringify(geom))}))`,
  );
}

function compileWhere(req: DuckDbWhereInput, geomConfig?: DuckDbGeometryConfig, sourceId?: string): string {
  const predicates: string[] = [];
  if (!req.ignoreFilters && req.filter) predicates.push(compileFilterToSql(req.filter));
  if (!req.ignoreFilters && req.filters) predicates.push(compileFilterToSql(req.filters));
  if (req.where) predicates.push(compileFilterToSql(req.where));
  if (req.extent) predicates.push(compileExtentPredicate(req.extent, geomConfig, sourceId));
  if (!req.ignoreFilters && req.spatialFilters?.length) {
    predicates.push(...compileSpatialPredicates(req.spatialFilters, geomConfig, sourceId));
  }
  const trimmedSearch = !req.ignoreFilters ? req.searchText?.trim() : undefined;
  if (trimmedSearch) predicates.push(compileSearch(trimmedSearch, geomConfig, sourceId));
  return predicates.length > 0 ? `WHERE ${predicates.join(" AND ")}` : "";
}

/** Combine filters, spatial predicates, extent, and full-text search into a SQL `WHERE` clause (or empty string). */
export function buildWhereClause(req: DuckDbWhereInput, geomConfig?: DuckDbGeometryConfig): string {
  return compileWhere(req, geomConfig);
}

/** Build a `CREATE OR REPLACE VIEW` statement backed by DuckDB's file readers. */
export function buildCreateViewSql(tableName: string, url: string, format?: DuckDbSourceFormat): string {
  assertValidUrl(url);
  const resolved = format ?? detectDuckDbFormat(url);
  const view = quoteIdent(tableName);
  const src = quoteSqlLiteral(url);
  if (resolved === "geojson") {
    return `CREATE OR REPLACE VIEW ${view} AS SELECT f.id AS id, f.properties.*, f.geometry AS geom FROM (SELECT UNNEST(features) AS f FROM read_json_auto(${src}))`;
  }
  return `CREATE OR REPLACE VIEW ${view} AS SELECT * FROM ${READERS[resolved]}(${src})`;
}

/** Build a `DROP VIEW IF EXISTS` statement for cleaning up a registered virtual table. */
export function buildDropViewSql(tableName: string): string {
  return `DROP VIEW IF EXISTS ${quoteIdent(tableName)}`;
}

/** Rows without a value add up to 0, and have no average, smallest or largest one. */
const statisticSql = (stat: DuckDbMetricStat, column: string): string =>
  stat === "sum" ? `COALESCE(SUM(${column}), 0)` : `${stat.toUpperCase()}(${column})`;

function compileStatExpr(stat: DuckDbMetricStat, field?: string): string {
  if (stat === "count") return "COUNT(*)";
  if (!field) throw new HonuaValidationError(`DuckDB "${stat}" aggregation requires a target field`);
  return statisticSql(stat, `CAST(${quoteIdent(field)} AS DOUBLE)`);
}

export const HISTOGRAM_BINS = 10;
const MAX_BINS = 100;

export function clampBinCount(bins: number | undefined, fallback: number): number {
  if (bins === undefined) return fallback;
  if (!Number.isFinite(bins) || bins < 1) throw new HonuaValidationError("DuckDB bin count must be positive");
  const count = Math.floor(bins);
  if (count > MAX_BINS) {
    throw new HonuaValidationError(`DuckDB bin count ${count} exceeds maximum of ${MAX_BINS}`);
  }
  return count;
}

function buildHistogramSql(tableIdent: string, req: DuckDbAggregationRequest, whereClause: string): string {
  if (!req.field) throw new HonuaValidationError('DuckDB "histogram" aggregation requires a field');
  const col = quoteIdent(req.field);
  const n = clampBinCount(req.bins, HISTOGRAM_BINS);
  const fullWhere = whereClause ? `${whereClause} AND (${col} IS NOT NULL)` : `WHERE ${col} IS NOT NULL`;
  return [
    `WITH filtered AS (SELECT CAST(${col} AS DOUBLE) AS v FROM ${tableIdent} ${fullWhere}),`,
    "bounds AS (SELECT MIN(v) AS min_v, MAX(v) AS max_v FROM filtered),",
    `bucketed AS (SELECT CASE WHEN b.max_v = b.min_v THEN 0 ELSE LEAST(${n - 1}, GREATEST(0, CAST(FLOOR((f.v - b.min_v) / ((b.max_v - b.min_v) / ${n}.0)) AS INTEGER))) END AS bin_idx, b.min_v, b.max_v FROM filtered f, bounds b WHERE b.min_v IS NOT NULL)`,
    `SELECT bin_idx, min_v + (bin_idx * ((max_v - min_v) / ${n}.0)) AS min, min_v + ((bin_idx + 1) * ((max_v - min_v) / ${n}.0)) AS max, COUNT(*) AS count FROM bucketed GROUP BY bin_idx, min_v, max_v ORDER BY bin_idx ASC`,
  ].join(" ");
}

function buildTimeseriesSql(tableIdent: string, req: DuckDbAggregationRequest, whereClause: string): string {
  if (!req.field) throw new HonuaValidationError('DuckDB "timeseries" aggregation requires a field');
  const timeCol = quoteIdent(req.field);
  const stat = req.stat ?? (req.valueField ? "sum" : "count");
  const n = clampBinCount(req.bins, 12);
  const valSel = stat === "count" ? "1.0 AS v" : `CAST(${quoteIdent(req.valueField ?? req.field)} AS DOUBLE) AS v`;
  const aggExpr = stat === "count" ? "COUNT(*)" : statisticSql(stat, "v");
  const fullWhere = whereClause ? `${whereClause} AND (${timeCol} IS NOT NULL)` : `WHERE ${timeCol} IS NOT NULL`;
  return [
    `WITH base AS (SELECT COALESCE(epoch_ms(TRY_CAST(${timeCol} AS TIMESTAMP)), TRY_CAST(${timeCol} AS DOUBLE)) AS t, ${valSel} FROM ${tableIdent} ${fullWhere}),`,
    "bounds AS (SELECT MIN(t) AS min_t, MAX(t) AS max_t, COUNT(DISTINCT t) AS n_t FROM base WHERE t IS NOT NULL),",
    `bucketed AS (SELECT CASE WHEN b.n_t <= ${n} OR b.max_t = b.min_t THEN f.t ELSE b.min_t + (LEAST(${n - 1}, GREATEST(0, CAST(FLOOR((f.t - b.min_t) / ((b.max_t - b.min_t) / ${n}.0)) AS INTEGER))) + 0.5) * ((b.max_t - b.min_t) / ${n}.0) END AS time, f.v FROM base f, bounds b WHERE f.t IS NOT NULL AND b.min_t IS NOT NULL)`,
    `SELECT time, ${aggExpr} AS value, COUNT(*) AS count FROM bucketed GROUP BY time ORDER BY time ASC`,
  ].join(" ");
}

/** Build a pushdown SQL query for a widget aggregation request. */
export function buildAggregateSql(
  tableName: string,
  req: DuckDbAggregationRequest,
  geomConfig?: DuckDbGeometryConfig,
): string {
  const tableIdent = quoteIdent(tableName);
  const whereClause = compileWhere(req, geomConfig, tableName);
  const whereSuffix = whereClause ? ` ${whereClause}` : "";
  if (req.kind === "histogram") return buildHistogramSql(tableIdent, req, whereClause);
  if (req.kind === "timeseries") return buildTimeseriesSql(tableIdent, req, whereClause);
  if (req.kind === "groupBy") {
    if (!req.field) throw new HonuaValidationError('DuckDB "groupBy" aggregation requires a field');
    const stat = req.stat ?? "count";
    const valueExpr = compileStatExpr(stat, stat === "count" ? undefined : (req.valueField ?? req.field));
    const field = quoteIdent(req.field);
    const valueCount = stat === "avg" ? `, COUNT(${quoteIdent(req.valueField ?? req.field)}) AS value_count` : "";
    return `SELECT CAST(${field} AS VARCHAR) AS stored, typeof(${field}) AS type, ${valueExpr} AS value, COUNT(*) AS count${valueCount} FROM ${tableIdent}${whereSuffix} GROUP BY 1, 2 ORDER BY value DESC, stored ASC`;
  }
  const valueExpr = compileStatExpr(req.kind, req.field ?? req.valueField);
  return `SELECT ${valueExpr} AS value, COUNT(*) AS count FROM ${tableIdent}${whereSuffix}`;
}

function buildSelectList(
  req: DuckDbPageRequest,
  geomConfig?: DuckDbGeometryConfig & { readonly idField?: string },
): string {
  if (!req.fields?.length) return "*";
  const extras = [
    geomConfig?.idField,
    geomConfig?.geometryColumn,
    ...(geomConfig?.lngField && geomConfig?.latField ? [geomConfig.lngField, geomConfig.latField] : []),
  ].filter((f): f is string => Boolean(f));
  return [...new Set([...req.fields, ...extras])].map(quoteIdent).join(", ");
}

function sanitizeNonNegativeInt(value: number | undefined, fallback: number, label: string): number {
  if (value === undefined) return fallback;
  if (!Number.isFinite(value) || value < 0) throw new HonuaValidationError(`DuckDB page ${label} must be >= 0`);
  return Math.floor(value);
}

/** Build paginated `SELECT` + `COUNT(*)` SQL queries for virtualized feature tables. */
export function buildPageSql(
  tableName: string,
  req: DuckDbPageRequest = {},
  geomConfig?: DuckDbGeometryConfig & { readonly idField?: string },
): DuckDbPageSql {
  const tableIdent = quoteIdent(tableName);
  const whereClause = compileWhere(req, geomConfig, tableName);
  const whereSuffix = whereClause ? ` ${whereClause}` : "";
  const sortCol = req.sortBy ?? req.sortField;
  const dir = req.sortDir === "desc" ? "DESC" : "ASC";
  const tieBreaker =
    geomConfig?.idField && geomConfig.idField !== sortCol ? `${quoteIdent(geomConfig.idField)} ASC` : "";
  const orderParts = [sortCol ? `${quoteIdent(sortCol)} ${dir}` : "", tieBreaker].filter(Boolean);
  const orderSuffix = orderParts.length > 0 ? ` ORDER BY ${orderParts.join(", ")}` : "";
  const limit = sanitizeNonNegativeInt(req.limit, 100, "limit");
  const offset = sanitizeNonNegativeInt(req.offset, 0, "offset");
  const selectCols = buildSelectList(req, geomConfig);
  return {
    dataSql: `SELECT ${selectCols} FROM ${tableIdent}${whereSuffix}${orderSuffix} LIMIT ${limit} OFFSET ${offset}`,
    countSql: `SELECT COUNT(*) AS count FROM ${tableIdent}${whereSuffix}`,
    offset,
    limit,
  };
}
