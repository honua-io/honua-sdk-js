import type { BBox, Feature, Geometry } from "geojson";
import { HonuaCapabilityNotSupportedError } from "../errors.js";
import { computeFeaturesBBox, evaluateFilter } from "../filter.js";
import { type HttpTransport, createSingleAttemptTransport } from "../http.js";
import type { HonuaQuery, HonuaSource, QueryResult, SourceMetadata } from "../types.js";
import type { FlatGeobufDriverLike, FlatGeobufOptions } from "./types.js";

async function loadFlatGeobufDriver(id: string, driver?: FlatGeobufDriverLike): Promise<FlatGeobufDriverLike> {
  if (driver) return driver;
  const pkg = "flatgeobuf/lib/mjs/geojson.js";
  const mod = (await import(/* @vite-ignore */ pkg).catch(() => null)) as FlatGeobufDriverLike | null;
  if (!mod || typeof mod.deserialize !== "function") {
    throw new HonuaCapabilityNotSupportedError("flatgeobuf", "flatgeobuf", id);
  }
  return mod;
}

interface FlatGeobufFile {
  readonly id: string;
  readonly url: string;
  readonly options: FlatGeobufOptions;
  readonly transport?: HttpTransport;
}

async function resolveFlatGeobufInput(
  { url, options, transport }: FlatGeobufFile,
  signal = options.signal,
): Promise<string | ReadableStream<Uint8Array> | Uint8Array> {
  const hasHeaders = Boolean(options.headers && Object.keys(options.headers).length > 0);
  if (!transport && !options.fetch && !hasHeaders && !signal) return url;
  const requester = transport ?? createSingleAttemptTransport({ fetch: options.fetch });
  const res = await requester.request(url, { headers: options.headers, signal });
  return res.body ?? new Uint8Array(await res.arrayBuffer());
}

async function collectFlatGeobufFeatures<P extends Record<string, unknown>>(
  source: FlatGeobufFile,
  query: HonuaQuery = {},
  signal?: AbortSignal,
): Promise<Feature<Geometry, P>[]> {
  const driver = await loadFlatGeobufDriver(source.id, source.options.driver);
  const input = await resolveFlatGeobufInput(source, signal);
  const rect = query.bbox
    ? { minX: query.bbox[0], minY: query.bbox[1], maxX: query.bbox[2], maxY: query.bbox[3] }
    : undefined;
  const out: Feature<Geometry, P>[] = [];
  for await (const feat of driver.deserialize(input, rect)) {
    if (query.filter && !evaluateFilter(feat, query.filter)) continue;
    out.push(feat as Feature<Geometry, P>);
  }
  return out;
}

function buildFlatGeobufMetadata(id: string, url: string): SourceMetadata {
  return {
    id,
    protocol: "geojson",
    url,
    crs: "OGC:CRS84",
    fields: [],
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
}

async function queryFlatGeobuf<P extends Record<string, unknown>>(
  ctx: FlatGeobufFile,
  query: HonuaQuery = {},
  signal?: AbortSignal,
): Promise<QueryResult<P>> {
  const start = Date.now();
  const all = await collectFlatGeobufFeatures<P>(ctx, query, signal);
  const offset = query.offset ?? 0;
  const limit = query.limit ?? all.length;
  const sliced = all.slice(offset, offset + limit);
  const truncated = offset + sliced.length < all.length;
  return {
    type: "FeatureCollection",
    features: sliced,
    truncated,
    ...(truncated ? { nextOffset: offset + sliced.length } : {}),
    receipt: {
      sourceId: ctx.id,
      protocol: "geojson",
      durationMs: Date.now() - start,
      featureCount: sliced.length,
      truncated,
      pushdown: query.bbox ? ["bbox"] : [],
      timestamp: new Date().toISOString(),
    },
  };
}

/** Lightweight `HonuaSource` wrapper for HTTP range-request FlatGeobuf (`.fgb`) files with bbox spatial pushdown. */
export function openFlatGeobufSource<P extends Record<string, unknown> = Record<string, unknown>>(
  url: string,
  options: FlatGeobufOptions = {},
): HonuaSource<P> {
  return createFlatGeobufSource<P>(url, undefined, options);
}

/** Read through `transport`; without one, let the driver make its own range requests when it can. */
export function createFlatGeobufSource<P extends Record<string, unknown> = Record<string, unknown>>(
  url: string,
  transport: HttpTransport | undefined,
  options: FlatGeobufOptions,
): HonuaSource<P> {
  const id =
    options.id ??
    (url
      .split("/")
      .pop()
      ?.replace(/\.fgb$/i, "") ||
      "flatgeobuf");
  const ctx: FlatGeobufFile = { id, url, options, transport };
  return {
    id,
    protocol: "geojson",
    url,
    inspect: async () => buildFlatGeobufMetadata(id, url),
    query: (query, opts) => queryFlatGeobuf<P>(ctx, query, opts?.signal),
    count: async (query, opts) => (await collectFlatGeobufFeatures<P>(ctx, query ?? {}, opts?.signal)).length,
    extent: async (query, opts): Promise<BBox | null> =>
      computeFeaturesBBox(await collectFlatGeobufFeatures<P>(ctx, query ?? {}, opts?.signal)),
    stream: () => {
      throw new HonuaCapabilityNotSupportedError("stream", "flatgeobuf", id);
    },
    applyEdits: () => Promise.reject(new HonuaCapabilityNotSupportedError("edit", "flatgeobuf", id)),
  };
}
