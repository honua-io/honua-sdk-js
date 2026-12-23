import type { BBox, Feature, Geometry, Position } from "geojson";
import { HonuaCapabilityNotSupportedError, HonuaValidationError } from "./errors.js";
import { applyQueryInMemory, bboxesIntersect, computeFeaturesBBox } from "./filter.js";
import {
  type ParameterizedGeometryType,
  type ParquetColumnSchema,
  asStringPath,
  getCoveringBBox,
  isPlainRecord,
  parseGeoParquetMetadata,
  parseParameterizedGeometryType,
  toBBox,
} from "./geoparquet-meta.js";
import type { HttpTransport } from "./http.js";
import type {
  FilterExpr,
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

const CONTENT_RANGE_TOTAL_RE = /^bytes\s+\d+-\d+\/(\d+)$/i;

/** Minimal zero-dependency WKB (ISO/OGC & EWKB) decoder for Point/LineString/Polygon/Multi* geometries. */
export function decodeWkb(bytes: Uint8Array): Geometry {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;

  function readGeometry(): Geometry {
    const littleEndian = view.getUint8(offset) === 1;
    offset += 1;
    let rawType = view.getUint32(offset, littleEndian);
    offset += 4;

    let hasZ = false;
    let hasM = false;
    if ((rawType & 0x80000000) !== 0) hasZ = true;
    if ((rawType & 0x40000000) !== 0) hasM = true;
    const hasSrid = (rawType & 0x20000000) !== 0;
    rawType &= 0x0fffffff;
    if (hasSrid) offset += 4;

    const geomType = rawType % 1000;
    const dimTag = Math.floor(rawType / 1000);
    if (dimTag === 1 || dimTag === 3) hasZ = true;
    if (dimTag === 2 || dimTag === 3) hasM = true;

    const u32 = (): number => {
      const v = view.getUint32(offset, littleEndian);
      offset += 4;
      return v;
    };
    const f64 = (): number => {
      const v = view.getFloat64(offset, littleEndian);
      offset += 8;
      return v;
    };
    const readPoint = (): Position => {
      const x = f64();
      const y = f64();
      const z = hasZ ? f64() : undefined;
      if (hasM) offset += 8;
      return z !== undefined ? [x, y, z] : [x, y];
    };
    const readMany = <T>(fn: () => T): T[] => {
      const n = u32();
      const out: T[] = [];
      for (let i = 0; i < n; i += 1) out.push(fn());
      return out;
    };
    const readRing = (): Position[] => readMany(readPoint);

    switch (geomType) {
      case 1:
        return { type: "Point", coordinates: readPoint() };
      case 2:
        return { type: "LineString", coordinates: readRing() };
      case 3:
        return { type: "Polygon", coordinates: readMany(readRing) };
      case 4:
        return {
          type: "MultiPoint",
          coordinates: readMany(readGeometry).flatMap((g) => (g.type === "Point" ? [g.coordinates] : [])),
        };
      case 5:
        return {
          type: "MultiLineString",
          coordinates: readMany(readGeometry).flatMap((g) => (g.type === "LineString" ? [g.coordinates] : [])),
        };
      case 6:
        return {
          type: "MultiPolygon",
          coordinates: readMany(readGeometry).flatMap((g) => (g.type === "Polygon" ? [g.coordinates] : [])),
        };
      case 7:
        return { type: "GeometryCollection", geometries: readMany(readGeometry) };
      default:
        throw new HonuaValidationError(`Unsupported WKB geometry type: ${geomType}`);
    }
  }

  return readGeometry();
}

function rowToFeature<P extends Record<string, unknown>>(
  row: Record<string, unknown>,
  geomCol: string,
  index: number,
): Feature<Geometry, P> | null {
  const rawGeom = row[geomCol];
  let geometry: Geometry | null = null;
  if (rawGeom instanceof Uint8Array) {
    geometry = decodeWkb(rawGeom);
  } else if (ArrayBuffer.isView(rawGeom)) {
    geometry = decodeWkb(new Uint8Array(rawGeom.buffer, rawGeom.byteOffset, rawGeom.byteLength));
  } else if (rawGeom instanceof ArrayBuffer) {
    geometry = decodeWkb(new Uint8Array(rawGeom));
  } else if (isPlainRecord(rawGeom) && typeof rawGeom.type === "string") {
    geometry = rawGeom as unknown as Geometry;
  }
  if (!geometry) return null;

  const props: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (k !== geomCol) props[k] = v;
  }
  const id = typeof props.id === "string" || typeof props.id === "number" ? props.id : index;
  return { type: "Feature", id, geometry, properties: props as P };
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
  readonly schema?: readonly {
    readonly name?: string;
    readonly type?: string;
    readonly logical_type?: { readonly type?: string };
  }[];
  readonly key_value_metadata?: readonly { readonly key: string; readonly value?: string }[];
  readonly row_groups?: readonly ParquetRowGroupMeta[];
}

