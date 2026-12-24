import type { BBox, Feature, Geometry } from "geojson";
import { cellValues, dayText } from "./cell-value.js";
import { CRS84, crsName, requireRowsCrs } from "./crs.js";
import { HonuaCapabilityNotSupportedError, HonuaValidationError } from "./errors.js";
import { bboxesIntersect, computeFeaturesBBox } from "./filter.js";
import { type GeometryColumn, readGeometry, requireReadableEncoding } from "./geoparquet-geometry.js";
import {
  type ParameterizedGeometryType,
  type ParquetColumnSchema,
  asStringPath,
  getCoveringBBox,
  parseGeoParquetMetadata,
  parseParameterizedGeometryType,
  toBBox,
} from "./geoparquet-meta.js";
import {
  type CellReader,
  type KeyValue,
  type SchemaElement,
  columnCrs,
  elementType,
  storedDecimals,
  topLevelColumns,
} from "./geoparquet-schema.js";
import type { HttpTransport } from "./http.js";
import { unionBBox } from "./list-parts.js";
import { applyQueryInMemory, matchesEveryRow } from "./memory-query.js";
import { loadLibrary } from "./optional-peer.js";
import { makeQueryResult } from "./protocols-result.js";
import { requireAreaInRowUnits } from "./query/area-units.js";
import { everyMatch, requirePageBounds } from "./query/page-bounds.js";
import { readBytes } from "./server-reply.js";
import { timeAsFilter } from "./time-filter.js";
import type {
  FilterExpr,
  GeoParquetMetadata,
  HonuaQuery,
  HonuaSource,
  OpenOptions,
  QueryResult,
  SourceField,
  SourceMetadata,
} from "./types.js";

export { parseGeoParquetMetadata, parseParameterizedGeometryType };
export type { ParameterizedGeometryType, ParquetColumnSchema };

type CoveringKeys = readonly [string, string, string, string];

function extractCoveringKeys(covering: unknown): CoveringKeys | undefined {
  const b = getCoveringBBox(covering);
  if (!b) return undefined;
  const parts = [b.xmin, b.ymin, b.xmax, b.ymax].map(asStringPath);
  return parts.every((p): p is readonly string[] => Boolean(p))
    ? [parts[0].join("\0"), parts[1].join("\0"), parts[2].join("\0"), parts[3].join("\0")]
    : undefined;
}

/** The columns that hold the box of each shape, which can also be the shape itself. */
function boxColumnsOf(covering: unknown, geometryName: string): string[] {
  const paths = Object.values(getCoveringBBox(covering) ?? {}).map(asStringPath);
  return [...new Set(paths.flatMap((path) => path?.slice(0, 1) ?? []))].filter((name) => name !== geometryName);
}

const CONTENT_RANGE_TOTAL_RE = /^bytes\s+\d+-\d+\/(\d+)$/i;

function rowToFeature<P extends Record<string, unknown>>(
  row: Record<string, unknown>,
  column: GeometryColumn,
  index: number,
): Feature<Geometry | null, P> {
  const { [column.name]: shape, ...others } = row;
  const geometry = readGeometry(shape, column);
  const props = cellValues(geometry === undefined ? row : others);
  for (const name of column.boxColumns) delete props[name];
  const id = typeof props.id === "string" || typeof props.id === "number" ? props.id : index;
  return { type: "Feature", id, geometry: geometry ?? null, properties: props as P };
}

export interface ParquetAsyncBuffer {
  readonly byteLength: number;
  slice(start: number, end?: number): ArrayBuffer | Promise<ArrayBuffer>;
}

interface ParquetStats {
  readonly min?: unknown;
  readonly max?: unknown;
  readonly min_value?: unknown;
  readonly max_value?: unknown;
}

interface ParquetColumnChunkMeta {
  readonly meta_data?: {
    readonly path_in_schema?: readonly string[];
    readonly statistics?: ParquetStats;
    readonly geospatial_statistics?: {
      readonly bbox?: {
        readonly xmin?: number;
        readonly ymin?: number;
        readonly xmax?: number;
        readonly ymax?: number;
      };
    };
  };
}

interface ParquetRowGroupMeta {
  readonly num_rows: bigint | number;
  readonly columns?: readonly ParquetColumnChunkMeta[];
}

