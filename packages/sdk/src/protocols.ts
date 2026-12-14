import type { BBox, Feature, FeatureCollection, Geometry, Position } from "geojson";
import { HonuaCapabilityNotSupportedError, HonuaValidationError } from "./errors.js";
import { applyQueryInMemory, compileFilter, computeFeaturesBBox } from "./filter.js";
import { type HttpTransport, trimTrailingSlashes } from "./http.js";
import { createFeatureStream } from "./realtime.js";
import type {
  EditItemResult,
  EditOptions,
  EditResult,
  FeatureEdits,
  HonuaQuery,
  HonuaSource,
  OpenOptions,
  QueryResult,
  SourceCapabilities,
  SourceField,
  SourceMetadata,
  SourceProtocol,
  StreamOptions,
} from "./types.js";

const DEFAULT_CAPS: SourceCapabilities = {
  query: true,
  filter: true,
  spatialFilter: true,
  pagination: true,
  count: true,
  extent: true,
  edit: true,
  stream: true,
  vectorTiles: false,
  rasterTiles: false,
};

const FIELD_TYPES = new Set(["number", "boolean", "date", "string"]);
const WGS84_SR = { wkid: 4326 } as const;
const isId = (v: unknown): v is string | number => typeof v === "string" || typeof v === "number";
const isTruncated = (p: Record<string, unknown>) => Boolean(p.truncated ?? p.exceededTransferLimit);

function mapFieldType(raw?: string): SourceField["type"] {
  if (!raw) return "unknown";
  if (FIELD_TYPES.has(raw)) return raw as SourceField["type"];
  if (!raw.startsWith("esriFieldType")) return "unknown";
  const suffix = raw.slice(13);
  if (
    suffix === "OID" ||
    suffix === "Integer" ||
    suffix === "SmallInteger" ||
    suffix === "Single" ||
    suffix === "Double"
  ) {
    return "number";
  }
  if (suffix === "String" || suffix === "GUID" || suffix === "GlobalID") return "string";
  return suffix === "Date" ? "date" : "unknown";
}

function requireCap(
  cap: keyof SourceCapabilities,
  ctx: { readonly caps: SourceCapabilities; readonly protocol: SourceProtocol; readonly id: string },
): void {
  if (!ctx.caps[cap]) throw new HonuaCapabilityNotSupportedError(cap, ctx.protocol, ctx.id);
}

function inferFields(features: readonly Feature[]): SourceField[] {
  const seen = new Map<string, SourceField["type"]>();
  for (const f of features.slice(0, 20)) {
    for (const [k, v] of Object.entries(f.properties ?? {})) {
      if (seen.has(k) || v == null) continue;
      const t = typeof v;
      seen.set(k, t === "number" || t === "boolean" || t === "string" ? t : "json");
    }
  }
  return Array.from(seen, ([name, type]) => ({ name, type }));
}

function makeQueryResult<P extends Record<string, unknown>>(
  meta: {
    readonly sourceId: string;
    readonly protocol: SourceProtocol;
    readonly start: number;
    readonly pushdown: string[];
  },
  applied: { readonly features: Feature<Geometry, P>[]; readonly truncated: boolean; readonly nextOffset?: number },
): QueryResult<P> {
  return {
    type: "FeatureCollection",
    features: applied.features,
    truncated: applied.truncated,
    ...(applied.nextOffset !== undefined ? { nextOffset: applied.nextOffset } : {}),
    receipt: {
      sourceId: meta.sourceId,
      protocol: meta.protocol,
      durationMs: Math.round(performance.now() - meta.start),
      featureCount: applied.features.length,
      truncated: applied.truncated,
      pushdown: meta.pushdown,
      timestamp: new Date().toISOString(),
    },
  };
}

function finalizeEdits(input: {
  readonly rollbackOnFailure: boolean;
  readonly adds: EditItemResult[];
  readonly updates: EditItemResult[];
  readonly deletes: EditItemResult[];
  readonly explicitCommitted?: unknown;
  readonly hasError?: boolean;
}): EditResult {
  const { rollbackOnFailure, adds, updates, deletes, explicitCommitted, hasError } = input;
  const failed = hasError || [...adds, ...updates, ...deletes].some((r) => !r.success);
  return {
    rollbackOnFailure,
    committed: typeof explicitCommitted === "boolean" ? explicitCommitted : !failed || !rollbackOnFailure,
    adds,
    updates,
    deletes,
  };
}