interface HyparquetDriver {
  parquetMetadata(buffer: ArrayBuffer | Uint8Array): ParquetFileMeta;
  parquetMetadataAsync?(file: ParquetAsyncBuffer): Promise<ParquetFileMeta>;
  parquetReadObjects?(options: {
    file: ArrayBuffer | ParquetAsyncBuffer;
    metadata?: ParquetFileMeta;
    columns?: readonly string[];
    rowStart?: number;
    rowEnd?: number;
  }): Promise<Record<string, unknown>[]>;
  parquetRead(options: {
    file: ArrayBuffer | ParquetAsyncBuffer;
    metadata?: ParquetFileMeta;
    columns?: readonly string[];
    rowStart?: number;
    rowEnd?: number;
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
      return transport.request(url, { headers: range, signal }, async (response) => {
        const bytes = await response.arrayBuffer();
        return response.status === 206 ? bytes : bytes.slice(s, e);
      });
    },
  };
}

async function openParquetFile(
  url: string,
  transport: HttpTransport,
  opts: {
    readonly headers?: Readonly<Record<string, string>>;
    readonly signal?: AbortSignal;
  },
): Promise<{ readonly source: ParquetFileSource; readonly ranged: boolean }> {
  const { headers, signal } = opts;
  try {
    const head = await transport.request(url, { method: "HEAD", headers, signal, retries: 0 });
    const len = Number(head.headers.get("content-length"));
    if (len > 0 && Number.isFinite(len) && /\bbytes\b/i.test(head.headers.get("accept-ranges") ?? "")) {
      return { source: createRangeFetcher(url, transport, { byteLength: len, headers }), ranged: true };
    }
  } catch (err) {
    if (signal?.aborted) throw err;
    // HEAD unsupported; try Range probe.
  }
  try {
    const range = { ...headers, Range: "bytes=0-0" };
    const probe = await transport.request(url, { headers: range, signal, retries: 0 }, async (response) => ({
      status: response.status,
      contentRange: response.headers.get("content-range") ?? "",
      buffer: await response.arrayBuffer(),
    }));
    if (probe.status === 206) {
      const len = Number(CONTENT_RANGE_TOTAL_RE.exec(probe.contentRange.trim())?.[1]);
      if (len > 0 && Number.isFinite(len)) {
        return { source: createRangeFetcher(url, transport, { byteLength: len, headers }), ranged: true };
      }
    } else if (probe.status === 200) {
      return { source: { kind: "buffer", buffer: probe.buffer }, ranged: false };
    }
  } catch (err) {
    if (signal?.aborted) throw err;
    // Range rejected; fall back to full GET.
  }
  const buffer = await transport.request(url, { headers, signal }, (response) => response.arrayBuffer());
  return { source: { kind: "buffer", buffer }, ranged: false };
}