interface ParquetFileMeta {
  readonly num_rows?: bigint | number;
  readonly schema?: readonly SchemaElement[];
  readonly key_value_metadata?: readonly KeyValue[];
  readonly row_groups?: readonly ParquetRowGroupMeta[];
}

const DAY_MS = 86_400_000;
/** A date without a time stays a date; the library's own reader makes it an instant. */
const PARSERS = { dateFromDays: (days: number) => dayText(days * DAY_MS) };

interface HyparquetDriver {
  parquetMetadata(buffer: ArrayBuffer | Uint8Array): ParquetFileMeta;
  parquetMetadataAsync?(file: ParquetAsyncBuffer): Promise<ParquetFileMeta>;
  parquetReadObjects?(options: {
    file: ArrayBuffer | ParquetAsyncBuffer;
    metadata?: ParquetFileMeta;
    columns?: readonly string[];
    rowStart?: number;
    rowEnd?: number;
    parsers?: typeof PARSERS;
  }): Promise<Record<string, unknown>[]>;
  parquetRead(options: {
    file: ArrayBuffer | ParquetAsyncBuffer;
    metadata?: ParquetFileMeta;
    columns?: readonly string[];
    rowStart?: number;
    rowEnd?: number;
    parsers?: typeof PARSERS;
    rowFormat: "object";
    onComplete: (rows: Record<string, unknown>[]) => void;
  }): Promise<void>;
}

function statNum(v: unknown): number | undefined {
  const n = typeof v === "bigint" ? Number(v) : typeof v === "number" ? v : Number.NaN;
  return Number.isFinite(n) ? n : undefined;
}

function extractRowGroupBBox(rg: ParquetRowGroupMeta, geomCol: string, covering?: CoveringKeys): BBox | undefined {
  const cols = rg.columns;
  if (!cols?.length) return undefined;
  const vals: (number | undefined)[] = [undefined, undefined, undefined, undefined];
  for (const { meta_data: md } of cols) {
    if (!md) continue;
    const p = md.path_in_schema;
    const gb = md.geospatial_statistics?.bbox;
    if (gb && (!p || p[0] === geomCol || p[p.length - 1] === geomCol)) {
      const b = toBBox([gb.xmin, gb.ymin, gb.xmax, gb.ymax]);
      if (b) return b;
    }
    if (covering && md.statistics && p) {
      const idx = covering.indexOf(p.join("\0"));
      if (idx >= 0) {
        const st = md.statistics;
        vals[idx] = statNum(idx < 2 ? (st.min_value ?? st.min) : (st.max_value ?? st.max));
      }
    }
  }
  return toBBox(vals);
}

type ParquetFileSource =
  | { readonly kind: "buffer"; readonly buffer: ArrayBuffer }
  | {
      readonly kind: "range";
      readonly byteLength: number;
      readonly fetchRange: (start: number, end: number | undefined, signal?: AbortSignal) => Promise<ArrayBuffer>;
    };

function bindRangeSignal(source: ParquetFileSource, signal?: AbortSignal): ArrayBuffer | ParquetAsyncBuffer {
  if (source.kind === "buffer") return source.buffer;
  return {
    byteLength: source.byteLength,
    slice(start: number, end?: number): Promise<ArrayBuffer> {
      return source.fetchRange(start, end, signal);
    },
  };
}

function createRangeFetcher(
  url: string,
  transport: HttpTransport,
  opts: { readonly byteLength: number; readonly headers?: Readonly<Record<string, string>> },
): ParquetFileSource {
  const { byteLength, headers } = opts;
  return {
    kind: "range",
    byteLength,
    async fetchRange(start: number, end: number | undefined, signal?: AbortSignal): Promise<ArrayBuffer> {
      const s = Math.max(0, Math.floor(start));
      const e = Math.min(byteLength, Math.floor(end ?? byteLength));
      if (e <= s) return new ArrayBuffer(0);
      const range = { ...headers, Range: `bytes=${s}-${e - 1}` };
      return transport.request(url, { headers: range, signal }, async (response, request) => {
        const bytes = await readBytes(response, request);
        return response.status === 206 ? bytes : bytes.slice(s, e);
      });
    },
  };
}

interface ParquetFileRequest {
  readonly url: string;
  readonly transport: HttpTransport;
  readonly headers?: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
}

interface OpenedParquetFile {
  readonly source: ParquetFileSource;
  readonly ranged: boolean;
}

