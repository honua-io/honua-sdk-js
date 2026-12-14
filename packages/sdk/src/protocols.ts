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

const CRS84 = "OGC:CRS84";
const WGS84_SR = { wkid: 4326 } as const;
const isStr = (v: unknown): v is string => typeof v === "string";
const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v && typeof v === "object");
const isId = (v: unknown): v is string | number => isStr(v) || typeof v === "number";
const isTruncated = (p: Record<string, unknown>) => Boolean(p.truncated ?? p.exceededTransferLimit);

function mapFieldType(raw?: string): SourceField["type"] {
  if (raw) {
    if (/^(number|boolean|date|string)$/.test(raw)) return raw as SourceField["type"];
    if (raw.startsWith("esriFieldType")) {
      const s = raw.slice(13);
      if (/^(OID|(Small)?Integer|Single|Double)$/.test(s)) return "number";
      if (/^(String|GUID|GlobalID)$/.test(s)) return "string";
      if (s === "Date") return "date";
    }
  }
  return "unknown";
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
  const capCtx = { caps, protocol: "memory" as const, id };

  let nextId = 1;
  const bump = (v: unknown) => {
    const n = v == null || v === "" ? 0 : +v;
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
        crs: CRS84,
        bbox: computeFeaturesBBox(store) ?? undefined,
        featureCount: store.length,
        fields: input.fields ?? inferFields(store),
        capabilities: caps,
      };
    },

    async query(query: HonuaQuery = {}): Promise<QueryResult<P>> {
      requireCap("query", capCtx);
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
      requireCap("stream", capCtx);
      return createFeatureStream<P>(id, transport, streamOpts);
    },

    async applyEdits(edits: FeatureEdits<P>, options: EditOptions = {}): Promise<EditResult> {
      requireCap("edit", capCtx);
      const rollbackOnFailure = options.rollbackOnFailure ?? true;
      const snapshot = rollbackOnFailure ? store.slice() : undefined;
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
      const adds = (edits.adds ?? []).map((item) => {
        let fid = item.id;
        if (fid !== undefined) bump(fid);
        else {
          while (store.some((f) => String(f.id) === String(nextId))) nextId += 1;
          fid = nextId++;
        }
        store.push({ ...(item as Feature<Geometry, P>), id: fid });
        return { id: fid, success: true };
      });
      const updates = (edits.updates ?? []).map((item) =>
        mutate(item.id, (i) => {
          store[i] = { ...(item as Feature<Geometry, P>) };
        }),
      );
      const deletes = (edits.deletes ?? []).map((targetId) =>
        mutate(targetId, (i) => {
          store.splice(i, 1);
        }),
      );
      if (failed && rollbackOnFailure && snapshot) store.splice(0, store.length, ...snapshot);
      return finalizeEdits({ rollbackOnFailure, adds, updates, deletes, hasError: failed });
    },
  };
}

function buildWhereClause(query: HonuaQuery, dialect: "sql" | "cql2"): string | undefined {
  const parts: string[] = [];
  const rawWhere = query.where?.trim();
  if (rawWhere) parts.push(`(${rawWhere})`);
  if (query.filter) parts.push(compileFilter(query.filter, dialect));
  return parts.length ? parts.join(" AND ") : undefined;
}

const toEpochMs = (v: string | Date): string => {
  const ms = v instanceof Date ? +v : /^-?\d+$/.test(v) ? +v : Date.parse(v);
  return Number.isFinite(ms) ? String(ms) : String(v);
};

