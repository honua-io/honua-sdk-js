import type { FeatureCollection, Geometry } from "geojson";
import { cellValue, cellValues } from "./cell-value.js";
import { CRS84, declaredCrs } from "./crs.js";
import { HonuaValidationError } from "./errors.js";
import { computeFeaturesBBox } from "./filter.js";
import { type HttpTransport, type SourceAccess, withSourceAccess } from "./http.js";
import { extractFeatures, makeQueryResult } from "./protocols-result.js";
import { createFeatureStream, createLayerStream } from "./realtime.js";
import { isRefusal, untilCancelled } from "./server-description.js";
import type {
  EditItemResult,
  FeatureEdits,
  HonuaSource,
  OpenOptions,
  QueryFeature,
  SourceCapabilities,
  SourceField,
  SourceProtocol,
} from "./types.js";

import { parseFeatureJson } from "./feature-json.js";
import { createGrpcSource } from "./grpc-web/source.js";
import { inferFields } from "./infer-fields.js";
import { layerDescription } from "./layer-description.js";
import { layerAddress } from "./layer.js";
import { loadOnce } from "./page-tracker.js";
import { everyMatch } from "./query/page-bounds.js";
import { type ReadRequest, readRequest } from "./read-request.js";
import type { InspectedSource } from "./remote-inspection.js";
import { type RequestContext, isExceptionReport, readReply, readReplyText, rejectFailure } from "./server-reply.js";
import { DEFAULT_CAPS, remoteCapabilities, requireCap } from "./source-capabilities.js";

const isStr = (v: unknown): v is string => typeof v === "string";

/** The id field of a layer that does not say, or that keeps its description private. */
const DEFAULT_ID_FIELD = "OBJECTID";

/** Whether the edits write the id field. Nothing needs to be read for the others. */
const namesRows = ({ adds = [], updates = [] }: FeatureEdits): boolean =>
  updates.length > 0 || adds.some(({ id }) => id !== undefined);

function resolveUpdateIds<P extends Record<string, unknown>>(
  edits: FeatureEdits<P>,
  field = DEFAULT_ID_FIELD,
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

type FailItem = (id: string | number | undefined, error: string) => EditItemResult;

/** Adds rows under their own ids, or under new ones. An id of a stored row is free when the same edits delete that row. */
function addRows<P extends Props>(
  store: QueryFeature<P>[],
  { adds = [], deletes = [] }: FeatureEdits<P>,
  { ids, fail }: { ids: ReturnType<typeof createIdAllocator>; fail: FailItem },
): EditItemResult[] {
  for (const { id } of adds) ids.reserve(id);
  const hasOwnIds = adds.some(({ id }) => id != null);
  const taken = new Set(hasOwnIds ? store.map(({ id }) => id) : []);
  for (const id of deletes) taken.delete(id);
  return adds.map((item) => {
    if (item.id != null && taken.has(item.id)) return fail(item.id, "Feature id is already in use");
    const id = item.id ?? ids.allocate();
    taken.add(id);
    store.push({ ...item, id });
    return { id, success: true };
  });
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
    const fail: FailItem = (id, error) => {
      failed = true;
      return { id, success: false, error };
    };
    const mutate = (id: string | number | undefined, fn: (idx: number) => void): EditItemResult => {
      const idx = store.findIndex((f) => f.id === id);
      if (idx < 0) return fail(id, "Feature not found");
      fn(idx);
      return { id, success: true };
    };
    const adds = addRows(store, edits, { ids, fail });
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
  const text = await readReplyText(response, request);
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
  let objectIdField = options.objectIdField;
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
    const payload =
      isGs && Array.isArray(p.features) ? { ...p, objectIdFieldName: objectIdField ?? DEFAULT_ID_FIELD } : p;
    return { ...reply, payload };
  };
  return { getJson, isGs, learnedIdField: () => objectIdField };
}

type ReadIdField = NonNullable<SourceAccess["readIdField"]>;

function idFieldReader(
  { isGs, learnedIdField }: ReturnType<typeof remoteReader>,
  readObjectIdField: () => Promise<string | undefined>,
): ReadIdField {
  return async (edits, signal) => {
    const known = learnedIdField();
    if (known || !isGs || !namesRows(edits)) return known ?? DEFAULT_ID_FIELD;
    const described = untilCancelled(readObjectIdField(), signal).catch((error) => {
      if (!isRefusal(error)) throw error;
    });
    return (await described) ?? DEFAULT_ID_FIELD;
  };
}

function remoteContext(url: string, transport: HttpTransport, options: RemoteOptions) {
  const { protocol } = options;
  const base = transport.resolveUrl(url);
  const id =
    options.id ??
    layerAddress(base)?.id ??
    options.typeName ??
    (base.split(/[?#]/)[0].split("/").filter(Boolean).pop() || protocol);
  const capabilities = remoteCapabilities(protocol, base, id);
  const wfsTypeName = resolveWfsTypeName(base, id, options.typeName);
  const reader = remoteReader(base, transport, options);
  const describe = layerDescription(base, transport, options);
  const readObjectIdField = async () => options.objectIdField ?? (await describe()).objectIdField;
  return {
    base,
    protocol,
    id,
    wfsTypeName,
    isStatic: isStaticFile(protocol, base),
    wfsServer: {},
    ...reader,
    describe,
    readObjectIdField,
    readIdField: idFieldReader(reader, readObjectIdField),
    extensions: loadOnce(async () => {
      const { ogcExtensions } = await import("./ogc-extensions.js");
      return ogcExtensions({ base, getJson: reader.getJson, geometryProperty: options.geometryProperty });
    }),
    capabilities,
    get caps() {
      return capabilities.caps;
    },
    geometryProperty: options.geometryProperty,
    objectIdField: options.objectIdField,
  };
}

type RemoteContext = ReturnType<typeof remoteContext>;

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

function remoteInspector(source: InspectedSource): HonuaSource<any>["inspect"] {
  const load = loadOnce(async () => (await import("./remote-inspection.js")).remoteInspection(source));
  return async (options) => (await load())(options);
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
    inspect: remoteInspector({ ...ctx, query: reads.query, transport, headers: options.headers }),
    stream(streamOpts) {
      requireCap("stream", ctx);
      return createLayerStream<P>({ id, url: base, headers: options.headers }, transport, streamOpts);
    },
    async applyEdits(input, editOpts = {}) {
      ctx.capabilities.requireEdits(input);
      const field = await ctx.readIdField(input, editOpts.signal);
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
        describe: ctx.describe,
        readObjectIdField: ctx.readObjectIdField,
        query: reads.query,
      });
    },
  };
  return withSourceAccess(source, { transport, headers: options.headers, readIdField: ctx.readIdField });
}
