import type { BBox, FeatureCollection, Geometry } from "geojson";
import { flatBBox } from "./bbox-geometry.js";
import { cellValue, cellValues } from "./cell-value.js";
import { CRS84, declaredCrs } from "./crs.js";
import { HonuaValidationError } from "./errors.js";
import { computeFeaturesBBox } from "./filter.js";
import { type HttpTransport, withSourceAccess } from "./http.js";
import { extractFeatures, makeQueryResult } from "./protocols-result.js";
import { createFeatureStream, createLayerStream } from "./realtime.js";
import type {
  EditItemResult,
  FeatureEdits,
  HonuaSource,
  OpenOptions,
  QueryFeature,
  SourceCapabilities,
  SourceField,
  SourceMetadata,
  SourceProtocol,
} from "./types.js";

import { parseFeatureJson } from "./feature-json.js";
import { createGrpcSource } from "./grpc-web/source.js";
import { layerDescription } from "./layer-description.js";
import { layerAddress } from "./layer.js";
import { loadOnce } from "./page-tracker.js";
import { everyMatch } from "./query/page-bounds.js";
import { type ReadRequest, readRequest } from "./read-request.js";
import { type RequestContext, isExceptionReport, readReply, rejectFailure } from "./server-reply.js";
import { DEFAULT_CAPS, remoteCapabilities, requireCap } from "./source-capabilities.js";

const isStr = (v: unknown): v is string => typeof v === "string";
const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v && typeof v === "object");