function rangedFile(
  { url, transport, headers }: ParquetFileRequest,
  byteLength: number,
): OpenedParquetFile | undefined {
  if (!(byteLength > 0 && Number.isFinite(byteLength))) return undefined;
  return { source: createRangeFetcher(url, transport, { byteLength, headers }), ranged: true };
}

async function openByHead(file: ParquetFileRequest): Promise<OpenedParquetFile | undefined> {
  const { url, transport, headers, signal } = file;
  const probe = { method: "HEAD", headers, signal, retries: 0 };
  const head = await transport.request(url, probe, async (response) => response.headers);
  const takesRanges = /\bbytes\b/i.test(head.get("accept-ranges") ?? "");
  return takesRanges ? rangedFile(file, Number(head.get("content-length"))) : undefined;
}

async function openByRange(file: ParquetFileRequest): Promise<OpenedParquetFile | undefined> {
  const { url, transport, headers, signal } = file;
  const range = { ...headers, Range: "bytes=0-0" };
  const probe = await transport.request(url, { headers: range, signal, retries: 0 }, async (response, request) => ({
    status: response.status,
    contentRange: response.headers.get("content-range") ?? "",
    buffer: await readBytes(response, request),
  }));
  if (probe.status === 200) return { source: { kind: "buffer", buffer: probe.buffer }, ranged: false };
  if (probe.status !== 206) return undefined;
  return rangedFile(file, Number(CONTENT_RANGE_TOTAL_RE.exec(probe.contentRange.trim())?.[1]));
}

/** Read by ranges when the server offers them, or else the whole file. */
async function openParquetFile(file: ParquetFileRequest): Promise<OpenedParquetFile> {
  const { url, transport, headers, signal } = file;
  for (const open of [openByHead, openByRange]) {
    try {
      const opened = await open(file);
      if (opened) return opened;
    } catch (error) {
      if (signal?.aborted) throw error;
    }
  }
  const buffer = await transport.request(url, { headers, signal }, readBytes);
  return { source: { kind: "buffer", buffer }, ranged: false };
}

function collectFilterFields(expr: FilterExpr | undefined): string[] {
  if (!expr) return [];
  if ("field" in expr) return "per" in expr && expr.per ? [expr.field, expr.per] : [expr.field];
  if (expr.op === "not") return collectFilterFields(expr.expr);
  return expr.exprs.flatMap(collectFilterFields);
}

interface ParquetReadRequest {
  readonly file: ArrayBuffer | ParquetAsyncBuffer;
  readonly metadata: ParquetFileMeta;
  readonly rowStart?: number;
  readonly rowEnd?: number;
  readonly columns?: readonly string[];
}

async function readParquetRows(
  hyparquet: HyparquetDriver,
  { file, metadata, columns, rowStart = 0, rowEnd = statNum(metadata.num_rows) }: ParquetReadRequest,
): Promise<Record<string, unknown>[]> {
  const { schema, readers } = storedDecimals(metadata.schema ?? []);
  const options = {
    file,
    metadata: { ...metadata, schema },
    parsers: PARSERS,
    rowStart,
    rowEnd,
    ...(columns?.length ? { columns: [...columns] } : {}),
  };
  const rows = hyparquet.parquetReadObjects
    ? await hyparquet.parquetReadObjects(options)
    : await new Promise<Record<string, unknown>[]>((resolve, reject) => {
        hyparquet.parquetRead({ ...options, rowFormat: "object", onComplete: resolve }).catch(reject);
      });
  if (rowEnd !== undefined && rows.length !== rowEnd - rowStart)
    throw new HonuaValidationError(`The file gave ${rows.length} of the ${rowEnd - rowStart} rows that it declares`);
  return readers.size ? rows.map((row) => withReadCells(row, readers)) : rows;
}

const withReadCells = (row: Record<string, unknown>, readers: ReadonlyMap<string, CellReader>) =>
  Object.fromEntries(Object.entries(row).map(([name, cell]) => [name, readers.get(name)?.(cell) ?? cell]));

interface LoadedHeader {
  readonly hyparquet: HyparquetDriver;
  readonly source: ParquetFileSource;
  readonly ranged: boolean;
  readonly fileMeta: ParquetFileMeta;
  readonly geometryColumn: GeometryColumn;
  readonly hasIdColumn: boolean;
  readonly coveringKeys?: CoveringKeys;
  readonly crs: string | null;
  metadata: SourceMetadata;
}

interface RowRange {
  rowStart: number;
  rowEnd: number;
}

