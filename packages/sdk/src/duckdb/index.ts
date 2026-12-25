/**
 * Totals and pages from files and tables in DuckDB.
 * @packageDocumentation
 */

import type { Feature, Geometry } from "geojson";
import { type GroupSummary, mergeAnswers } from "../cartography/stored-values.js";
import { cellValue, dayText, instantText, utcText } from "../cell-value.js";
import { decimalValue, joinParts } from "../decimal-value.js";
import { HonuaValidationError, assertNotAborted } from "../errors.js";
import { decodeWkb } from "../wkb.js";
import {
  type DuckDbAggregationKind,
  type DuckDbAggregationRequest,
  type DuckDbGeometryConfig,
  type DuckDbMetricStat,
  type DuckDbPageRequest,
  type DuckDbPageSql,
  type DuckDbSourceFormat,
  type DuckDbWhereInput,
  HISTOGRAM_BINS,
  buildAggregateSql,
  buildCreateViewSql,
  buildDropViewSql,
  buildPageSql,
  buildWhereClause,
  clampBinCount,
  compileFilterToSql,
  detectDuckDbFormat,
  quoteIdent,
  quoteSqlLiteral,
} from "./sql.js";

export type {
  DuckDbAggregationKind,
  DuckDbAggregationRequest,
  DuckDbGeometryConfig,
  DuckDbMetricStat,
  DuckDbPageRequest,
  DuckDbPageSql,
  DuckDbSourceFormat,
  DuckDbWhereInput,
};
export {
  buildAggregateSql,
  buildCreateViewSql,
  buildDropViewSql,
  buildPageSql,
  buildWhereClause,
  compileFilterToSql,
  detectDuckDbFormat,
  quoteIdent,
  quoteSqlLiteral,
};

/** A column of an Arrow table, or a part of a column that holds lists, structs or maps. */
export interface DuckDbFieldLike {
  readonly name: string;
  readonly type: {
    readonly typeId: number;
    readonly scale?: number;
    readonly unit?: number;
    readonly children?: readonly DuckDbFieldLike[] | null;
  };
}
export interface DuckDbResultTableLike {
  toArray(): unknown[];
  readonly schema?: { readonly fields: readonly DuckDbFieldLike[] };
}
export interface DuckDbConnectionLike {
  query(sql: string): Promise<DuckDbResultTableLike | readonly Record<string, unknown>[]>;
  close?(): Promise<void>;
}
export interface DuckDbHistogramBin {
  readonly min: number;
  readonly max: number;
  readonly count: number;
}
export interface DuckDbTimeseriesPoint {
  readonly time: number;
  readonly label?: string;
  readonly value: number | null;
  readonly count: number;
}

export interface DuckDbAggregationResult {
  /** Null when no row has a value to compute the statistic from. */
  readonly value?: number | null;
  readonly baseline?: number | null;
  readonly count?: number;
  readonly totalCount?: number;
  readonly groups?: readonly GroupSummary[];
  readonly bins?: readonly DuckDbHistogramBin[];
  readonly points?: readonly DuckDbTimeseriesPoint[];
}

export interface DuckDbPageResult {
  readonly features: Feature[];
  readonly totalCount: number;
  readonly offset: number;
  readonly limit: number;
}
export interface DuckDbAggregationProvider {
  aggregate(req: DuckDbAggregationRequest): Promise<DuckDbAggregationResult | null>;
  queryPage(req?: DuckDbPageRequest): Promise<DuckDbPageResult>;
}
export interface DuckDbAggregationProviderOptions extends DuckDbGeometryConfig {
  readonly connection: DuckDbConnectionLike;
  readonly tableName: string;
  readonly idField?: string;
}
export interface DuckDbVirtualTableOptions extends DuckDbAggregationProviderOptions {
  readonly url: string;
  readonly format?: DuckDbSourceFormat;
}

