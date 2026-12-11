import type { BBox, Feature, Geometry, Position } from "geojson";
import { HonuaCapabilityNotSupportedError, HonuaValidationError } from "./errors.js";
import { applyQueryInMemory, bboxesIntersect, computeFeaturesBBox } from "./filter.js";
import type { HttpTransport } from "./http.js";
import type {
  GeoParquetColumnMetadata,
  GeoParquetMetadata,
  HonuaQuery,
  HonuaSource,
  OpenOptions,
  QueryResult,
  SourceField,
  SourceMetadata,
} from "./types.js";

const GEOPARQUET_1_0_ENCODINGS = new Set(["WKB"]);
const GEOPARQUET_1_1_ENCODINGS = new Set([
  "WKB",
  "point",
  "linestring",
  "polygon",
  "multipoint",
  "multilinestring",
  "multipolygon",
]);
const GEOPARQUET_1_0_KEYS = new Set(["encoding", "geometry_types", "crs", "edges", "orientation", "bbox", "epoch"]);
const GEOPARQUET_1_1_KEYS = new Set([...GEOPARQUET_1_0_KEYS, "covering"]);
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
  const trimmed = columnType.trim();
  const match = PARAMETERIZED_GEOM_RE.exec(trimmed);
  if (!match) return null;
  const base = match[1].toUpperCase() as "GEOMETRY" | "GEOGRAPHY";
  const rawParams = match[2]?.trim();
  if (!rawParams) {
    return { base };
  }
  const parts = rawParams
    .split(",")
    .map((p) => p.trim().replace(/^['"]|['"]$/g, ""))
    .filter((p) => p.length > 0);
  const crs = parts[0];
  const edges =
    parts[1]?.toLowerCase() === "spherical"
      ? "spherical"
      : parts[1]?.toLowerCase() === "planar"
        ? "planar"
        : base === "GEOGRAPHY"
          ? "spherical"
          : undefined;
  return { base, crs, edges, rawParams };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extractCrsString(crs: unknown): string | null {
  if (crs === undefined) return "OGC:CRS84";
  if (crs === null) return null;
  if (typeof crs === "string") {
    const trimmed = crs.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (isPlainRecord(crs)) {
    const id = crs.id;
    if (
      isPlainRecord(id) &&
      typeof id.authority === "string" &&
      (typeof id.code === "string" || typeof id.code === "number")
    ) {
      return `${id.authority}:${id.code}`;
    }
    if (typeof crs.name === "string" && crs.name.trim().length > 0) {
      return crs.name.trim();
    }
    return "PROJJSON";
  }
  return null;
}

function extractCoveringColumn(covering: unknown): string | undefined {
  if (!isPlainRecord(covering) || !isPlainRecord(covering.bbox)) return undefined;
  const bbox = covering.bbox;
  const xmin = bbox.xmin;
  if (Array.isArray(xmin) && typeof xmin[0] === "string" && xmin[0].length > 0) {
    return xmin[0];
  }
  return undefined;
}

function toBBox(raw: unknown): BBox | undefined {
  if (!Array.isArray(raw) || (raw.length !== 4 && raw.length !== 6)) return undefined;
  if (!raw.every((n) => typeof n === "number" && Number.isFinite(n))) return undefined;
  return raw.length === 4 ? [raw[0], raw[1], raw[2], raw[3]] : [raw[0], raw[1], raw[2], raw[3], raw[4], raw[5]];
}

/**
 * Parses and validates GeoParquet 1.0, 1.1, and 2.0 metadata JSON.
 *
 * GeoParquet 2.0 rules supported natively:
 * - String CRS identifiers (e.g. `"OGC:CRS84"`, `"EPSG:4326"`, WKT2) alongside PROJJSON objects and `null`
 * - Optional `encoding` and `geometry_types` (when Parquet native `GEOMETRY`/`GEOGRAPHY` carries them)
 * - Forward-compatible unknown 2.0 metadata keys at document or column level
 * - Parameterized physical column types (`GEOMETRY('OGC:CRS84')`, `GEOGRAPHY('OGC:CRS84', 'spherical')`)
 */
export function parseGeoParquetMetadata(
  raw: string | Readonly<Record<string, unknown>>,
  schemaColumns?: readonly ParquetColumnSchema[],
): GeoParquetMetadata {
  let doc: unknown = raw;
  if (typeof raw === "string") {
    try {
      doc = JSON.parse(raw);
    } catch (err) {
      throw new HonuaValidationError("Invalid GeoParquet metadata JSON", { cause: err });
    }
  }
  if (!isPlainRecord(doc)) {
    throw new HonuaValidationError("GeoParquet metadata must be a JSON object");
  }
  if (typeof doc.version !== "string") {
    throw new HonuaValidationError("GeoParquet metadata is missing string version");
  }
  const versionMatch = VERSION_RE.exec(doc.version.trim());
  if (!versionMatch) {
    throw new HonuaValidationError(`Unsupported GeoParquet version: "${doc.version}"`);
  }
  const major = Number(versionMatch[1]) as 1 | 2;
  const minor = Number(versionMatch[2]);

  if (typeof doc.primary_column !== "string" || doc.primary_column.trim() === "") {
    throw new HonuaValidationError("GeoParquet metadata is missing primary_column");
  }
  if (!isPlainRecord(doc.columns) || !Object.hasOwn(doc.columns, doc.primary_column)) {
    throw new HonuaValidationError(`GeoParquet primary_column "${doc.primary_column}" not found in columns`);
  }

  const schemaMap = new Map<string, ParquetColumnSchema>();
  if (schemaColumns) {
    for (const col of schemaColumns) schemaMap.set(col.name, col);
  }

  const columns: Record<string, GeoParquetColumnMetadata> = {};
  for (const [colName, colValue] of Object.entries(doc.columns)) {
    if (!isPlainRecord(colValue)) {
      throw new HonuaValidationError(`GeoParquet column "${colName}" metadata must be an object`);
    }

    if (major === 1) {
      const allowedKeys = minor === 0 ? GEOPARQUET_1_0_KEYS : GEOPARQUET_1_1_KEYS;
      const unknownKey = Object.keys(colValue).find((k) => !allowedKeys.has(k));
      if (unknownKey) {
        throw new HonuaValidationError(`Unknown GeoParquet 1.${minor} column key "${unknownKey}" on "${colName}"`);
      }
      const allowedEncodings = minor === 0 ? GEOPARQUET_1_0_ENCODINGS : GEOPARQUET_1_1_ENCODINGS;
      if (typeof colValue.encoding !== "string" || !allowedEncodings.has(colValue.encoding)) {
        throw new HonuaValidationError(`Invalid GeoParquet 1.${minor} encoding on "${colName}"`);
      }
      if (!Array.isArray(colValue.geometry_types) || !colValue.geometry_types.every((g) => typeof g === "string")) {
        throw new HonuaValidationError(`GeoParquet 1.${minor} column "${colName}" requires string[] geometry_types`);
      }
      if (Object.hasOwn(colValue, "crs") && colValue.crs !== null && !isPlainRecord(colValue.crs)) {
        throw new HonuaValidationError(`GeoParquet 1.${minor} CRS on "${colName}" must be a PROJJSON object or null`);
      }
    } else {
      // GeoParquet 2.0: unknown keys allowed, encoding & geometry_types optional, string CRS allowed.
      if (colValue.encoding !== undefined && typeof colValue.encoding !== "string") {
        throw new HonuaValidationError(`GeoParquet 2.0 encoding on "${colName}" must be a string if present`);
      }
      if (
        colValue.geometry_types !== undefined &&
        (!Array.isArray(colValue.geometry_types) || !colValue.geometry_types.every((g) => typeof g === "string"))
      ) {
        throw new HonuaValidationError(`GeoParquet 2.0 geometry_types on "${colName}" must be string[] if present`);
      }
      if (
        Object.hasOwn(colValue, "crs") &&
        colValue.crs !== null &&
        typeof colValue.crs !== "string" &&
        !isPlainRecord(colValue.crs)
      ) {
        throw new HonuaValidationError(`GeoParquet 2.0 CRS on "${colName}" must be a string, PROJJSON object, or null`);
      }
    }

    if (colValue.edges !== undefined && colValue.edges !== "planar" && colValue.edges !== "spherical") {
      throw new HonuaValidationError(`Invalid edges "${String(colValue.edges)}" on "${colName}"`);
    }

    const physicalCol = schemaMap.get(colName);
    const paramGeom = physicalCol ? parseParameterizedGeometryType(physicalCol.type) : null;
    const normalizedCrs =
      colValue.crs !== undefined
        ? (colValue.crs as GeoParquetColumnMetadata["crs"])
        : paramGeom?.crs !== undefined
          ? paramGeom.crs
          : undefined;

    columns[colName] = {
      ...(colValue as GeoParquetColumnMetadata),
      ...(normalizedCrs !== undefined ? { crs: normalizedCrs } : {}),
    };
  }

  const primary = columns[doc.primary_column];
  const physicalPrimary = schemaMap.get(doc.primary_column);
  const paramPrimary = physicalPrimary ? parseParameterizedGeometryType(physicalPrimary.type) : null;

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

    const readPoint = (): Position => {
      const x = view.getFloat64(offset, littleEndian);
      offset += 8;
      const y = view.getFloat64(offset, littleEndian);
      offset += 8;
      let z: number | undefined;
      if (hasZ) {
        z = view.getFloat64(offset, littleEndian);
        offset += 8;
      }
      if (hasM) offset += 8;
      return z !== undefined ? [x, y, z] : [x, y];
    };

    const readRing = (): Position[] => {
      const count = view.getUint32(offset, littleEndian);
      offset += 4;
      const pts: Position[] = [];
      for (let i = 0; i < count; i += 1) pts.push(readPoint());
      return pts;
    };

    switch (geomType) {
      case 1:
        return { type: "Point", coordinates: readPoint() };
      case 2:
        return { type: "LineString", coordinates: readRing() };
      case 3: {
        const ringCount = view.getUint32(offset, littleEndian);
        offset += 4;
        const rings: Position[][] = [];
        for (let i = 0; i < ringCount; i += 1) rings.push(readRing());
        return { type: "Polygon", coordinates: rings };
      }
      case 4: {
        const count = view.getUint32(offset, littleEndian);
        offset += 4;
        const coordinates: Position[] = [];
        for (let i = 0; i < count; i += 1) {
          const g = readGeometry();
          if (g.type === "Point") coordinates.push(g.coordinates);
        }
        return { type: "MultiPoint", coordinates };
      }
      case 5: {
        const count = view.getUint32(offset, littleEndian);
        offset += 4;
        const coordinates: Position[][] = [];
        for (let i = 0; i < count; i += 1) {
          const g = readGeometry();
          if (g.type === "LineString") coordinates.push(g.coordinates);
        }
        return { type: "MultiLineString", coordinates };
      }
      case 6: {
        const count = view.getUint32(offset, littleEndian);
        offset += 4;
        const coordinates: Position[][][] = [];
        for (let i = 0; i < count; i += 1) {
          const g = readGeometry();
          if (g.type === "Polygon") coordinates.push(g.coordinates);
        }
        return { type: "MultiPolygon", coordinates };
      }
      case 7: {
        const count = view.getUint32(offset, littleEndian);
        offset += 4;
        const geometries: Geometry[] = [];
        for (let i = 0; i < count; i += 1) geometries.push(readGeometry());
        return { type: "GeometryCollection", geometries };
      }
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
  let cachedMetadata: SourceMetadata | undefined;
  let cachedFeatures: Feature<Geometry, P>[] | undefined;

  async function loadParquet(
    signal?: AbortSignal,
  ): Promise<{ metadata: SourceMetadata; features: Feature<Geometry, P>[] }> {
    const response = await transport.request(url, {
      headers: options.headers,
      signal: signal ?? options.signal,
    });
    const buffer = await response.arrayBuffer();
    const hyparquetPkg = "hyparquet";
    const hyparquet: any = options.driver ?? (await import(/* @vite-ignore */ hyparquetPkg).catch(() => null));
    if (!hyparquet) {
      throw new HonuaCapabilityNotSupportedError(
        "geoparquet-decode (install optional peer `hyparquet`)",
        "geoparquet",
        id,
      );
    }

    const fileMeta = hyparquet.parquetMetadata(buffer);
    const kv = (fileMeta.key_value_metadata ?? []).find((m: { key: string; value?: string }) => m.key === "geo");
    const schemaCols: ParquetColumnSchema[] = (fileMeta.schema ?? [])
      .filter((s: { name?: string }) => Boolean(s.name))
      .map((s: { name: string; type?: string; logical_type?: { type?: string } }) => ({
        name: s.name,
        type: s.logical_type?.type ?? s.type ?? "UNKNOWN",
      }));

    const geoMeta = kv?.value ? parseGeoParquetMetadata(kv.value, schemaCols) : undefined;
    const geomCol = geoMeta?.primaryColumn ?? "geometry";

    const rows: Record<string, unknown>[] = await new Promise((resolve, reject) => {
      hyparquet
        .parquetRead({
          file: buffer,
          rowFormat: "object",
          onComplete: (data: unknown) => resolve(data as Record<string, unknown>[]),
        })
        .catch(reject);
    });

    const features: Feature<Geometry, P>[] = [];
    for (let i = 0; i < rows.length; i += 1) {
      const feature = rowToFeature<P>(rows[i], geomCol, i);
      if (feature) features.push(feature);
    }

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

    const metadata: SourceMetadata = {
      id,
      protocol: "geoparquet",
      url,
      crs: geoMeta?.crs ?? "OGC:CRS84",
      bbox: geoMeta?.bbox ?? computeFeaturesBBox(features) ?? undefined,
      featureCount: features.length,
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
    return { metadata, features };
  }

  return {
    id,
    protocol: "geoparquet",
    url,

    async inspect(opts) {
      if (!opts?.refresh && cachedMetadata) return cachedMetadata;
      const loaded = await loadParquet(opts?.signal);
      cachedMetadata = loaded.metadata;
      cachedFeatures = loaded.features;
      return loaded.metadata;
    },

    async query(query: HonuaQuery = {}, opts?: { readonly signal?: AbortSignal }): Promise<QueryResult<P>> {
      const start = performance.now();
      if (!cachedFeatures || !cachedMetadata) {
        const loaded = await loadParquet(opts?.signal);
        cachedMetadata = loaded.metadata;
        cachedFeatures = loaded.features;
      }

      // Fast-path file-level bbox pruning when GeoParquet metadata exposes a bounding box
      if (query.bbox && cachedMetadata.bbox && !bboxesIntersect(query.bbox, cachedMetadata.bbox)) {
        return {
          type: "FeatureCollection",
          features: [],
          truncated: false,
          receipt: {
            sourceId: id,
            protocol: "geoparquet",
            durationMs: Math.round(performance.now() - start),
            featureCount: 0,
            truncated: false,
            pushdown: ["bbox-metadata-prune"],
            timestamp: new Date().toISOString(),
          },
        };
      }

      const applied = applyQueryInMemory(cachedFeatures, query);
      return {
        type: "FeatureCollection",
        features: applied.features,
        truncated: applied.truncated,
        nextOffset: applied.nextOffset,
        receipt: {
          sourceId: id,
          protocol: "geoparquet",
          durationMs: Math.round(performance.now() - start),
          featureCount: applied.features.length,
          truncated: applied.truncated,
          pushdown: cachedMetadata.geoparquet?.coveringColumn ? ["bbox-covering"] : [],
          timestamp: new Date().toISOString(),
        },
      };
    },

    async count(query, opts) {
      const result = await this.query({ ...query, includeGeometry: false }, opts);
      return result.features.length;
    },

    async extent(query, opts) {
      if (!query?.filter && !query?.where) {
        const meta = await this.inspect({ signal: opts?.signal });
        if (meta.bbox) return meta.bbox;
      }
      const result = await this.query(query, opts);
      return computeFeaturesBBox(result.features);
    },

    stream() {
      throw new HonuaCapabilityNotSupportedError("stream", "geoparquet", id);
    },

    async applyEdits() {
      throw new HonuaCapabilityNotSupportedError("edit", "geoparquet", id);
    },
  };
}