export function createMemorySource<P extends Record<string, unknown> = Record<string, unknown>>(
  input: {
    readonly id?: string;
    readonly features: FeatureCollection | readonly Feature[];
    readonly capabilities?: Partial<SourceCapabilities>;
    readonly fields?: readonly SourceField[];
  },
  transport: HttpTransport,
): HonuaSource<P> {
  const id = input.id ?? "memory";
  const list = Array.isArray(input.features) ? input.features : (input.features as FeatureCollection).features;
  const store: Feature<Geometry, P>[] = (list as Feature<Geometry, P>[]).map((f) => ({ ...f }));
  const caps: SourceCapabilities = { ...DEFAULT_CAPS, ...input.capabilities };

  let nextId = 1;
  const bump = (v: unknown) => {
    const n = v == null || v === "" ? Number.NaN : Number(v);
    if (Number.isInteger(n) && n >= nextId) nextId = n + 1;
  };
  for (const f of store) bump(f.id);

  return {
    id,
    protocol: "memory",

    async inspect() {
      return {
        id,
        protocol: "memory",
        crs: "OGC:CRS84",
        bbox: computeFeaturesBBox(store) ?? undefined,
        featureCount: store.length,
        fields: input.fields ?? inferFields(store),
        capabilities: caps,
      };
    },

    async query(query: HonuaQuery = {}): Promise<QueryResult<P>> {
      requireCap("query", { caps, protocol: "memory", id });
      return makeQueryResult(
        { sourceId: id, protocol: "memory", start: performance.now(), pushdown: [] },
        applyQueryInMemory(store, query),
      );
    },

    async count(query) {
      return (await this.query({ ...query, includeGeometry: false })).features.length;
    },

    async extent(query) {
      return computeFeaturesBBox((await this.query(query)).features);
    },

    stream(streamOpts?: StreamOptions) {
      requireCap("stream", { caps, protocol: "memory", id });
      return createFeatureStream<P>(id, transport, streamOpts);
    },

    async applyEdits(edits: FeatureEdits<P>, options: EditOptions = {}): Promise<EditResult> {
      requireCap("edit", { caps, protocol: "memory", id });
      const rollbackOnFailure = options.rollbackOnFailure ?? true;
      const snapshot = rollbackOnFailure ? store.slice() : undefined;
      const adds: EditItemResult[] = [];
      const updates: EditItemResult[] = [];
      const deletes: EditItemResult[] = [];
      let failed = false;

      const mutate = (targetId: string | number | undefined, fn: (idx: number) => void): EditItemResult => {
        const idx = store.findIndex((f) => f.id === targetId);
        if (idx < 0) {
          failed = true;
          return { id: targetId, success: false, error: "Feature not found" };
        }
        fn(idx);
        return { id: targetId, success: true };
      };

      for (const item of edits.adds ?? []) {
        let fid = item.id;
        if (fid !== undefined) bump(fid);
        else {
          while (store.some((f) => f.id === nextId || String(f.id) === String(nextId))) nextId += 1;
          fid = nextId++;
        }
        store.push({ ...(item as Feature<Geometry, P>), id: fid });
        adds.push({ id: fid, success: true });
      }
      for (const item of edits.updates ?? []) {
        updates.push(
          mutate(item.id, (i) => {
            store[i] = { ...(item as Feature<Geometry, P>) };
          }),
        );
      }
      for (const targetId of edits.deletes ?? []) {
        deletes.push(
          mutate(targetId, (i) => {
            store.splice(i, 1);
          }),
        );
      }
      if (failed && rollbackOnFailure && snapshot) store.splice(0, store.length, ...snapshot);
      return finalizeEdits({ rollbackOnFailure, adds, updates, deletes, hasError: failed });
    },
  };
}

function buildWhereClause(query: HonuaQuery, dialect: "sql" | "cql2"): string | undefined {
  const parts: string[] = [];
  if (query.where?.trim()) parts.push(`(${query.where.trim()})`);
  if (query.filter) parts.push(compileFilter(query.filter, dialect));
  return parts.length ? parts.join(" AND ") : undefined;
}