function toGsGeom(g: Geometry, id: string): [string, Record<string, unknown>] {
  const t = g.type;
  let suffix: string = t;
  let body: Record<string, unknown>;
  if (t === "Point") {
    const [x, y, z] = g.coordinates;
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
  if (!isObj(raw)) return null;
  if (isStr(raw.type)) return raw as unknown as Geometry;
  if (typeof raw.x === "number" && typeof raw.y === "number") {
    return { type: "Point", coordinates: typeof raw.z === "number" ? [raw.x, raw.y, raw.z] : [raw.x, raw.y] };
  }
  const { points, paths, rings } = raw;
  if (Array.isArray(points)) return { type: "MultiPoint", coordinates: points as Position[] };
  if (Array.isArray(paths)) {
    return paths.length === 1
      ? { type: "LineString", coordinates: paths[0] as Position[] }
      : { type: "MultiLineString", coordinates: paths as Position[][] };
  }
  return Array.isArray(rings) ? { type: "Polygon", coordinates: rings as Position[][] } : null;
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
    const r = isObj(e) ? e : {};
    const itemId = r.id ?? r.objectId ?? r.globalId;
    const err = r.error as Record<string, unknown> | string | undefined;
    const msg = isStr(err)
      ? err
      : err
        ? String(err.description ?? err.message ?? err.code ?? "Edit failed")
        : undefined;
    return { ...(isId(itemId) ? { id: itemId } : {}), success: Boolean(r.success), ...(msg ? { error: msg } : {}) };
  });
}

function parseJsonEdits(raw: unknown, opts: { readonly rollbackOnFailure: boolean }): EditResult {
  if (!isObj(raw)) throw new HonuaValidationError("Invalid edit response");
  return finalizeEdits({
    rollbackOnFailure: opts.rollbackOnFailure,
    adds: parseEditItems(raw.adds ?? raw.addResults),
    updates: parseEditItems(raw.updates ?? raw.updateResults),
    deletes: parseEditItems(raw.deletes ?? raw.deleteResults),
    explicitCommitted: raw.committed,
    hasError: Boolean(raw.error),
  });
}

