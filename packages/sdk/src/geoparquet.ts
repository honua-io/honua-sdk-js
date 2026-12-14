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

async function openParquetFile(
  url: string,
  transport: HttpTransport,
  headers: Readonly<Record<string, string>> | undefined,
  getSignal: () => AbortSignal | undefined,
): Promise<{ readonly file: ArrayBuffer | ParquetAsyncBuffer; readonly ranged: boolean }> {
  const signal = getSignal();
  const makeBuf = (byteLength: number): ParquetAsyncBuffer => ({
    byteLength,
    async slice(start: number, end?: number): Promise<ArrayBuffer> {
      const s = Math.max(0, Math.floor(start));
      const e = Math.min(byteLength, Math.floor(end ?? byteLength));
      if (e <= s) return new ArrayBuffer(0);
      const res = await transport.request(url, {
        headers: { ...headers, Range: `bytes=${s}-${e - 1}` },
        signal: getSignal(),
      });
      const buf = await res.arrayBuffer();
      return res.status === 206 ? buf : buf.slice(s, e);
    },
  });
  try {
    const head = await transport.request(url, { method: "HEAD", headers, signal, retries: 0 });
    const len = Number(head.headers.get("content-length"));
    if (len > 0 && Number.isFinite(len) && /\bbytes\b/i.test(head.headers.get("accept-ranges") ?? "")) {
      return { file: makeBuf(len), ranged: true };
    }
  } catch {
    // HEAD unsupported; try Range probe.
  }
  try {
    const probe = await transport.request(url, { headers: { ...headers, Range: "bytes=0-0" }, signal, retries: 0 });
    if (probe.status === 206) {
      const len = Number(CONTENT_RANGE_TOTAL_RE.exec((probe.headers.get("content-range") ?? "").trim())?.[1]);
      if (len > 0 && Number.isFinite(len)) return { file: makeBuf(len), ranged: true };
    } else if (probe.status === 200) {
      return { file: await probe.arrayBuffer(), ranged: false };
    }
  } catch {
    // Range rejected; fall back to full GET.
  }
  return { file: await (await transport.request(url, { headers, signal })).arrayBuffer(), ranged: false };
}

function collectFilterFields(expr: FilterExpr | undefined, out: Set<string>): void {
  if (!expr) return;
  if ("field" in expr) out.add(expr.field);
  else if (expr.op === "not") collectFilterFields(expr.expr, out);
  else for (const child of expr.exprs) collectFilterFields(child, out);
}