const decodeRows = <P extends Record<string, unknown>>(
  rows: readonly Record<string, unknown>[],
  column: GeometryColumn,
  offset: number,
) => rows.map((row, i) => rowToFeature<P>(row, column, offset + i));

const NO_ROWS = { features: [], truncated: false };
const GEOPARQUET_CAPS = {
  query: true,
  filter: true,
  spatialFilter: true,
  pagination: true,
  count: true,
  extent: true,
  edit: false,
  stream: false,
  vectorTiles: false,
  rasterTiles: false,
} as const;

function mapParquetFieldType(type: string): SourceField["type"] {
  if (/INT|FLOAT|DOUBLE|DECIMAL/i.test(type)) return "number";
  if (/BOOL/i.test(type)) return "boolean";
  return /DATE|TIME/i.test(type) ? "date" : "string";
}

const describeColumns = (elements: readonly SchemaElement[]): ParquetColumnSchema[] =>
  elements.flatMap((element) => (element.name ? [{ name: element.name, type: elementType(element) }] : []));

/** The coordinate system of the shapes: what the metadata says, or else the type of the column. */
function shapesCrs(fileMeta: ParquetFileMeta, geoMeta: GeoParquetMetadata | undefined, geometryName: string) {
  if (geoMeta?.columns[geometryName]?.crs !== undefined) return geoMeta.crs;
  const column = topLevelColumns(fileMeta.schema ?? []).find(({ name }) => name === geometryName);
  const named = column && columnCrs(column, fileMeta.key_value_metadata);
  return named === undefined ? (geoMeta?.crs ?? CRS84) : named;
}

function buildGeoParquetHeaderMeta(
  id: string,
  url: string,
  fileMeta: ParquetFileMeta,
): {
  readonly geometryColumn: GeometryColumn;
  readonly hasIdColumn: boolean;
  readonly coveringKeys?: CoveringKeys;
  /** Null when the file leaves it undefined. */
  readonly crs: string | null;
  readonly metadata: SourceMetadata;
} {
  const kv = (fileMeta.key_value_metadata ?? []).find((m) => m.key === "geo");
  const schema = fileMeta.schema ?? [];
  const schemaCols = describeColumns(schema);
  const geoMeta = kv?.value ? parseGeoParquetMetadata(kv.value, schemaCols) : undefined;
  const geomCol = geoMeta?.primaryColumn ?? "geometry";
  const hasIdColumn = schemaCols.some((c) => c.name === "id");
  const coveringKeys = geoMeta ? extractCoveringKeys(geoMeta.columns[geomCol]?.covering) : undefined;
  const boxColumns = boxColumnsOf(geoMeta?.columns[geomCol]?.covering, geomCol);
  const fields: SourceField[] = describeColumns(topLevelColumns(schema))
    .filter(({ name }) => name !== geomCol && !boxColumns.includes(name))
    .map((c) => ({ name: c.name, type: mapParquetFieldType(c.type) }));
  const crs = shapesCrs(fileMeta, geoMeta, geomCol);
  const metadata: SourceMetadata = {
    id,
    protocol: "geoparquet",
    url,
    crs: crs === null ? undefined : crsName(crs),
    bbox: geoMeta?.bbox,
    featureCount: statNum(fileMeta.num_rows),
    fields,
    geoparquet: geoMeta,
    capabilities: { ...GEOPARQUET_CAPS },
  };
  const geometryColumn = { name: geomCol, isDeclared: Boolean(geoMeta), encoding: geoMeta?.encoding, boxColumns };
  requireReadableEncoding(geometryColumn, id);
  return { geometryColumn, hasIdColumn, coveringKeys, crs, metadata };
}

async function loadGeoParquetHeader(ctx: {
  readonly id: string;
  readonly url: string;
  readonly transport: HttpTransport;
  readonly options: OpenOptions;
  readonly signal?: AbortSignal;
}): Promise<LoadedHeader> {
  const hyparquet = await loadLibrary<HyparquetDriver>("hyparquet", {
    driver: ctx.options.driver,
    protocol: "geoparquet",
    id: ctx.id,
  });
  const { source, ranged } = await openParquetFile({
    url: ctx.url,
    transport: ctx.transport,
    headers: ctx.options.headers,
    signal: ctx.signal,
  });
  const file = bindRangeSignal(source, ctx.signal);
  const fileMeta =
    file instanceof ArrayBuffer
      ? hyparquet.parquetMetadata(file)
      : hyparquet.parquetMetadataAsync
        ? await hyparquet.parquetMetadataAsync(file)
        : hyparquet.parquetMetadata(await file.slice(Math.max(0, file.byteLength - 524_288), file.byteLength));
  return { hyparquet, source, ranged, fileMeta, ...buildGeoParquetHeaderMeta(ctx.id, ctx.url, fileMeta) };
}