function extractFeatures<P extends Record<string, unknown>>(payload: unknown): Feature<Geometry, P>[] {
  if (!isObj(payload)) return [];
  if (Array.isArray(payload.features)) {
    const oidField = isStr(payload.objectIdFieldName) ? payload.objectIdFieldName : undefined;
    return (payload.features as Record<string, unknown>[]).map((f) => {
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
  if (Array.isArray(payload.value)) {
    return (payload.value as Record<string, unknown>[]).map((row, idx) => ({
      type: "Feature",
      id: (row.id ?? row.Id ?? idx) as string | number,
      geometry: (row.geometry ?? row.Geometry ?? null) as Geometry,
      properties: Object.fromEntries(Object.entries(row).filter(([k]) => !/^([Gg]eometry|@odata\.)/.test(k))) as P,
    }));
  }
  return [];
}

function getLinkUrls(p: Record<string, unknown>, rel: string, baseUrl: string): string[] {
  if (!Array.isArray(p.links)) return [];
  return (p.links as Array<{ rel?: unknown; href?: unknown }>).flatMap((l) =>
    l?.rel === rel && isStr(l.href) && l.href ? [new URL(l.href, baseUrl).toString()] : [],
  );
}

function extractNextPageUrl(p: Record<string, unknown>, baseUrl: string): string | undefined {
  const odataNext = p["@odata.nextLink"];
  return isStr(odataNext) && odataNext ? new URL(odataNext, baseUrl).toString() : getLinkUrls(p, "next", baseUrl)[0];
}

function buildRemoteEditPayload<P extends Record<string, unknown>>(
  protocol: SourceProtocol,
  edits: FeatureEdits<P>,
  ctx: { readonly base: string; readonly id: string; readonly rollbackOnFailure: boolean },
): { readonly endpoint: string; readonly contentType: string; readonly body: string; readonly prefer?: string } {
  const { base, id, rollbackOnFailure } = ctx;
  if (protocol === "geoservices") {
    const form = new URLSearchParams({ f: "json", rollbackOnFailure: String(rollbackOnFailure) });
    for (const k of ["adds", "updates"] as const) {
      if (edits[k]?.length) form.set(k, JSON.stringify(edits[k].map((f) => toGsFeat(f, id))));
    }
    if (edits.deletes?.length) form.set("deletes", edits.deletes.join(","));
    return {
      endpoint: `${base}/applyEdits`,
      contentType: "application/x-www-form-urlencoded",
      body: form.toString(),
    };
  }
  const shared = {
    rollbackOnFailure,
    adds: edits.adds ?? [],
    updates: edits.updates ?? [],
    deletes: edits.deletes ?? [],
  };
  const isOdata = protocol === "odata";
  return {
    endpoint: `${base}/${isOdata ? "$batch" : protocol === "grpc" ? "honua.v1.FeatureService/ApplyEdits" : "edits"}`,
    contentType: "application/json",
    body: JSON.stringify(isOdata ? { atomic: rollbackOnFailure, ...shared } : shared),
    ...(isOdata && !rollbackOnFailure ? { prefer: "odata.continue-on-error" } : {}),
  };
}

function withParams(rawUrl: string, params: Record<string, string>): string {
  const parsed = new URL(rawUrl);
  for (const [k, v] of Object.entries(params)) parsed.searchParams.set(k, v);
  return parsed.toString();
}

function parseExtentMetadata(raw: unknown): { readonly bbox?: BBox; readonly crs?: string } {
  if (!isObj(raw)) return {};
  const coords = [raw.xmin, raw.ymin, raw.xmax, raw.ymax];
  if (!coords.every(Number.isFinite)) return {};
  const sr = raw.spatialReference as { latestWkid?: unknown; wkid?: unknown } | undefined;
  const w = Number(sr?.latestWkid ?? sr?.wkid);
  if (!Number.isInteger(w) || w <= 0 || w === 4326 || w === 4269) return { bbox: coords as BBox };
  if (w === 3857 || w === 102100 || w === 102113) {
    const deg = 180 / Math.PI;
    return {
      bbox: (coords as number[]).map((v, i) => {
        const r = v / 6378137;
        return (i % 2 ? Math.atan(Math.sinh(r)) : r) * deg;
      }) as BBox,
    };
  }
  return { bbox: coords as BBox, crs: `EPSG:${w}` };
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
  const base = trimTrailingSlashes(resolvedUrl);
  const id = options.id ?? (resolvedUrl.split(/[?#]/)[0].split("/").filter(Boolean).pop() || protocol);
  let cachedMetadata: SourceMetadata | undefined;

  const isStatic = protocol === "geojson" || (protocol === "stac" && /\.json(?:[?#].*)?$/i.test(resolvedUrl));
  const caps: SourceCapabilities = {
    ...DEFAULT_CAPS,
    edit: protocol !== "geojson" && protocol !== "stac",
    stream: protocol === "honua" || protocol === "grpc" || protocol === "ogc",
  };
  const capCtx = { caps, protocol, id };
  const isGs = protocol === "geoservices";
  const isWfs = protocol === "wfs";
  const getJson = (u: string, signal?: AbortSignal) =>
    transport.json<Record<string, unknown>>(u, { headers: options.headers, signal: signal ?? options.signal });
  const wfsTypeName = resolveWfsTypeName(resolvedUrl, id, options.typeName);

  function buildQueryUrl(query: HonuaQuery): { readonly url: string; readonly pushdown: string[] } {
    if (isStatic) return { url: resolvedUrl, pushdown: [] };

    const pushdown: string[] = [];
    const suffix =
      protocol === "ogc" || protocol === "stac"
        ? "items"
        : protocol === "honua" || isGs || protocol === "grpc"
          ? "query"
          : "";
    const parsed = new URL(suffix && !base.toLowerCase().endsWith(`/${suffix}`) ? `${base}/${suffix}` : base);
    const sp = parsed.searchParams;
    const set = (k: string, v: string, tag?: string) => {
      sp.set(k, v);
      if (tag) pushdown.push(tag);
    };
    const done = () => ({ url: parsed.toString(), pushdown });
    const hasCrs = query.crs !== undefined;
    const isCql = isWfs || protocol === "ogc" || protocol === "stac";
    const where = buildWhereClause(query, isCql ? "cql2" : "sql");
    const fields = query.fields?.length ? query.fields.join(",") : "";
    const [wKey, fKey, lKey, oKey] =
      protocol === "odata"
        ? ["$filter", "$select", "$top", "$skip"]
        : isWfs
          ? ["cql_filter", "propertyName", "count", "startIndex"]
          : isGs
            ? ["where", "outFields", "resultRecordCount", "resultOffset"]
            : [isCql ? "filter" : "where", "fields", "limit", "offset"];

    if (where) set(wKey, where, "filter");
    else if (isGs) sp.set(wKey, "1=1");
    if (fields) set(fKey, fields, "fields");
    else if (isGs) sp.set(fKey, "*");
    if (query.limit !== undefined) set(lKey, String(query.limit), "limit");
    if (query.offset !== undefined) set(oKey, String(query.offset), "offset");
    if (protocol === "odata") return done();

    if (!isGs && query.bbox) set("bbox", query.bbox.join(","), "bbox");
    if (query.orderBy?.length && (isWfs || isGs)) {
      set(
        isWfs ? "sortBy" : "orderByFields",
        query.orderBy.map((o) => `${o.field} ${(o.dir === "desc" ? "DESC" : "ASC").slice(0, isWfs ? 1 : 4)}`).join(","),
        "orderBy",
      );
    }

    if (isWfs) {
      sp.delete("typeName");
      for (const [k, v] of Object.entries({
        service: "WFS",
        version: "2.0.0",
        request: "GetFeature",
        typeNames: wfsTypeName,
        outputFormat: "application/json",
      })) {
        sp.set(k, v);
      }
      set(
        "srsName",
        hasCrs ? (typeof query.crs === "number" ? `EPSG:${query.crs}` : String(query.crs)) : "EPSG:4326",
        hasCrs ? "crs" : undefined,
      );
      return done();
    }

    sp.set("f", "geojson");
    if (query.includeGeometry === false) sp.set(isGs ? "returnGeometry" : "includeGeometry", "false");
    if (query.time) {
      set(
        isGs ? "time" : "datetime",
        query.time.map((v) => (isGs ? toEpochMs(v) : v instanceof Date ? v.toISOString() : v)).join(isGs ? "," : "/"),
        "time",
      );
    }
    if (isGs) {
      if (query.intersects || query.bbox) {
        const [xmin, ymin, xmax, ymax] = query.bbox ?? [];
        const [gt, geom, tag] = query.intersects
          ? ([...toGsGeom(query.intersects, id), "intersects"] as const)
          : (["esriGeometryEnvelope", { xmin, ymin, xmax, ymax }, "bbox"] as const);
        set("geometry", JSON.stringify(geom), tag);
        sp.set("geometryType", gt);
        sp.set("inSR", "4326");
        sp.set("spatialRel", "esriSpatialRelIntersects");
      }
      set("outSR", hasCrs ? String(query.crs).replace(/^EPSG:/i, "") : "4326", hasCrs ? "crs" : undefined);
      return done();
    }

    if (hasCrs) set("crs", String(query.crs), "crs");
    if (query.intersects) set("intersects", JSON.stringify(query.intersects), "intersects");
    return done();
  }

  return {
    id,
    protocol,
    url: resolvedUrl,

    async inspect(opts) {
      if (!opts?.refresh && cachedMetadata) return cachedMetadata;
      const baseMeta = { id, protocol, url: resolvedUrl, crs: CRS84, capabilities: caps };
      if (protocol === "geojson") {
        const { features } = await this.query({}, { signal: opts?.signal });
        cachedMetadata = {
          ...baseMeta,
          bbox: computeFeaturesBBox(features) ?? undefined,
          featureCount: features.length,
          fields: inferFields(features),
        };
      } else {
        const p = await getJson(isGs ? withParams(resolvedUrl, { f: "json" }) : resolvedUrl, opts?.signal);
        const extMeta = parseExtentMetadata(p.extent);
        const hasBBox = Array.isArray(p.bbox) && p.bbox.length === 4;
        const fields: SourceField[] = Array.isArray(p.fields)
          ? (p.fields as Array<{ name?: string; type?: string; alias?: string; nullable?: boolean }>).flatMap((f) =>
              isStr(f?.name)
                ? [{ name: f.name, type: mapFieldType(f.type), alias: f.alias, nullable: f.nullable }]
                : [],
            )
          : [];
        cachedMetadata = {
          ...baseMeta,
          name: isStr(p.name) ? p.name : isStr(p.title) ? p.title : id,
          crs: isStr(p.crs) ? p.crs : (!hasBBox && extMeta.crs) || CRS84,
          bbox: hasBBox ? (p.bbox as unknown as BBox) : extMeta.bbox,
          fields,
        };
      }
      return cachedMetadata;
    },

    async query(query: HonuaQuery = {}, opts?: { readonly signal?: AbortSignal }): Promise<QueryResult<P>> {
      const start = performance.now();
      const { url: targetUrl, pushdown } = buildQueryUrl(query);
      const p = await getJson(targetUrl, opts?.signal);
      let raw = extractFeatures<P>(p);
      if (protocol === "stac" && !raw.length) {
        const hrefs = getLinkUrls(p, "item", targetUrl);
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
        if (isGs && !nextUrl && !offset) u = withParams(u, { returnCountOnly: "true", f: "json" });
        const p = await getJson(u, opts?.signal);
        if (!total) {
          for (const k of ["numberMatched", "totalFeatures", "@odata.count", "count"] as const) {
            const v = p[k];
            if (Number.isFinite(v) && (v as number) >= 0) return v as number;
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
      requireCap("stream", capCtx);
      return createFeatureStream<P>(id, transport, {
        ...streamOpts,
        url: streamOpts?.url ?? (protocol === "honua" || protocol === "grpc" ? `${base}/stream` : base),
      });
    },

    async applyEdits(edits: FeatureEdits<P>, editOpts: EditOptions = {}): Promise<EditResult> {
      requireCap("edit", capCtx);
      const rollbackOnFailure = editOpts.rollbackOnFailure ?? true;
      const signal = editOpts.signal ?? options.signal;
      const baseHeaders: Record<string, string> = {
        ...options.headers,
        ...(editOpts.idempotencyKey ? { "Idempotency-Key": editOpts.idempotencyKey } : {}),
      };

      const postInit = { method: "POST" as const, signal, retries: 0 };
      if (isWfs) {
        const { serializeWfsTransaction, parseWfsTransactionResponse } = await import("./protocols-wfs-t.js");
        const res = await transport.request(base, {
          ...postInit,
          headers: { "Content-Type": "application/xml", Accept: "application/xml,application/json", ...baseHeaders },
          body: serializeWfsTransaction(wfsTypeName, edits, {
            sourceId: id,
            rollbackOnFailure,
            namespaceUri: options.namespaceUri,
            geometryProperty: options.geometryProperty,
          }),
        });
        const text = await res.text();
        return text.trimStart().startsWith("{")
          ? parseJsonEdits(JSON.parse(text), { rollbackOnFailure })
          : parseWfsTransactionResponse(text, edits, { rollbackOnFailure });
      }

      const payload = buildRemoteEditPayload(protocol, edits, { base, id, rollbackOnFailure });
      baseHeaders["Content-Type"] ??= payload.contentType;
      if (payload.prefer) baseHeaders.Prefer = payload.prefer;
      const raw = await transport.json<Record<string, unknown>>(payload.endpoint, {
        ...postInit,
        headers: baseHeaders,
        body: payload.body,
      });
      return parseJsonEdits(raw, { rollbackOnFailure });
    },
  };
}