function readParquetRows(
  hyparquet: HyparquetDriver,
  file: ArrayBuffer | ParquetAsyncBuffer,
  metadata: ParquetFileMeta,
  rowStart?: number,
  rowEnd?: number,
  columns?: readonly string[],
): Promise<Record<string, unknown>[]> {
  const baseOpts = {
    file,
    metadata,
    ...(rowStart !== undefined ? { rowStart } : {}),
    ...(rowEnd !== undefined ? { rowEnd } : {}),
    ...(columns?.length ? { columns: [...columns] } : {}),
  };
  if (typeof hyparquet.parquetReadObjects === "function") {
    return hyparquet.parquetReadObjects(baseOpts);
  }
  return new Promise((resolve, reject) => {
    hyparquet
      .parquetRead({
        ...baseOpts,
        rowFormat: "object",
        onComplete: resolve,
      })
      .catch(reject);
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

  interface LoadedHeader {
    readonly hyparquet: HyparquetDriver;
    readonly file: ArrayBuffer | ParquetAsyncBuffer;
    readonly ranged: boolean;
    readonly fileMeta: ParquetFileMeta;
    readonly geomCol: string;
    readonly coveringKeys?: CoveringKeys;
    metadata: SourceMetadata;
  }

  let cachedHeader: LoadedHeader | undefined;
  let cachedFeatures: Feature<Geometry, P>[] | undefined;
  let activeSignal: AbortSignal | undefined = options.signal;

  const makeResult = (
    features: Feature<Geometry, P>[],
    start: number,
    pushdown: string[],
    truncated = false,
    nextOffset?: number,
  ): QueryResult<P> => ({
    type: "FeatureCollection",
    features,
    truncated,
    ...(nextOffset !== undefined ? { nextOffset } : {}),
    receipt: {
      sourceId: id,
      protocol: "geoparquet",
      durationMs: Math.round(performance.now() - start),
      featureCount: features.length,
      truncated,
      pushdown,
      timestamp: new Date().toISOString(),
    },
  });

  async function ensureHeader(signal?: AbortSignal, refresh = false): Promise<LoadedHeader> {
    activeSignal = signal ?? options.signal;
    if (!refresh && cachedHeader) return cachedHeader;

    const hyparquetPkg = "hyparquet";
    const hyparquet = (options.driver ??
      (await import(/* @vite-ignore */ hyparquetPkg).catch(() => null))) as HyparquetDriver | null;
    if (!hyparquet) {
      throw new HonuaCapabilityNotSupportedError(
        "geoparquet-decode (install optional peer `hyparquet`)",
        "geoparquet",
        id,
      );
    }

    const { file, ranged } = await openParquetFile(url, transport, options.headers, () => activeSignal);
    const fileMeta =
      file instanceof ArrayBuffer
        ? hyparquet.parquetMetadata(file)
        : hyparquet.parquetMetadataAsync
          ? await hyparquet.parquetMetadataAsync(file)
          : hyparquet.parquetMetadata(await file.slice(Math.max(0, file.byteLength - 524_288), file.byteLength));

    const kv = (fileMeta.key_value_metadata ?? []).find((m) => m.key === "geo");
    const schemaCols: ParquetColumnSchema[] = (fileMeta.schema ?? [])
      .filter(
        (
          s,
        ): s is { readonly name: string; readonly type?: string; readonly logical_type?: { readonly type?: string } } =>
          Boolean(s.name),
      )
      .map((s) => ({ name: s.name, type: s.logical_type?.type ?? s.type ?? "UNKNOWN" }));

    const geoMeta = kv?.value ? parseGeoParquetMetadata(kv.value, schemaCols) : undefined;
    const geomCol = geoMeta?.primaryColumn ?? "geometry";
    const coveringKeys = geoMeta ? extractCoveringKeys(geoMeta.columns[geomCol]?.covering) : undefined;
    const fields: SourceField[] = schemaCols
      .filter((c) => c.name !== geomCol)
      .map((c) => ({
        name: c.name,
        type: /INT|FLOAT|DOUBLE|DECIMAL/i.test(c.type)
          ? "number"
          : /BOOL/i.test(c.type)
            ? "boolean"
            : /DATE|TIME/i.test(c.type)
              ? "date"
              : "string",
      }));

    const numRows = statNum(fileMeta.num_rows);
    const metadata: SourceMetadata = {
      id,
      protocol: "geoparquet",
      url,
      crs: geoMeta?.crs ?? "OGC:CRS84",
      bbox: geoMeta?.bbox,
      featureCount: numRows,
      fields,
      geoparquet: geoMeta,
      capabilities: {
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
      },
    };

    cachedHeader = { hyparquet, file, ranged, fileMeta, geomCol, coveringKeys, metadata };
    if (refresh) cachedFeatures = undefined;
    return cachedHeader;
  }

  function decodeRows(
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

  return {
    id,
    protocol: "geoparquet",
    url,

    async inspect(opts) {
      return (await ensureHeader(opts?.signal, opts?.refresh)).metadata;
    },

    async query(query: HonuaQuery = {}, opts?: { readonly signal?: AbortSignal }): Promise<QueryResult<P>> {
      const start = performance.now();
      const header = await ensureHeader(opts?.signal);
      const { hyparquet, file, ranged, fileMeta, geomCol, coveringKeys, metadata } = header;
      const pushdown = [...(ranged ? ["http-range"] : [])];
      if (query.bbox && metadata.bbox && !bboxesIntersect(query.bbox, metadata.bbox)) {
        return makeResult([], start, [...pushdown, "bbox-metadata-prune"]);
      }

      let projectedCols: string[] | undefined;
      if (query.fields?.length && !query.where) {
        const colSet = new Set<string>([geomCol, ...query.fields]);
        collectFilterFields(query.filter, colSet);
        for (const o of query.orderBy ?? []) colSet.add(o.field);
        projectedCols = [...colSet];
      }

      const canEarlyStop =
        query.limit !== undefined &&
        !query.filter &&
        !query.where &&
        !query.orderBy?.length &&
        !query.intersects &&
        !query.within &&
        !query.contains;
      const earlyTarget = canEarlyStop ? (query.offset ?? 0) + query.limit! : undefined;

      let sourceFeatures = cachedFeatures;
      let stoppedEarlyWithMore = false;
      const rowGroups = fileMeta.row_groups;
      if (rowGroups?.length && !sourceFeatures && (query.bbox || canEarlyStop)) {
        const candidates: Array<{ rowStart: number; rowEnd: number }> = [];
        let rowOffset = 0;
        let pruned = 0;
        for (const rg of rowGroups) {
          const count = Number(rg.num_rows);
          const rgBBox = query.bbox ? extractRowGroupBBox(rg, geomCol, coveringKeys) : undefined;
          if (query.bbox && rgBBox && !bboxesIntersect(query.bbox, rgBBox)) {
            pruned += 1;
          } else if (count > 0) {
            candidates.push({ rowStart: rowOffset, rowEnd: rowOffset + count });
          }
          rowOffset += count;
        }
        if (pruned > 0) {
          pushdown.push("bbox-row-group-prune");
          if (metadata.geoparquet?.coveringColumn) pushdown.push("bbox-covering");
          if (!candidates.length) return makeResult([], start, pushdown);
        }
        if (canEarlyStop) {
          sourceFeatures = [];
          let matched = 0;
          if (earlyTarget! > 0) {
            for (let i = 0; i < candidates.length; i += 1) {
              const r = candidates[i];
              const decoded = decodeRows(
                await readParquetRows(hyparquet, file, fileMeta, r.rowStart, r.rowEnd, projectedCols),
                geomCol,
                r.rowStart,
              );
              sourceFeatures.push(...decoded);
              if (query.bbox) {
                for (const f of decoded) {
                  const fb = computeFeaturesBBox([f]);
                  if (fb && bboxesIntersect(fb, query.bbox)) matched += 1;
                }
              } else {
                matched += decoded.length;
              }
              if (matched >= earlyTarget!) {
                stoppedEarlyWithMore = i < candidates.length - 1;
                break;
              }
            }
          } else {
            stoppedEarlyWithMore = candidates.length > 0;
          }
        } else if (pruned > 0) {
          const coalesced: Array<{ rowStart: number; rowEnd: number }> = [];
          for (const c of candidates) {
            const prev = coalesced[coalesced.length - 1];
            if (prev && prev.rowEnd === c.rowStart) prev.rowEnd = c.rowEnd;
            else coalesced.push({ ...c });
          }
          sourceFeatures = [];
          for (const r of coalesced) {
            sourceFeatures.push(
              ...decodeRows(
                await readParquetRows(hyparquet, file, fileMeta, r.rowStart, r.rowEnd, projectedCols),
                geomCol,
                r.rowStart,
              ),
            );
          }
        }
      }

      if (!sourceFeatures) {
        const decoded = decodeRows(
          await readParquetRows(hyparquet, file, fileMeta, undefined, undefined, projectedCols),
          geomCol,
          0,
        );
        sourceFeatures = decoded;
        if (!projectedCols) {
          cachedFeatures = decoded;
          if (!metadata.bbox) {
            header.metadata = {
              ...metadata,
              bbox: computeFeaturesBBox(decoded) ?? undefined,
              featureCount: decoded.length,
            };
          }
        }
      }

      if (metadata.geoparquet?.coveringColumn && !pushdown.includes("bbox-covering")) pushdown.push("bbox-covering");
      const applied = applyQueryInMemory(sourceFeatures, query);
      const truncated =
        applied.truncated ||
        (stoppedEarlyWithMore && query.limit !== undefined && applied.features.length >= query.limit);
      const nextOffset =
        applied.nextOffset ?? (truncated && query.limit !== undefined ? (query.offset ?? 0) + query.limit : undefined);
      return makeResult(applied.features, start, pushdown, truncated, nextOffset);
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
        const header = await ensureHeader(opts?.signal);
        const total = statNum(header.fileMeta.num_rows);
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