function computeProjectedColumns(header: LoadedHeader, query: HonuaQuery): string[] | undefined {
  if (!query.fields?.length || query.where) return undefined;
  const colSet = new Set<string>([header.geometryColumn.name, ...query.fields]);
  if (header.hasIdColumn) colSet.add("id");
  for (const f of collectFilterFields(query.filter)) colSet.add(f);
  for (const o of query.orderBy ?? []) colSet.add(o.field);
  return [...colSet];
}

function canEarlyStopQuery(query: HonuaQuery): boolean {
  return (
    query.limit !== undefined &&
    !query.filter &&
    !query.where &&
    !query.orderBy?.length &&
    !query.intersects &&
    !query.within &&
    !query.contains
  );
}

function pruneRowGroups(
  rowGroups: readonly ParquetRowGroupMeta[],
  header: Pick<LoadedHeader, "geometryColumn" | "coveringKeys">,
  bbox?: BBox,
): { readonly candidates: RowRange[]; readonly pruned: number } {
  const candidates: RowRange[] = [];
  let rowOffset = 0;
  let pruned = 0;
  for (const rg of rowGroups) {
    const count = Number(rg.num_rows);
    const rgBBox = bbox ? extractRowGroupBBox(rg, header.geometryColumn.name, header.coveringKeys) : undefined;
    if (bbox && rgBBox && !bboxesIntersect(bbox, rgBBox)) pruned += 1;
    else if (count > 0) candidates.push({ rowStart: rowOffset, rowEnd: rowOffset + count });
    rowOffset += count;
  }
  return { candidates, pruned };
}

/** Where the rows are, as far as the footer tells. */
function declaredArea({ metadata, fileMeta, geometryColumn, coveringKeys }: LoadedHeader): BBox | undefined {
  if (metadata.bbox) return metadata.bbox;
  const parts = (fileMeta.row_groups ?? []).map((part) => extractRowGroupBBox(part, geometryColumn.name, coveringKeys));
  return parts.reduce<BBox | undefined>((area, part) => unionBBox(area ?? null, part ?? null) ?? undefined, undefined);
}

function coalesceRowRanges(ranges: readonly RowRange[]): RowRange[] {
  const coalesced: RowRange[] = [];
  for (const c of ranges) {
    const prev = coalesced[coalesced.length - 1];
    if (prev && prev.rowEnd === c.rowStart) prev.rowEnd = c.rowEnd;
    else coalesced.push({ ...c });
  }
  return coalesced;
}

async function readEarlyStopRows<P extends Record<string, unknown>>(
  header: LoadedHeader,
  candidates: readonly RowRange[],
  opts: {
    readonly file: ArrayBuffer | ParquetAsyncBuffer;
    readonly query: HonuaQuery;
    readonly target: number;
    readonly projectedCols?: string[];
  },
): Promise<{ readonly features: Feature<Geometry | null, P>[]; readonly stoppedEarlyWithMore: boolean }> {
  const features: Feature<Geometry | null, P>[] = [];
  if (opts.target <= 0) return { features, stoppedEarlyWithMore: candidates.length > 0 };
  let matched = 0;
  for (let i = 0; i < candidates.length; i += 1) {
    const r = candidates[i];
    const rows = await readParquetRows(header.hyparquet, {
      file: opts.file,
      metadata: header.fileMeta,
      rowStart: r.rowStart,
      rowEnd: r.rowEnd,
      columns: opts.projectedCols,
    });
    const decoded = decodeRows<P>(rows, header.geometryColumn, r.rowStart);
    for (const feat of decoded) features.push(feat);
    if (opts.query.bbox) {
      for (const f of decoded) {
        const fb = computeFeaturesBBox([f]);
        if (fb && bboxesIntersect(fb, opts.query.bbox)) matched += 1;
      }
    } else {
      matched += decoded.length;
    }
    if (matched >= opts.target) return { features, stoppedEarlyWithMore: i < candidates.length - 1 };
  }
  return { features, stoppedEarlyWithMore: false };
}

