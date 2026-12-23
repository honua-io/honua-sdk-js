import type { BBox } from "geojson";
import { HonuaCapabilityNotSupportedError } from "../errors.js";
import { computeFeaturesBBox } from "../filter.js";
import { type HttpTransport, clientTransport } from "../http.js";
import { applyQueryInMemory } from "../memory-query.js";
import { makeQueryResult } from "../protocols-result.js";
import { readBytes } from "../server-reply.js";
import type { HonuaClient, HonuaQuery, HonuaSource, QueryFeature, SourceMetadata } from "../types.js";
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
  readonly transport: HttpTransport;
}

async function readFlatGeobuf<P extends Record<string, unknown>>(
  { id, url, options, transport }: FlatGeobufFile,
  signal = options.signal,
): Promise<QueryFeature<P>[]> {
  const driver = await loadFlatGeobufDriver(id, options.driver);
  const bytes = await transport.request(
    url,
    { headers: options.headers, signal },
    async (...reply) => new Uint8Array(await readBytes(...reply)),
  );
  const features: QueryFeature<P>[] = [];
  for await (const feature of driver.deserialize(bytes)) features.push(feature as QueryFeature<P>);
  return features;
}

async function matchingFeatures<P extends Record<string, unknown>>(
  file: FlatGeobufFile,
  query: HonuaQuery = {},
  signal?: AbortSignal,
): Promise<QueryFeature<P>[]> {
  const everyMatch = { ...query, offset: undefined, limit: undefined };
  return applyQueryInMemory(await readFlatGeobuf<P>(file, signal), everyMatch).features;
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

/** `HonuaSource` over a FlatGeobuf (`.fgb`) file; the file is read whole and queried in memory. */
export function openFlatGeobufSource<P extends Record<string, unknown> = Record<string, unknown>>(
  client: HonuaClient,
  url: string,
  options: FlatGeobufOptions = {},
): HonuaSource<P> {
  return createFlatGeobufSource<P>(url, clientTransport(client), options);
}

export function createFlatGeobufSource<P extends Record<string, unknown> = Record<string, unknown>>(
  url: string,
  transport: HttpTransport,
  options: FlatGeobufOptions,
): HonuaSource<P> {
  const id =
    options.id ??
    (url
      .split("/")
      .pop()
      ?.replace(/\.fgb$/i, "") ||
      "flatgeobuf");
  const file: FlatGeobufFile = { id, url, options, transport };
  return {
    id,
    protocol: "geojson",
    url,
    inspect: async () => buildFlatGeobufMetadata(id, url),
    async query(query, opts) {
      const meta = { sourceId: id, protocol: "geojson" as const, start: performance.now(), pushdown: [] };
      return makeQueryResult(meta, applyQueryInMemory(await readFlatGeobuf<P>(file, opts?.signal), query));
    },
    count: async (query, opts) => (await matchingFeatures<P>(file, query, opts?.signal)).length,
    extent: async (query, opts): Promise<BBox | null> =>
      computeFeaturesBBox(await matchingFeatures<P>(file, query, opts?.signal)),
    stream: () => {
      throw new HonuaCapabilityNotSupportedError("stream", "flatgeobuf", id);
    },
    applyEdits: () => Promise.reject(new HonuaCapabilityNotSupportedError("edit", "flatgeobuf", id)),
  };
}