const toEpochMs = (v: string | Date): string => {
  const ms = v instanceof Date ? v.getTime() : /^-?\d+$/.test(v) ? Number(v) : Date.parse(v);
  return Number.isFinite(ms) ? String(ms) : String(v);
};

function toGsGeom(g: Geometry, id: string): [string, Record<string, unknown>] {
  const t = g.type;
  let suffix: string;
  let body: Record<string, unknown>;
  if (t === "Point") {
    const [x, y, z] = g.coordinates;
    suffix = "Point";
    body = z !== undefined ? { x, y, z } : { x, y };
  } else if (t === "MultiPoint") {
    suffix = "Multipoint";
    body = { points: g.coordinates };
  } else if (t === "LineString" || t === "MultiLineString") {
    suffix = "Polyline";
    body = { paths: t === "LineString" ? [g.coordinates] : g.coordinates };
  } else if (t === "Polygon" || t === "MultiPolygon") {
    suffix = "Polygon";
    body = { rings: t === "Polygon" ? g.coordinates : g.coordinates.flat(1) };
  } else {
    throw new HonuaCapabilityNotSupportedError(`geometry "${t}"`, "geoservices", id);
  }
  return [`esriGeometry${suffix}`, { ...body, spatialReference: WGS84_SR }];
}

function fromGsGeom(raw: unknown): Geometry | null {
  if (!raw || typeof raw !== "object") return null;
  const g = raw as Record<string, unknown>;
  if (typeof g.type === "string") return g as unknown as Geometry;
  if (typeof g.x === "number" && typeof g.y === "number") {
    return { type: "Point", coordinates: typeof g.z === "number" ? [g.x, g.y, g.z] : [g.x, g.y] };
  }
  if (Array.isArray(g.points)) return { type: "MultiPoint", coordinates: g.points as Position[] };
  if (Array.isArray(g.paths)) {
    const p = g.paths as Position[][];
    return p.length === 1 ? { type: "LineString", coordinates: p[0] } : { type: "MultiLineString", coordinates: p };
  }
  return Array.isArray(g.rings) ? { type: "Polygon", coordinates: g.rings as Position[][] } : null;
}

function toGsFeat(f: Feature<Geometry | null, Record<string, unknown>>, id: string): Record<string, unknown> {
  const attributes: Record<string, unknown> = { ...f.properties };
  if (f.id !== undefined && (attributes.OBJECTID ?? attributes.objectid ?? attributes.id) === undefined) {
    attributes.OBJECTID = f.id;
  }
  return f.geometry ? { attributes, geometry: toGsGeom(f.geometry, id)[1] } : { attributes };
}

function parseEditItems(raw: unknown): EditItemResult[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((e) => {
    const r = (e && typeof e === "object" ? e : {}) as Record<string, unknown>;
    const itemId = r.id ?? r.objectId ?? r.globalId;
    const err = r.error as Record<string, unknown> | string | undefined;
    const msg =
      typeof err === "string"
        ? err
        : err && typeof err === "object"
          ? String(err.description ?? err.message ?? err.code ?? "Edit failed")
          : undefined;
    return { ...(isId(itemId) ? { id: itemId } : {}), success: Boolean(r.success), ...(msg ? { error: msg } : {}) };
  });
}

function parseJsonEdits(raw: unknown, opts: { readonly rollbackOnFailure: boolean }): EditResult {
  if (!raw || typeof raw !== "object") throw new HonuaValidationError("Invalid edit response");
  const d = raw as Record<string, unknown>;
  return finalizeEdits({
    rollbackOnFailure: opts.rollbackOnFailure,
    adds: parseEditItems(d.adds ?? d.addResults),
    updates: parseEditItems(d.updates ?? d.updateResults),
    deletes: parseEditItems(d.deletes ?? d.deleteResults),
    explicitCommitted: d.committed,
    hasError: Boolean(d.error),
  });
}