export interface DuckDbVirtualTable extends AsyncDisposable {
  readonly tableName: string;
  readonly url: string;
  readonly format: DuckDbSourceFormat;
  readonly provider: DuckDbAggregationProvider;
  register(): Promise<void>;
  querySql(sql: string): Promise<Record<string, unknown>[]>;
  dispose(): Promise<void>;
}

interface DuckDbFeatureMapping extends DuckDbGeometryConfig {
  readonly idField?: string;
}

const UNSAFE_ROW_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const GEOJSON_TYPES = new Set([
  "Point",
  "MultiPoint",
  "LineString",
  "MultiLineString",
  "Polygon",
  "MultiPolygon",
  "GeometryCollection",
]);

/** Numbers by which an Arrow table marks the type of a column. */
const ARROW_DECIMAL = 7;
const ARROW_DATE = 8;
const ARROW_TIME = 9;
const ARROW_TIMESTAMP = 10;
const ARROW_LIST = 12;
const ARROW_STRUCT = 13;
const ARROW_FIXED_SIZE_LIST = 16;
const ARROW_MAP = 17;
/** Each unit of an Arrow time is a thousandth of the one before it, and the first is a second. */
const DIGITS_PER_UNIT = 3;

type CellReader = (cell: unknown) => unknown;
type CellReaders = ReadonlyMap<string, CellReader>;

const readMilliseconds =
  (writeDate: (milliseconds: number) => string | null): CellReader =>
  (cell) =>
    typeof cell === "number" || typeof cell === "bigint" ? writeDate(Number(cell)) : cellValue(cell);

/** Write a time of the day as text, with a fraction of a second only when it has one. */
const readTime =
  (digits: number): CellReader =>
  (cell) => {
    if (typeof cell !== "number" && typeof cell !== "bigint") return cellValue(cell);
    const [ticks, second] = [BigInt(cell), 10n ** BigInt(digits)];
    const seconds = ticks / second;
    const clock = [seconds / 3600n, (seconds / 60n) % 60n, seconds % 60n].map((part) => String(part).padStart(2, "0"));
    const fraction = String(ticks % second)
      .padStart(digits, "0")
      .replace(/0+$/, "");
    return clock.join(":") + (fraction && `.${fraction}`);
  };

/** A decimal arrives as words of 32 bits, the lowest first. */
const readDecimal =
  (scale: number): CellReader =>
  (cell) =>
    ArrayBuffer.isView(cell)
      ? decimalValue(joinParts(Array.from(cell as Uint32Array).reverse(), 32), scale)
      : cellValue(cell);

/** Items arrive as an Arrow vector, of which only the type of the list says how to read them. */
const readList =
  (readItem: CellReader): CellReader =>
  (cell) =>
    cell ? Array.from(cell as Iterable<unknown>, (item) => readItem(item)) : null;

const nameOf = (key: unknown): string => (typeof key === "object" ? JSON.stringify(key) : String(key));

const readMap =
  ([key, value]: readonly DuckDbFieldLike[]): CellReader =>
  (cell) => {
    if (!cell) return null;
    const [readKey, readValue] = [cellReaderOf(key), cellReaderOf(value)];
    const entries = Array.from(cell as Iterable<[unknown, unknown]>, ([k, v]) => [nameOf(readKey(k)), readValue(v)]);
    return Object.fromEntries(entries.filter(([name]) => !UNSAFE_ROW_KEYS.has(name as string)));
  };

/** How to read the cells of a column. Many of them mean nothing without its type. */
function cellReaderOf({ type }: DuckDbFieldLike): CellReader {
  const { typeId, scale = 0, unit = 0 } = type;
  const children = type.children ?? [];
  if (typeId === ARROW_DATE) return readMilliseconds(dayText);
  if (typeId === ARROW_TIME) return readTime(unit * DIGITS_PER_UNIT);
  if (typeId === ARROW_TIMESTAMP) return readMilliseconds(instantText);
  if (typeId === ARROW_DECIMAL) return readDecimal(scale);
  if (!children.length) return cellValue;
  if (typeId === ARROW_LIST || typeId === ARROW_FIXED_SIZE_LIST) return readList(cellReaderOf(children[0]));
  if (typeId === ARROW_MAP) return readMap(children[0].type.children ?? []);
  if (typeId !== ARROW_STRUCT) return cellValue;
  const readers = cellReadersOf(children);
  return (cell) => (cell ? normalizeRow(cell, readers) : null);
}