function inferFields(features: readonly QueryFeature[]): SourceField[] {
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

function resolveUpdateIds<P extends Record<string, unknown>>(
  edits: FeatureEdits<P>,
  field = "OBJECTID",
): FeatureEdits<P> {
  if (!edits.updates?.length) return edits;
  const updates = edits.updates.map((feature) => {
    let id = feature.id;
    for (const [key, value] of Object.entries(feature.properties ?? {})) {
      if (key.toLowerCase() !== field.toLowerCase()) continue;
      if (
        (typeof value !== "string" && typeof value !== "number") ||
        (id !== undefined && String(id) !== String(value))
      ) {
        throw new HonuaValidationError("Feature id disagrees with the object ID attribute");
      }
      id ??= value;
    }
    if (typeof id === "string" ? !id.trim() : !Number.isFinite(id)) {
      throw new HonuaValidationError("Update requires feature.id or an object ID attribute");
    }
    return id === feature.id ? feature : { ...feature, id };
  });
  return { ...edits, updates };
}

type Props = Record<string, unknown>;

/** A copy of a feature with its values in the form that every source returns. */
const plainFeature = <F extends { readonly id?: string | number; readonly properties?: Props | null }>(
  feature: F,
): F => ({
  ...feature,
  ...(feature.id !== undefined && { id: cellValue(feature.id) }),
  ...(feature.properties && { properties: cellValues(feature.properties) }),
});

const loadMemoryQuery = () => import("./memory-query.js");

/** Gives a new feature the whole number after the largest one that is an id, or its digits above 2^53. */
function createIdAllocator(store: readonly QueryFeature[]) {
  let nextId = 1n;
  const reserve = (id: unknown) => {
    const isWhole = typeof id === "string" ? /^\d+$/.test(id) : Number.isInteger(id);
    const used = isWhole ? BigInt(id as string | number) : 0n;
    if (used >= nextId) nextId = used + 1n;
  };
  for (const { id } of store) reserve(id);
  const allocate = () => {
    const id = cellValue(nextId) as number | string;
    reserve(id);
    return id;
  };
  return { reserve, allocate };
}

function memoryEditor<P extends Props>(store: QueryFeature<P>[]): HonuaSource<P>["applyEdits"] {
  const ids = createIdAllocator(store);
  return async (input, options = {}) => {
    const rollbackOnFailure = options.rollbackOnFailure ?? true;
    const edits = resolveUpdateIds({
      adds: input.adds?.map(plainFeature),
      updates: input.updates?.map(plainFeature),
      deletes: input.deletes,
    });
    const snapshot = rollbackOnFailure ? store.slice() : undefined;
    let failed = false;
    const fail = (id: string | number | undefined, error: string): EditItemResult => {
      failed = true;
      return { id, success: false, error };
    };
    const mutate = (id: string | number | undefined, fn: (idx: number) => void): EditItemResult => {
      const idx = store.findIndex((f) => f.id === id);
      if (idx < 0) return fail(id, "Feature not found");
      fn(idx);
      return { id, success: true };
    };
    for (const { id } of edits.adds ?? []) ids.reserve(id);
    const taken = new Set(store.map(({ id }) => id));
    for (const id of edits.deletes ?? []) taken.delete(id);
    const adds = (edits.adds ?? []).map((item) => {
      if (item.id != null && taken.has(item.id)) return fail(item.id, "Feature id is already in use");
      const id = item.id ?? ids.allocate();
      taken.add(id);
      store.push({ ...item, id });
      return { id, success: true };
    });
    const updates = (edits.updates ?? []).map((item) =>
      mutate(item.id, (i) => {
        const geometry = item.geometry ?? store[i].geometry;
        const properties = { ...store[i].properties, ...item.properties } as P;
        store[i] = { ...store[i], ...item, geometry, properties };
      }),
    );
    const deletes = (edits.deletes ?? []).map((id) => mutate(id, (i) => store.splice(i, 1)));
    if (failed && snapshot) store.splice(0, store.length, ...snapshot);
    return { rollbackOnFailure, committed: !failed || !rollbackOnFailure, adds, updates, deletes };
  };
}

interface MemoryInput {
  readonly id?: string;
  readonly features: FeatureCollection<Geometry | null> | readonly QueryFeature[];
  readonly capabilities?: Partial<SourceCapabilities>;
  readonly fields?: readonly SourceField[];
}

function memoryReads<P extends Props>(
  store: QueryFeature<P>[],
  ctx: { id: string; protocol: "memory"; caps: SourceCapabilities; crs?: string },
  fields?: readonly SourceField[],
): Pick<HonuaSource<P>, "inspect" | "query" | "count" | "extent"> {
  const { id, protocol, caps, crs = CRS84 } = ctx;
  return {
    async inspect() {
      return {
        id,
        protocol,
        crs,
        bbox: computeFeaturesBBox(store) ?? undefined,
        featureCount: store.length,
        fields: fields ?? inferFields(store),
        capabilities: caps,
      };
    },
    async query(query = {}) {
      requireCap("query", ctx);
      const start = performance.now();
      const { answerInMemory } = await loadMemoryQuery();
      const page = answerInMemory({ id, protocol, fields, rows: store, crs }, query);
      return makeQueryResult({ sourceId: id, protocol, start, pushdown: [], crs }, page);
    },
    async count(query) {
      return (await this.query(everyMatch(query))).features.length;
    },
    async extent(query) {
      return computeFeaturesBBox((await this.query(everyMatch(query))).features);
    },
  };
}

export function createMemorySource<P extends Props = Props>(
  input: MemoryInput,
  transport: HttpTransport,
): HonuaSource<P> {
  const id = input.id ?? "memory";
  const list = "features" in input.features ? input.features.features : input.features;
  const store = (list as readonly QueryFeature<P>[]).map(plainFeature);
  const ctx = {
    caps: { ...DEFAULT_CAPS, ...input.capabilities },
    protocol: "memory" as const,
    id,
    crs: declaredCrs(input.features),
  };
  const apply = memoryEditor(store);
  return {
    id,
    protocol: ctx.protocol,
    ...memoryReads(store, ctx, input.fields),
    stream(opts) {
      requireCap("stream", ctx);
      return createFeatureStream<P>(id, transport, opts);
    },
    async applyEdits(edits, opts) {
      requireCap("edit", ctx);
      return apply(edits, opts);
    },
  };
}

function withParams(rawUrl: string, params: Record<string, string>): string {
  const parsed = new URL(rawUrl);
  for (const [k, v] of Object.entries(params)) parsed.searchParams.set(k, v);
  return parsed.toString();
}

function parseExtentMetadata(raw: unknown): { readonly bbox?: BBox; readonly crs?: string } {
  if (!isObj(raw)) return {};
  const [bounds] = isObj(raw.spatial) && Array.isArray(raw.spatial.bbox) ? raw.spatial.bbox : [];
  if (Array.isArray(bounds) && bounds.every(Number.isFinite)) {
    if (bounds.length === 4) return { bbox: bounds as BBox };
    if (bounds.length === 6) return { bbox: [bounds[0], bounds[1], bounds[3], bounds[4]] };
  }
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

type RemoteOptions = OpenOptions & {
  readonly protocol: Exclude<SourceProtocol, "auto" | "geoparquet" | "flatgeobuf" | "pmtiles" | "cog" | "memory">;
};

const isStaticFile = (protocol: SourceProtocol, url: string): boolean =>
  protocol === "geojson" || (protocol === "stac" && /\.json(?:[?#].*)?$/i.test(url));

/** Read a GeoJSON file, whose extra members may have any name, or the failure a server sent instead. */
async function readFile(response: Response, request: RequestContext): Promise<Record<string, unknown>> {
  const text = await response.text();
  if (isExceptionReport(text)) await rejectFailure(text, request);
  const file = parseFeatureJson(text);
  if (file?.type !== "FeatureCollection") await rejectFailure(file, request);
  return file;
}

function remoteReader(base: string, transport: HttpTransport, options: RemoteOptions) {
  const isFile = isStaticFile(options.protocol, base);
  const isGs = options.protocol === "geoservices";
  const isItems = options.protocol === "ogc" || options.protocol === "stac";
  const accept = isItems ? "application/geo+json, application/json;q=0.9" : "application/json";
  let objectIdField = options.objectIdField ?? "OBJECTID";
  const getJson = async (u: string, signal?: AbortSignal, parse: (text: string) => unknown = parseFeatureJson) => {
    const read: ReadRequest = isFile ? { url: u, options: {} } : await readRequest(u, options.protocol);
    const { payload: p, ...reply } = await transport.request(
      read.url,
      {
        ...read.options,
        headers: { Accept: accept, ...read.options.headers, ...options.headers },
        headersFor: base,
        signal: signal ?? options.signal,
        retries: transport.retries,
      },
      async (response, request) => {
        const body = isFile
          ? await readFile(response, request)
          : await readReply<Record<string, unknown>>(response, request, parse);
        const payload = read.unwrap ? await read.unwrap(body, request) : body;
        const url = read.url === u && response.url ? response.url : u;
        return { payload, url, contentCrs: response.headers.get("Content-Crs") };
      },
    );
    const field = p.objectIdFieldName ?? p.objectIdField;
    if (isGs && !options.objectIdField && isStr(field) && field) objectIdField = field;
    const payload = isGs && Array.isArray(p.features) ? { ...p, objectIdFieldName: objectIdField } : p;
    return { ...reply, payload };
  };
  return { getJson, isGs, field: () => objectIdField };
}

function remoteContext(url: string, transport: HttpTransport, options: RemoteOptions) {
  const { protocol } = options;
  const base = transport.resolveUrl(url);
  const id =
    options.id ?? layerAddress(base)?.id ?? (base.split(/[?#]/)[0].split("/").filter(Boolean).pop() || protocol);
  const capabilities = remoteCapabilities(protocol, base, id);
  const wfsTypeName = resolveWfsTypeName(base, id, options.typeName);
  const reader = remoteReader(base, transport, options);
  const describe = layerDescription(base, transport, options);
  return {
    base,
    protocol,
    id,
    wfsTypeName,
    isStatic: isStaticFile(protocol, base),
    ...reader,
    readObjectIdField: async () => options.objectIdField ?? (await describe()).objectIdField,
    conformance: loadOnce(async () => (await import("./ogc-items.js")).readConformance(base, reader.getJson)),
    capabilities,
    get caps() {
      return capabilities.caps;
    },
    geometryProperty: options.geometryProperty,
    objectIdField: options.objectIdField,
  };
}

type RemoteContext = ReturnType<typeof remoteContext>;

async function remoteFields(fields: unknown): Promise<SourceField[]> {
  if (!Array.isArray(fields)) return [];
  const { mapFieldType } = await import("./protocols.js");
  return (fields as Array<{ name?: string; type?: string; alias?: string; nullable?: boolean }>).flatMap((f) =>
    isStr(f?.name) ? [{ name: f.name, type: mapFieldType(f.type), alias: f.alias, nullable: f.nullable }] : [],
  );
}

function remoteInspection<P extends Props>(
  ctx: RemoteContext,
  query: HonuaSource<P>["query"],
): HonuaSource<P>["inspect"] {
  const { base, id, protocol, caps, getJson, isGs } = ctx;
  const baseMeta = { id, protocol, url: base, crs: CRS84, capabilities: caps };
  let cachedMetadata: SourceMetadata | undefined;
  return async (opts) => {
    if (!opts?.refresh && cachedMetadata) return cachedMetadata;
    if (protocol === "odata") {
      // An entity set is a data endpoint. Honua Features requires a LayerId filter.
      cachedMetadata = { ...baseMeta, name: id, fields: [] };
    } else if (protocol === "geojson") {
      const { features, crs } = await query({}, { signal: opts?.signal });
      cachedMetadata = {
        ...baseMeta,
        crs: crs ?? CRS84,
        bbox: computeFeaturesBBox(features) ?? undefined,
        featureCount: features.length,
        fields: inferFields(features),
      };
    } else {
      const { payload: p } = await getJson(isGs ? withParams(base, { f: "json" }) : base, opts?.signal);
      const extMeta = parseExtentMetadata(p.extent);
      const hasBBox = Array.isArray(p.bbox) && (p.bbox.length === 4 || p.bbox.length === 6);
      const fields = await remoteFields(p.fields);
      cachedMetadata = {
        ...baseMeta,
        capabilities: ctx.capabilities.inspect(p.capabilities),
        name: isStr(p.name) ? p.name : isStr(p.title) ? p.title : id,
        crs: isStr(p.crs) ? p.crs : (ctx.isStatic && declaredCrs(p)) || (!hasBBox && extMeta.crs) || CRS84,
        bbox: hasBBox ? flatBBox(p.bbox as BBox) : extMeta.bbox,
        fields,
      };
    }
    return cachedMetadata;
  };
}

function remoteReads<P extends Props>(ctx: RemoteContext): Pick<HonuaSource<P>, "query" | "count" | "extent"> {
  const { base, id, protocol, getJson } = ctx;
  return {
    async query(query, opts) {
      requireCap("query", ctx);
      if (protocol === "geojson") {
        const meta = { sourceId: id, protocol, start: performance.now(), pushdown: [] };
        const { payload } = await getJson(base, opts?.signal);
        const rows = extractFeatures<P>(payload);
        const { answerInMemory } = await loadMemoryQuery();
        const answer = answerInMemory({ id, protocol, rows, crs: declaredCrs(payload) }, query ?? {});
        return makeQueryResult({ ...meta, crs: answer.crs }, answer);
      }
      const { readQuery } = await import("./protocols-pages.js");
      return readQuery<P>(query ?? {}, { ...ctx, signal: opts?.signal });
    },
    async count(query, opts) {
      requireCap("count", ctx);
      const { readCount } = await import("./protocols-pages.js");
      return readCount(query ?? {}, { ...ctx, signal: opts?.signal });
    },
    async extent(query, opts) {
      requireCap("extent", ctx);
      const { readExtent } = await import("./protocols-pages.js");
      return readExtent(query ?? {}, { ...ctx, signal: opts?.signal });
    },
  };
}

export function createRemoteFeatureSource<P extends Props = Props>(
  url: string,
  transport: HttpTransport,
  options: RemoteOptions,
): HonuaSource<P> {
  if (options.protocol === "grpc") return createGrpcSource<P>(transport.resolveUrl(url), transport, options);
  const ctx = remoteContext(url, transport, options);
  const { id, protocol, base } = ctx;
  const reads = remoteReads<P>(ctx);
  const source: HonuaSource<P> = {
    id,
    protocol,
    url: base,
    ...reads,
    inspect: remoteInspection(ctx, reads.query),
    stream(streamOpts) {
      requireCap("stream", ctx);
      return createLayerStream<P>({ id, url: base, headers: options.headers }, transport, streamOpts);
    },
    async applyEdits(input, editOpts = {}) {
      ctx.capabilities.requireEdits(input);
      const field = ctx.field();
      const edits = ctx.isGs ? resolveUpdateIds(input, field) : input;
      const { postEdits } = await import("./protocols-edits.js");
      return postEdits(edits, editOpts, {
        id,
        protocol,
        base,
        field,
        options,
        transport,
        wfsTypeName: ctx.wfsTypeName,
      });
    },
  };
  return withSourceAccess(source, { transport, headers: options.headers, objectIdField: ctx.field });
}