function extractFeatures<P extends Record<string, unknown>>(payload: unknown): Feature<Geometry, P>[] {
  if (!payload || typeof payload !== "object") return [];
  const doc = payload as Record<string, unknown>;
  if (Array.isArray(doc.features)) {
    const oidField = typeof doc.objectIdFieldName === "string" ? doc.objectIdFieldName : undefined;
    return (doc.features as Record<string, unknown>[]).map((f) => {
      if (f?.type === "Feature") return f as unknown as Feature<Geometry, P>;
      const attrs = (f?.attributes ?? f?.properties ?? {}) as Record<string, unknown>;
      const fid = (oidField ? attrs[oidField] : undefined) ?? attrs.OBJECTID ?? attrs.objectid ?? attrs.FID ?? attrs.id;
      return {
        type: "Feature",
        ...(isId(fid) ? { id: fid } : {}),
        geometry: fromGsGeom(f?.geometry) as Geometry,
        properties: attrs as P,
      };
    });
  }
  if (Array.isArray(doc.value)) {
    return (doc.value as Record<string, unknown>[]).map((row, idx) => ({
      type: "Feature",
      id: (row.id ?? row.Id ?? idx) as string | number,
      geometry: (row.geometry ?? row.Geometry ?? null) as Geometry,
      properties: Object.fromEntries(
        Object.entries(row).filter(([k]) => k !== "geometry" && k !== "Geometry" && !k.startsWith("@odata.")),
      ) as P,
    }));
  }
  return [];
}

function extractNextPageUrl(p: Record<string, unknown>, baseUrl: string): string | undefined {
  const next =
    typeof p["@odata.nextLink"] === "string" && p["@odata.nextLink"]
      ? p["@odata.nextLink"]
      : Array.isArray(p.links)
        ? (p.links as Array<{ rel?: unknown; href?: unknown }>).find(
            (l) => l?.rel === "next" && typeof l.href === "string" && l.href,
          )?.href
        : undefined;
  return typeof next === "string" ? new URL(next, baseUrl).toString() : undefined;
}

function buildRemoteEditPayload<P extends Record<string, unknown>>(
  protocol: SourceProtocol,
  edits: FeatureEdits<P>,
  ctx: { readonly base: string; readonly id: string; readonly rollbackOnFailure: boolean },
): { readonly endpoint: string; readonly contentType: string; readonly body: string; readonly prefer?: string } {
  if (protocol === "geoservices") {
    const form = new URLSearchParams({ f: "json", rollbackOnFailure: String(ctx.rollbackOnFailure) });
    for (const k of ["adds", "updates"] as const) {
      if (edits[k]?.length) form.set(k, JSON.stringify(edits[k].map((f) => toGsFeat(f, ctx.id))));
    }
    if (edits.deletes?.length) form.set("deletes", edits.deletes.join(","));
    return {
      endpoint: `${ctx.base}/applyEdits`,
      contentType: "application/x-www-form-urlencoded",
      body: form.toString(),
    };
  }
  const shared = {
    rollbackOnFailure: ctx.rollbackOnFailure,
    adds: edits.adds ?? [],
    updates: edits.updates ?? [],
    deletes: edits.deletes ?? [],
  };
  if (protocol === "odata") {
    return {
      endpoint: `${ctx.base}/$batch`,
      contentType: "application/json",
      body: JSON.stringify({ atomic: ctx.rollbackOnFailure, ...shared }),
      prefer: ctx.rollbackOnFailure ? undefined : "odata.continue-on-error",
    };
  }
  return {
    endpoint: protocol === "grpc" ? `${ctx.base}/honua.v1.FeatureService/ApplyEdits` : `${ctx.base}/edits`,
    contentType: "application/json",
    body: JSON.stringify(shared),
  };
}

function resolveWfsTypeName(resolvedUrl: string, id: string, explicit?: string): string {
  if (explicit) return explicit;
  try {
    const sp = new URL(resolvedUrl).searchParams;
    return sp.get("typeNames") ?? sp.get("typeName") ?? id;
  } catch {
    return id;
  }
}