const cellReadersOf = (fields: readonly DuckDbFieldLike[] = []): CellReaders =>
  new Map(fields.map((field) => [field.name, cellReaderOf(field)]));

function normalizeRow(raw: unknown, readers: CellReaders): Record<string, unknown> {
  const safe: Record<string, unknown> = Object.create(null);
  if (!raw || typeof raw !== "object") return safe;
  const candidate =
    typeof (raw as { toJSON?: unknown }).toJSON === "function" ? (raw as { toJSON(): unknown }).toJSON() : raw;
  if (!candidate || typeof candidate !== "object") return safe;
  const record = candidate as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (UNSAFE_ROW_KEYS.has(key)) continue;
    safe[key] = (readers.get(key) ?? cellValue)(record[key]);
  }
  return safe;
}

async function runQueryRows(
  connection: DuckDbConnectionLike,
  sql: string,
  signal?: AbortSignal,
): Promise<Record<string, unknown>[]> {
  assertNotAborted(signal);
  const result = await connection.query(sql);
  assertNotAborted(signal);
  const rawRows = Array.isArray(result)
    ? result
    : result && typeof (result as DuckDbResultTableLike).toArray === "function"
      ? (result as DuckDbResultTableLike).toArray()
      : [];
  const readers = cellReadersOf((result as DuckDbResultTableLike | undefined)?.schema?.fields);
  return rawRows.map((row) => normalizeRow(row, readers));
}