async function readCoalescedRows<P extends Record<string, unknown>>(
  header: LoadedHeader,
  candidates: readonly RowRange[],
  opts: { readonly file: ArrayBuffer | ParquetAsyncBuffer; readonly projectedCols?: string[] },
): Promise<Feature<Geometry | null, P>[]> {
  const out: Feature<Geometry | null, P>[] = [];
  for (const r of coalesceRowRanges(candidates)) {
    const rows = await readParquetRows(header.hyparquet, {
      file: opts.file,
      metadata: header.fileMeta,
      rowStart: r.rowStart,
      rowEnd: r.rowEnd,
      columns: opts.projectedCols,
    });
    for (const feat of decodeRows<P>(rows, header.geometryColumn, r.rowStart)) out.push(feat);
  }
  return out;
}

async function loadRowGroupFeatures<P extends Record<string, unknown>>(
  header: LoadedHeader,
  query: HonuaQuery,
  opts: {
    readonly file: ArrayBuffer | ParquetAsyncBuffer;
    readonly projectedCols?: string[];
    readonly pushdown: string[];
  },
): Promise<{
  readonly features?: Feature<Geometry | null, P>[];
  readonly stoppedEarlyWithMore: boolean;
  readonly prunedAll?: boolean;
}> {
  const rowGroups = header.fileMeta.row_groups;
  const canEarlyStop = canEarlyStopQuery(query);
  if (!rowGroups?.length || (!query.bbox && !canEarlyStop)) return { stoppedEarlyWithMore: false };
  const { candidates, pruned } = pruneRowGroups(rowGroups, header, query.bbox);
  if (pruned > 0) {
    opts.pushdown.push("bbox-row-group-prune");
    if (header.metadata.geoparquet?.coveringColumn) opts.pushdown.push("bbox-covering");
    if (!candidates.length) return { features: [], stoppedEarlyWithMore: false, prunedAll: true };
  }
  if (canEarlyStop) {
    const target = (query.offset ?? 0) + query.limit!;
    return readEarlyStopRows<P>(header, candidates, {
      file: opts.file,
      query,
      target,
      projectedCols: opts.projectedCols,
    });
  }
  if (pruned > 0) {
    const features = await readCoalescedRows<P>(header, candidates, {
      file: opts.file,
      projectedCols: opts.projectedCols,
    });
    return { features, stoppedEarlyWithMore: false };
  }
  return { stoppedEarlyWithMore: false };
}

function finalizeGeoParquetQuery<P extends Record<string, unknown>>(
  sourceFeatures: readonly Feature<Geometry | null, P>[],
  query: HonuaQuery,
  { stoppedEarly, ...meta }: Parameters<typeof makeQueryResult>[0] & { readonly stoppedEarly: boolean },
): QueryResult<P> {
  const applied = applyQueryInMemory(sourceFeatures, query);
  const truncated =
    applied.truncated || (stoppedEarly && query.limit !== undefined && applied.features.length >= query.limit);
  const nextOffset =
    applied.nextOffset ?? (truncated && query.limit !== undefined ? (query.offset ?? 0) + query.limit : undefined);
  return makeQueryResult(meta, { features: applied.features, truncated, nextOffset });
}