export function createRemoteFeatureSource<P extends Record<string, unknown> = Record<string, unknown>>(
  url: string,
  protocol: Exclude<SourceProtocol, "auto" | "geoparquet" | "pmtiles" | "cog" | "memory">,
  transport: HttpTransport,
  options: OpenOptions = {},
): HonuaSource<P> {
  const resolvedUrl = transport.resolveUrl(url);
  const id = options.id ?? (resolvedUrl.split(/[?#]/)[0].split("/").filter(Boolean).pop() || protocol);
  let cachedMetadata: SourceMetadata | undefined;

  const isStatic = protocol === "geojson" || (protocol === "stac" && /\.json(?:[?#].*)?$/i.test(resolvedUrl));
  const caps: SourceCapabilities = {
    ...DEFAULT_CAPS,
    edit: protocol !== "geojson" && protocol !== "stac",
    stream: protocol === "honua" || protocol === "grpc" || protocol === "ogc",
  };
  const getJson = (u: string, signal?: AbortSignal) =>
    transport.json<Record<string, unknown>>(u, { headers: options.headers, signal: signal ?? options.signal });
  const wfsTypeName = resolveWfsTypeName(resolvedUrl, id, options.typeName);

  function buildQueryUrl(query: HonuaQuery): { readonly url: string; readonly pushdown: string[] } {
    if (isStatic) return { url: resolvedUrl, pushdown: [] };

    const pushdown: string[] = [];
    const base = trimTrailingSlashes(resolvedUrl);
    const suffix =
      protocol === "ogc" || protocol === "stac"
        ? "items"
        : protocol === "honua" || protocol === "geoservices" || protocol === "grpc"
          ? "query"
          : "";
    const parsed = new URL(suffix && !base.toLowerCase().endsWith(`/${suffix}`) ? `${base}/${suffix}` : base);
    const sp = parsed.searchParams;
    const set = (k: string, v: string, tag?: string) => {
      sp.set(k, v);
      if (tag) pushdown.push(tag);
    };
    const isCql = protocol === "wfs" || protocol === "ogc" || protocol === "stac";
    const where = buildWhereClause(query, isCql ? "cql2" : "sql");
    const fields = query.fields?.length ? query.fields.join(",") : "";
    const [wKey, fKey, lKey, oKey] =
      protocol === "odata"
        ? ["$filter", "$select", "$top", "$skip"]
        : protocol === "wfs"
          ? ["cql_filter", "propertyName", "count", "startIndex"]
          : protocol === "geoservices"
            ? ["where", "outFields", "resultRecordCount", "resultOffset"]
            : [isCql ? "filter" : "where", "fields", "limit", "offset"];

    if (where) set(wKey, where, "filter");
    else if (protocol === "geoservices") sp.set(wKey, "1=1");
    if (fields) set(fKey, fields, "fields");
    else if (protocol === "geoservices") sp.set(fKey, "*");
    if (query.limit !== undefined) set(lKey, String(query.limit), "limit");
    if (query.offset !== undefined) set(oKey, String(query.offset), "offset");
    if (protocol === "odata") return { url: parsed.toString(), pushdown };

    if (protocol !== "geoservices" && query.bbox) set("bbox", query.bbox.join(","), "bbox");
    if (query.orderBy?.length && (protocol === "wfs" || protocol === "geoservices")) {
      const isWfs = protocol === "wfs";
      set(
        isWfs ? "sortBy" : "orderByFields",
        query.orderBy
          .map((o) => `${o.field} ${o.dir === "desc" ? (isWfs ? "D" : "DESC") : isWfs ? "A" : "ASC"}`)
          .join(","),
        "orderBy",
      );
    }

    if (protocol === "wfs") {
      sp.delete("typeName");
      for (const [k, v] of [
        ["service", "WFS"],
        ["version", "2.0.0"],
        ["request", "GetFeature"],
        ["typeNames", wfsTypeName],
        ["outputFormat", "application/json"],
      ]) {
        sp.set(k, v);
      }
      set(
        "srsName",
        query.crs !== undefined
          ? typeof query.crs === "number"
            ? `EPSG:${query.crs}`
            : String(query.crs)
          : "EPSG:4326",
        query.crs !== undefined ? "crs" : undefined,
      );
      return { url: parsed.toString(), pushdown };
    }

    sp.set("f", "geojson");
    const isGs = protocol === "geoservices";
    if (query.includeGeometry === false) sp.set(isGs ? "returnGeometry" : "includeGeometry", "false");
    if (query.time) {
      const [a, b] = query.time;
      set(
        isGs ? "time" : "datetime",
        isGs
          ? `${toEpochMs(a)},${toEpochMs(b)}`
          : `${a instanceof Date ? a.toISOString() : a}/${b instanceof Date ? b.toISOString() : b}`,
        "time",
      );
    }
    if (isGs) {
      if (query.intersects || query.bbox) {
        const [gt, geom, tag] = query.intersects
          ? ([...toGsGeom(query.intersects, id), "intersects"] as const)
          : ([
              "esriGeometryEnvelope",
              { xmin: query.bbox![0], ymin: query.bbox![1], xmax: query.bbox![2], ymax: query.bbox![3] },
              "bbox",
            ] as const);
        set("geometry", JSON.stringify(geom), tag);
        sp.set("geometryType", gt);
        sp.set("inSR", "4326");
        sp.set("spatialRel", "esriSpatialRelIntersects");
      }
      set(
        "outSR",
        query.crs !== undefined ? String(query.crs).replace(/^EPSG:/i, "") : "4326",
        query.crs !== undefined ? "crs" : undefined,
      );
      return { url: parsed.toString(), pushdown };
    }

    if (query.crs !== undefined) set("crs", String(query.crs), "crs");
    if (query.intersects) set("intersects", JSON.stringify(query.intersects), "intersects");
    return { url: parsed.toString(), pushdown };
  }

  return {
    id,
    protocol,
    url: resolvedUrl,

    async inspect(opts) {
      if (!opts?.refresh && cachedMetadata) return cachedMetadata;
      const baseMeta = { id, protocol, url: resolvedUrl, crs: "OGC:CRS84", capabilities: caps };
      if (protocol === "geojson") {
        const { features } = await this.query({}, { signal: opts?.signal });
        cachedMetadata = {
          ...baseMeta,
          bbox: computeFeaturesBBox(features) ?? undefined,
          featureCount: features.length,
          fields: inferFields(features),
        };
        return cachedMetadata;
      }
      let inspectUrl = resolvedUrl;
      if (protocol === "geoservices") {
        const parsed = new URL(resolvedUrl);
        parsed.searchParams.set("f", "json");
        inspectUrl = parsed.toString();
      }
      const p = await getJson(inspectUrl, opts?.signal);
      const fields: SourceField[] = Array.isArray(p.fields)
        ? (p.fields as Array<{ name?: string; type?: string; alias?: string; nullable?: boolean }>).flatMap((f) =>
            typeof f?.name === "string"
              ? [
                  {
                    name: f.name,
                    type: mapFieldType(f.type),
                    alias: f.alias,
                    nullable: f.nullable,
                  },
                ]
              : [],
          )
        : [];
      const ext = p.extent && typeof p.extent === "object" ? (p.extent as Record<string, unknown>) : undefined;
      const extBBox: BBox | undefined =
        ext && [ext.xmin, ext.ymin, ext.xmax, ext.ymax].every((n) => typeof n === "number" && Number.isFinite(n))
          ? [ext.xmin as number, ext.ymin as number, ext.xmax as number, ext.ymax as number]
          : undefined;
      cachedMetadata = {
        ...baseMeta,
        name: typeof p.name === "string" ? p.name : typeof p.title === "string" ? p.title : id,
        crs: typeof p.crs === "string" ? p.crs : "OGC:CRS84",
        bbox: Array.isArray(p.bbox) && p.bbox.length === 4 ? (p.bbox as unknown as BBox) : extBBox,
        fields,
      };
      return cachedMetadata;
    },

    async query(query: HonuaQuery = {}, opts?: { readonly signal?: AbortSignal }): Promise<QueryResult<P>> {
      const start = performance.now();
      const { url: targetUrl, pushdown } = buildQueryUrl(query);
      const p = await getJson(targetUrl, opts?.signal);
      let raw = extractFeatures<P>(p);
      if (protocol === "stac" && !raw.length && Array.isArray(p.links)) {
        const hrefs = (p.links as Array<{ rel?: unknown; href?: unknown }>)
          .filter((l): l is { rel: "item"; href: string } => l?.rel === "item" && typeof l.href === "string")
          .map((l) => new URL(l.href, targetUrl).toString());
        if (hrefs.length) {
          const items = await Promise.all(hrefs.map((href) => getJson(href, opts?.signal)));
          raw = items.flatMap((it) =>
            it?.type === "Feature" ? [it as unknown as Feature<Geometry, P>] : extractFeatures<P>(it),
          );
        }
      }
      const applied = isStatic
        ? applyQueryInMemory(raw, query)
        : {
            features: raw,
            truncated: isTruncated(p),
            nextOffset:
              typeof p.nextOffset === "number"
                ? p.nextOffset
                : query.limit !== undefined && raw.length >= query.limit
                  ? (query.offset ?? 0) + raw.length
                  : undefined,
          };
      return makeQueryResult({ sourceId: id, protocol, start, pushdown }, applied);
    },

    async count(query, opts) {
      const q: HonuaQuery = { ...query, includeGeometry: false };
      if (isStatic) return (await this.query(q, opts)).features.length;

      let total = 0;
      let offset = 0;
      let nextUrl: string | undefined;
      while (true) {
        let u = nextUrl ?? buildQueryUrl(offset ? { ...q, offset } : q).url;
        if (protocol === "geoservices" && !nextUrl && !offset) {
          const parsed = new URL(u);
          parsed.searchParams.set("returnCountOnly", "true");
          parsed.searchParams.set("f", "json");
          u = parsed.toString();
        }
        const p = await getJson(u, opts?.signal);
        if (!total) {
          for (const k of ["numberMatched", "totalFeatures", "@odata.count", "count"] as const) {
            const v = p[k];
            if (typeof v === "number" && Number.isFinite(v) && v >= 0) return v;
          }
        }
        const n = extractFeatures<P>(p).length;
        total += n;
        const linkNext = extractNextPageUrl(p, u);
        if (linkNext && linkNext !== u) {
          nextUrl = linkNext;
          offset += n;
          continue;
        }
        const nextOff = typeof p.nextOffset === "number" ? p.nextOffset : offset + n;
        if (!isTruncated(p) || !n || nextOff <= offset) return total;
        nextUrl = undefined;
        offset = nextOff;
      }
    },

    async extent(query, opts) {
      return computeFeaturesBBox((await this.query(query, opts)).features);
    },

    stream(streamOpts?: StreamOptions) {
      requireCap("stream", { caps, protocol, id });
      const clean = trimTrailingSlashes(resolvedUrl);
      return createFeatureStream<P>(id, transport, {
        ...streamOpts,
        url: streamOpts?.url ?? (protocol === "honua" || protocol === "grpc" ? `${clean}/stream` : clean),
      });
    },

    async applyEdits(edits: FeatureEdits<P>, editOpts: EditOptions = {}): Promise<EditResult> {
      requireCap("edit", { caps, protocol, id });
      const rollbackOnFailure = editOpts.rollbackOnFailure ?? true;
      const base = trimTrailingSlashes(resolvedUrl);
      const signal = editOpts.signal ?? options.signal;
      const baseHeaders: Record<string, string> = {
        ...options.headers,
        ...(editOpts.idempotencyKey ? { "Idempotency-Key": editOpts.idempotencyKey } : {}),
      };

      if (protocol === "wfs") {
        const { serializeWfsTransaction, parseWfsTransactionResponse } = await import("./protocols-wfs-t.js");
        const res = await transport.request(base, {
          method: "POST",
          headers: { "Content-Type": "application/xml", Accept: "application/xml,application/json", ...baseHeaders },
          body: serializeWfsTransaction(wfsTypeName, edits, {
            sourceId: id,
            rollbackOnFailure,
            namespaceUri: options.namespaceUri,
            geometryProperty: options.geometryProperty,
          }),
          signal,
          retries: 0,
        });
        const text = await res.text();
        return text.trimStart().startsWith("{")
          ? parseJsonEdits(JSON.parse(text), { rollbackOnFailure })
          : parseWfsTransactionResponse(text, edits, { rollbackOnFailure });
      }

      const payload = buildRemoteEditPayload(protocol, edits, { base, id, rollbackOnFailure });
      if (payload.prefer) baseHeaders.Prefer = payload.prefer;
      const raw = await transport.json<Record<string, unknown>>(payload.endpoint, {
        method: "POST",
        headers: { "Content-Type": payload.contentType, ...baseHeaders },
        body: payload.body,
        signal,
        retries: 0,
      });
      return parseJsonEdits(raw, { rollbackOnFailure });
    },
  };
}