function collectFilterFields(expr: FilterExpr | undefined): string[] {
  if (!expr) return [];
  if ("field" in expr) return [expr.field];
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

function readParquetRows(hyparquet: HyparquetDriver, req: ParquetReadRequest): Promise<Record<string, unknown>[]> {
  const baseOpts = {
    file: req.file,
    metadata: req.metadata,
    ...(req.rowStart !== undefined ? { rowStart: req.rowStart } : {}),
    ...(req.rowEnd !== undefined ? { rowEnd: req.rowEnd } : {}),
    ...(req.columns?.length ? { columns: [...req.columns] } : {}),
  };
  if (typeof hyparquet.parquetReadObjects === "function") {
    return hyparquet.parquetReadObjects(baseOpts);
  }
  return new Promise((resolve, reject) => {
    hyparquet.parquetRead({ ...baseOpts, rowFormat: "object", onComplete: resolve }).catch(reject);
  });
}

interface LoadedHeader {
  readonly hyparquet: HyparquetDriver;
  readonly source: ParquetFileSource;
  readonly ranged: boolean;
  readonly fileMeta: ParquetFileMeta;
  readonly geomCol: string;
  readonly hasIdColumn: boolean;
  readonly coveringKeys?: CoveringKeys;
  metadata: SourceMetadata;
}

interface RowRange {
  rowStart: number;
  rowEnd: number;
}

function decodeRows<P extends Record<string, unknown>>(
  rows: readonly Record<string, unknown>[],
  geomCol: string,
  offset: number,
): Feature<Geometry, P>[] {
  const out: Feature<Geometry, P>[] = [];
  for (let i = 0; i < rows.length; i += 1) {
    const f = rowToFeature<P>(rows[i], geomCol, offset + i);
    if (f) out.push(f);
  }
  return out;
}

function buildGeoParquetResult<P extends Record<string, unknown>>(input: {
  readonly sourceId: string;
  readonly features: Feature<Geometry | null, P>[];
  readonly start: number;
  readonly pushdown: string[];
  readonly truncated?: boolean;
  readonly nextOffset?: number;
}): QueryResult<P> {
  const truncated = input.truncated ?? false;
  return {
    type: "FeatureCollection",
    features: input.features,
    truncated,
    ...(input.nextOffset !== undefined ? { nextOffset: input.nextOffset } : {}),
    receipt: {
      sourceId: input.sourceId,
      protocol: "geoparquet",
      durationMs: Math.round(performance.now() - input.start),
      featureCount: input.features.length,
      truncated,
      pushdown: input.pushdown,
      timestamp: new Date().toISOString(),
    },
  };
}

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

function buildGeoParquetHeaderMeta(
  id: string,
  url: string,
  fileMeta: ParquetFileMeta,
): {
  readonly geomCol: string;
  readonly hasIdColumn: boolean;
  readonly coveringKeys?: CoveringKeys;
  readonly metadata: SourceMetadata;
} {
  const kv = (fileMeta.key_value_metadata ?? []).find((m) => m.key === "geo");
  const schemaCols: ParquetColumnSchema[] = (fileMeta.schema ?? [])
    .filter(
      (s): s is { readonly name: string; readonly type?: string; readonly logical_type?: { readonly type?: string } } =>
        Boolean(s.name),
    )
    .map((s) => ({ name: s.name, type: s.logical_type?.type ?? s.type ?? "UNKNOWN" }));
  const geoMeta = kv?.value ? parseGeoParquetMetadata(kv.value, schemaCols) : undefined;
  const geomCol = geoMeta?.primaryColumn ?? "geometry";
  const hasIdColumn = schemaCols.some((c) => c.name === "id");
  const coveringKeys = geoMeta ? extractCoveringKeys(geoMeta.columns[geomCol]?.covering) : undefined;
  const fields: SourceField[] = schemaCols
    .filter((c) => c.name !== geomCol)
    .map((c) => ({ name: c.name, type: mapParquetFieldType(c.type) }));
  const metadata: SourceMetadata = {
    id,
    protocol: "geoparquet",
    url,
    crs: geoMeta?.crs ?? "OGC:CRS84",
    bbox: geoMeta?.bbox,
    featureCount: statNum(fileMeta.num_rows),
    fields,
    geoparquet: geoMeta,
    capabilities: { ...GEOPARQUET_CAPS },
  };
  return { geomCol, hasIdColumn, coveringKeys, metadata };
}

async function loadGeoParquetHeader(ctx: {
  readonly id: string;
  readonly url: string;
  readonly transport: HttpTransport;
  readonly options: OpenOptions;
  readonly signal?: AbortSignal;
}): Promise<LoadedHeader> {
  const hyparquetPkg = "hyparquet";
  const hyparquet = (ctx.options.driver ??
    (await import(/* @vite-ignore */ hyparquetPkg).catch(() => null))) as HyparquetDriver | null;
  if (!hyparquet) {
    throw new HonuaCapabilityNotSupportedError(
      "geoparquet-decode (install optional peer `hyparquet`)",
      "geoparquet",
      ctx.id,
    );
  }
  const { source, ranged } = await openParquetFile(ctx.url, ctx.transport, {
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
  const colSet = new Set<string>([header.geomCol, ...query.fields]);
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
  header: Pick<LoadedHeader, "geomCol" | "coveringKeys">,
  bbox?: BBox,
): { readonly candidates: RowRange[]; readonly pruned: number } {
  const candidates: RowRange[] = [];
  let rowOffset = 0;
  let pruned = 0;
  for (const rg of rowGroups) {
    const count = Number(rg.num_rows);
    const rgBBox = bbox ? extractRowGroupBBox(rg, header.geomCol, header.coveringKeys) : undefined;
    if (bbox && rgBBox && !bboxesIntersect(bbox, rgBBox)) pruned += 1;
    else if (count > 0) candidates.push({ rowStart: rowOffset, rowEnd: rowOffset + count });
    rowOffset += count;
  }
  return { candidates, pruned };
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
): Promise<{ readonly features: Feature<Geometry, P>[]; readonly stoppedEarlyWithMore: boolean }> {
  const features: Feature<Geometry, P>[] = [];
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
    const decoded = decodeRows<P>(rows, header.geomCol, r.rowStart);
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
): Promise<Feature<Geometry, P>[]> {
  const out: Feature<Geometry, P>[] = [];
  for (const r of coalesceRowRanges(candidates)) {
    const rows = await readParquetRows(header.hyparquet, {
      file: opts.file,
      metadata: header.fileMeta,
      rowStart: r.rowStart,
      rowEnd: r.rowEnd,
      columns: opts.projectedCols,
    });
    for (const feat of decodeRows<P>(rows, header.geomCol, r.rowStart)) out.push(feat);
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
  readonly features?: Feature<Geometry, P>[];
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
  sourceFeatures: readonly Feature<Geometry, P>[],
  query: HonuaQuery,
  ctx: {
    readonly sourceId: string;
    readonly start: number;
    readonly pushdown: string[];
    readonly stoppedEarly: boolean;
  },
): QueryResult<P> {
  const applied = applyQueryInMemory(sourceFeatures, query);
  const truncated =
    applied.truncated || (ctx.stoppedEarly && query.limit !== undefined && applied.features.length >= query.limit);
  const nextOffset =
    applied.nextOffset ?? (truncated && query.limit !== undefined ? (query.offset ?? 0) + query.limit : undefined);
  return buildGeoParquetResult({
    sourceId: ctx.sourceId,
    features: applied.features,
    start: ctx.start,
    pushdown: ctx.pushdown,
    truncated,
    nextOffset,
  });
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
  let cachedFeatures: Feature<Geometry, P>[] | undefined;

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

  async function readAllFeatures(opts: {
    readonly header: LoadedHeader;
    readonly file: ArrayBuffer | ParquetAsyncBuffer;
    readonly projectedCols?: string[];
  }): Promise<Feature<Geometry, P>[]> {
    const rows = await readParquetRows(opts.header.hyparquet, {
      file: opts.file,
      metadata: opts.header.fileMeta,
      columns: opts.projectedCols,
    });
    const decoded = decodeRows<P>(rows, opts.header.geomCol, 0);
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

    async query(query: HonuaQuery = {}, opts?: { readonly signal?: AbortSignal }): Promise<QueryResult<P>> {
      const start = performance.now();
      const opSignal = opts?.signal ?? options.signal;
      const header = await getHeader(opSignal);
      const pushdown = [...(header.ranged ? ["http-range"] : [])];
      if (query.bbox && header.metadata.bbox && !bboxesIntersect(query.bbox, header.metadata.bbox)) {
        return buildGeoParquetResult({
          sourceId: id,
          features: [],
          start,
          pushdown: [...pushdown, "bbox-metadata-prune"],
        });
      }
      const projectedCols = computeProjectedColumns(header, query);
      let sourceFeatures = cachedFeatures;
      let stoppedEarlyWithMore = false;
      if (!sourceFeatures) {
        const file = bindRangeSignal(header.source, opSignal);
        const rgRes = await loadRowGroupFeatures<P>(header, query, { file, projectedCols, pushdown });
        if (rgRes.prunedAll) return buildGeoParquetResult({ sourceId: id, features: [], start, pushdown });
        sourceFeatures = rgRes.features ?? (await readAllFeatures({ header, file, projectedCols }));
        stoppedEarlyWithMore = rgRes.stoppedEarlyWithMore;
      }
      if (header.metadata.geoparquet?.coveringColumn && !pushdown.includes("bbox-covering")) {
        pushdown.push("bbox-covering");
      }
      return finalizeGeoParquetQuery(sourceFeatures, query, {
        sourceId: id,
        start,
        pushdown,
        stoppedEarly: stoppedEarlyWithMore,
      });
    },

    async count(query, opts) {
      if (
        !query?.filter &&
        !query?.where &&
        !query?.bbox &&
        !query?.intersects &&
        !query?.within &&
        !query?.contains &&
        !query?.time
      ) {
        const total = statNum((await getHeader(opts?.signal)).fileMeta.num_rows);
        if (total !== undefined) return total;
      }
      return (await this.query({ ...query, includeGeometry: false }, opts)).features.length;
    },

    async extent(query, opts) {
      if (!query?.filter && !query?.where) {
        const meta = await this.inspect({ signal: opts?.signal });
        if (meta.bbox) return meta.bbox;
      }
      return computeFeaturesBBox((await this.query(query, opts)).features);
    },

    stream() {
      throw new HonuaCapabilityNotSupportedError("stream", "geoparquet", id);
    },

    async applyEdits() {
      throw new HonuaCapabilityNotSupportedError("edit", "geoparquet", id);
    },
  };
}