function toFiniteNumber(raw: unknown, fallback = 0): number {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : fallback;
  if (typeof raw === "bigint") return Number(raw);
  if (typeof raw === "string" && raw.trim().length > 0) {
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}

function toOptionalFiniteNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const parsed = typeof raw === "bigint" ? Number(raw) : Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseTimeNumber(raw: unknown): number {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : Number.NaN;
  if (typeof raw === "bigint") return Number(raw);
  if (raw instanceof Date) return raw.getTime();
  if (typeof raw === "string") {
    const numeric = Number(raw);
    return Number.isFinite(numeric) && raw.trim().length > 0 ? numeric : Date.parse(raw);
  }
  return Number.NaN;
}

function parseWkb(bytes: Uint8Array): Geometry | null {
  try {
    return decodeWkb(bytes);
  } catch {
    return null;
  }
}

function parseGeometryValue(raw: unknown): Geometry | null {
  if (raw instanceof Uint8Array) return parseWkb(raw);
  let candidate: unknown = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed.startsWith("{")) return null;
    try {
      candidate = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  if (!candidate || typeof candidate !== "object") return null;
  const obj = candidate as Record<string, unknown>;
  if (typeof obj["type"] !== "string" || !GEOJSON_TYPES.has(obj["type"])) return null;
  if (obj["type"] === "GeometryCollection") {
    return Array.isArray(obj["geometries"]) ? (obj as unknown as Geometry) : null;
  }
  return Array.isArray(obj["coordinates"]) ? (obj as unknown as Geometry) : null;
}

/** What a column of text holds for a row without a shape. */
const NO_SHAPE = new Set(["", "null"]);

function extractFeatureGeometry(row: Record<string, unknown>, config: DuckDbFeatureMapping): Geometry | null {
  if (config.geometryColumn && Object.hasOwn(row, config.geometryColumn)) {
    const stored = row[config.geometryColumn];
    const parsed = parseGeometryValue(stored);
    if (parsed) return parsed;
    const isUnreadable = stored instanceof Uint8Array || (typeof stored === "string" && !NO_SHAPE.has(stored.trim()));
    if (isUnreadable && !(config.lngField && config.latField)) {
      const format = typeof stored === "string" ? "GeoJSON" : "WKB";
      const advice = "Store it as WKB or GeoJSON, or configure lngField and latField";
      throw new HonuaValidationError(`DuckDB column "${config.geometryColumn}" is not readable ${format}. ${advice}`);
    }
  }
  if (config.lngField && config.latField) {
    const lng = toOptionalFiniteNumber(row[config.lngField]);
    const lat = toOptionalFiniteNumber(row[config.latField]);
    if (lng !== null && lat !== null) return { type: "Point", coordinates: [lng, lat] };
  }
  return null;
}

function rowToFeature(row: Record<string, unknown>, config: DuckDbFeatureMapping): Feature {
  const properties: Record<string, unknown> = Object.create(null);
  for (const key of Object.keys(row)) {
    if (!UNSAFE_ROW_KEYS.has(key) && key !== config.geometryColumn) properties[key] = row[key];
  }
  const geometry = extractFeatureGeometry(row, config);
  const rawId = config.idField ? row[config.idField] : row["id"];
  const id = typeof rawId === "string" || typeof rawId === "number" ? rawId : undefined;
  return {
    type: "Feature",
    ...(id !== undefined ? { id } : {}),
    geometry: geometry as Geometry,
    properties,
  };
}

function mapMetricResult(rows: readonly Record<string, unknown>[]): DuckDbAggregationResult {
  const first = rows[0];
  if (!first) return { value: null, count: 0, totalCount: 0 };
  const value = toOptionalFiniteNumber(first["value"]);
  const count = toFiniteNumber(first["count"], 0);
  const totalCount = first["totalCount"] !== undefined ? toFiniteNumber(first["totalCount"], count) : count;
  const baseline = first["baseline"] !== undefined ? toOptionalFiniteNumber(first["baseline"]) : undefined;
  return { value, count, totalCount, ...(baseline !== undefined ? { baseline } : {}) };
}

const WHOLE_NUMBER_TYPE = /^(?:U?(?:TINY|SMALL|BIG|HUGE)?INT(?:EGER)?$|DECIMAL)/;

/** DuckDB writes a space before the time, and leaves out the zone of UTC and the zero minutes of another zone. */
const readInstant = (text: string): string =>
  utcText(
    text
      .replace(/ [\d:.]+$/, "$&Z")
      .replace(/ .+[+-]\d\d$/, "$&:00")
      .replace(" ", "T"),
  );

/** The value that a row holds, from its text. A fraction that would lose digits stays a text. */
function readStoredValue(raw: unknown, type: string): unknown {
  if (typeof raw !== "string") return null;
  if (type === "BOOLEAN") return raw === "true";
  if (type.startsWith("TIMESTAMP")) return readInstant(raw);
  const text = type.startsWith("DECIMAL") ? raw.replace(/\.0+$|(\.\d*[1-9])0+$/, "$1") : raw;
  if (WHOLE_NUMBER_TYPE.test(type) && /^-?\d+$/.test(text)) return cellValue(BigInt(text));
  const isShort = text.replace(/\D/g, "").replace(/^0+/, "").length <= 15;
  const isNumber = type === "FLOAT" || type === "DOUBLE" || (type.startsWith("DECIMAL") && isShort);
  // A row holds the number of 32 bits, and not the few digits that stand for it.
  const number = type === "FLOAT" ? Math.fround(Number(text)) : Number(text);
  return isNumber && Number.isFinite(number) ? number : text;
}

/** Every bin of a histogram. DuckDB answers with those that hold a row, from the first one on. */
function withEmptyBins(rows: readonly Record<string, unknown>[], count: number): DuckDbHistogramBin[] {
  const filled = rows.map((row, index) => ({
    index: toFiniteNumber(row["bin_idx"], index),
    min: toFiniteNumber(row["min"], 0),
    max: toFiniteNumber(row["max"], 0),
    count: toFiniteNumber(row["count"], 0),
  }));
  const [first] = filled;
  if (!first) return [];
  const width = first.max - first.min;
  const byIndex = new Map(filled.map(({ index, ...bin }) => [index, bin]));
  return Array.from(
    { length: width > 0 ? count : 1 },
    (_, index) =>
      byIndex.get(index) ?? { min: first.min + width * index, max: first.min + width * (index + 1), count: 0 },
  );
}

function mapAggregationRows(
  req: DuckDbAggregationRequest,
  rows: readonly Record<string, unknown>[],
): DuckDbAggregationResult {
  const { kind } = req;
  if (kind === "groupBy") {
    const answers = rows.map((row) => ({
      stored: readStoredValue(row["stored"], String(row["type"])),
      value: toOptionalFiniteNumber(row["value"]),
      count: toFiniteNumber(row["count"], 0),
      valueCount: toFiniteNumber(row["value_count"], toFiniteNumber(row["count"], 0)),
    }));
    return { groups: mergeAnswers(answers, req.stat ?? "count") };
  }
  if (kind === "histogram") {
    return {
      bins: withEmptyBins(rows, clampBinCount(req.bins, HISTOGRAM_BINS)),
    };
  }
  if (kind === "timeseries") {
    const points: DuckDbTimeseriesPoint[] = [];
    for (const row of rows) {
      const time = parseTimeNumber(row["time"]);
      if (!Number.isFinite(time)) continue;
      const label = typeof row["label"] === "string" ? row["label"] : undefined;
      points.push({
        time,
        ...(label !== undefined ? { label } : {}),
        value: toOptionalFiniteNumber(row["value"]),
        count: toFiniteNumber(row["count"], 0),
      });
    }
    return { points };
  }
  return mapMetricResult(rows);
}

/** Create a widget aggregation and pagination provider over an existing DuckDB table or view. */
export function createDuckDbAggregationProvider(options: DuckDbAggregationProviderOptions): DuckDbAggregationProvider {
  if (!options?.connection || typeof options.connection.query !== "function") {
    throw new HonuaValidationError("createDuckDbAggregationProvider requires a DuckDB connection with query()");
  }
  quoteIdent(options.tableName);
  const mapping: DuckDbFeatureMapping = {
    lngField: options.lngField,
    latField: options.latField,
    geometryColumn: options.geometryColumn,
    searchFields: options.searchFields,
    searchFieldTypes: options.searchFieldTypes,
    crs: options.crs,
    idField: options.idField,
  };

  return {
    async aggregate(req: DuckDbAggregationRequest): Promise<DuckDbAggregationResult | null> {
      const sql = buildAggregateSql(options.tableName, req, mapping);
      return mapAggregationRows(req, await runQueryRows(options.connection, sql, req.signal));
    },
    async queryPage(req: DuckDbPageRequest = {}): Promise<DuckDbPageResult> {
      const { dataSql, countSql, offset, limit } = buildPageSql(options.tableName, req, mapping);
      const dataRows = await runQueryRows(options.connection, dataSql, req.signal);
      const countRows = await runQueryRows(options.connection, countSql, req.signal);
      const features = dataRows.map((row) => rowToFeature(row, mapping));
      return { features, totalCount: toFiniteNumber(countRows[0]?.["count"], features.length), offset, limit };
    },
  };
}

/** Create an opt-in DuckDB-WASM virtual table backed by Parquet, CSV, or GeoJSON/JSON with SQL pushdown. */
export function createDuckDbVirtualTable(options: DuckDbVirtualTableOptions): DuckDbVirtualTable {
  const format = options.format ?? detectDuckDbFormat(options.url);
  const createSql = buildCreateViewSql(options.tableName, options.url, format);
  const dropSql = buildDropViewSql(options.tableName);
  const provider = createDuckDbAggregationProvider(options);
  const dispose = async (): Promise<void> => {
    await options.connection.query(dropSql);
  };

  return {
    tableName: options.tableName,
    url: options.url,
    format,
    provider,
    async register(): Promise<void> {
      await options.connection.query(createSql);
    },
    async querySql(sql: string): Promise<Record<string, unknown>[]> {
      return runQueryRows(options.connection, sql);
    },
    dispose,
    [Symbol.asyncDispose]: dispose,
  };
}