export function createGeoParquetSource<P extends Record<string, unknown> = Record<string, unknown>>(
  url: string,
  transport: HttpTransport,
  options: OpenOptions = {},
): HonuaSource<P> {
  const id =
    options.id ??
    (url
      .split("/")
      .pop()
      ?.replace(/\.[^.]+$/, "") ||
      "geoparquet");

  let cachedHeader: LoadedHeader | undefined;
  let cachedFeatures: Feature<Geometry | null, P>[] | undefined;

  async function refreshHeader(signal?: AbortSignal): Promise<LoadedHeader> {
    const loaded = await loadGeoParquetHeader({ id, url, transport, options, signal: signal ?? options.signal });
    cachedHeader = loaded;
    cachedFeatures = undefined;
    return loaded;
  }

  async function getHeader(signal?: AbortSignal): Promise<LoadedHeader> {
    if (cachedHeader) return cachedHeader;
    const loaded = await loadGeoParquetHeader({ id, url, transport, options, signal: signal ?? options.signal });
    cachedHeader = loaded;
    return loaded;
  }

  const requireArea = (query: HonuaQuery, { crs }: LoadedHeader, locate: () => BBox | null | undefined) =>
    requireAreaInRowUnits(query, { protocol: "geoparquet", id }, { crs, locate });

  /** The header of the file, once the file can answer in the coordinate system of the query. */
  async function headerFor(query: HonuaQuery = {}, signal?: AbortSignal): Promise<LoadedHeader> {
    const header = await getHeader(signal);
    requireRowsCrs(query, { protocol: "geoparquet", id }, header.crs);
    requireArea(query, header, () => declaredArea(header));
    return header;
  }

  async function readAllFeatures(opts: {
    readonly header: LoadedHeader;
    readonly file: ArrayBuffer | ParquetAsyncBuffer;
    readonly projectedCols?: string[];
  }): Promise<Feature<Geometry | null, P>[]> {
    const rows = await readParquetRows(opts.header.hyparquet, {
      file: opts.file,
      metadata: opts.header.fileMeta,
      columns: opts.projectedCols,
    });
    const decoded = decodeRows<P>(rows, opts.header.geometryColumn, 0);
    if (!opts.projectedCols) {
      cachedFeatures = decoded;
      if (!opts.header.metadata.bbox && cachedHeader === opts.header) {
        cachedHeader = {
          ...opts.header,
          metadata: {
            ...opts.header.metadata,
            bbox: computeFeaturesBBox(decoded) ?? undefined,
            featureCount: decoded.length,
          },
        };
      }
    }
    return decoded;
  }

  return {
    id,
    protocol: "geoparquet",
    url,

    async inspect(opts) {
      const header = opts?.refresh ? await refreshHeader(opts.signal) : await getHeader(opts?.signal);
      return header.metadata;
    },

    async query(requested: HonuaQuery = {}, opts?: { readonly signal?: AbortSignal }): Promise<QueryResult<P>> {
      requirePageBounds(requested);
      const start = performance.now();
      const opSignal = opts?.signal ?? options.signal;
      const header = await headerFor(requested, opSignal);
      const query = timeAsFilter(requested, { id, protocol: "geoparquet", fields: header.metadata.fields });
      const pushdown = [...(header.ranged ? ["http-range"] : [])];
      const meta = {
        sourceId: id,
        protocol: "geoparquet" as const,
        start,
        pushdown,
        crs: header.crs,
      };
      if (query.bbox && header.metadata.bbox && !bboxesIntersect(query.bbox, header.metadata.bbox)) {
        pushdown.push("bbox-metadata-prune");
        return makeQueryResult(meta, NO_ROWS);
      }
      const projectedCols = computeProjectedColumns(header, query);
      let sourceFeatures = cachedFeatures;
      let stoppedEarlyWithMore = false;
      if (!sourceFeatures) {
        const file = bindRangeSignal(header.source, opSignal);
        const rgRes = await loadRowGroupFeatures<P>(header, query, { file, projectedCols, pushdown });
        if (rgRes.prunedAll) return makeQueryResult(meta, NO_ROWS);
        const rows = rgRes.features ?? (await readAllFeatures({ header, file, projectedCols }));
        sourceFeatures = rows;
        stoppedEarlyWithMore = rgRes.stoppedEarlyWithMore;
        requireArea(query, header, () => computeFeaturesBBox(rows));
      }
      if (header.metadata.geoparquet?.coveringColumn && !pushdown.includes("bbox-covering")) {
        pushdown.push("bbox-covering");
      }
      return finalizeGeoParquetQuery(sourceFeatures, query, { ...meta, stoppedEarly: stoppedEarlyWithMore });
    },

    async count(query, opts) {
      if (matchesEveryRow(query ?? {})) {
        const total = statNum((await headerFor(query, opts?.signal)).fileMeta.num_rows);
        if (total !== undefined) return total;
      }
      return (await this.query(everyMatch(query), opts)).features.length;
    },

    async extent(query, opts) {
      if (matchesEveryRow(query ?? {})) {
        const { bbox } = (await headerFor(query, opts?.signal)).metadata;
        if (bbox) return bbox;
      }
      return computeFeaturesBBox((await this.query(everyMatch(query), opts)).features);
    },

    stream() {
      throw new HonuaCapabilityNotSupportedError("stream", "geoparquet", id);
    },

    async applyEdits() {
      throw new HonuaCapabilityNotSupportedError("edit", "geoparquet", id);
    },
  };
}
