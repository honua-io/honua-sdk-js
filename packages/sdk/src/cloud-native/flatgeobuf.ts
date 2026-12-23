import type { BBox } from "geojson";
import { resultCrs } from "../crs.js";
import { HonuaCapabilityNotSupportedError, HonuaValidationError } from "../errors.js";
import { computeFeaturesBBox } from "../filter.js";
import { type HttpTransport, clientTransport } from "../http.js";
import { applyQueryInMemory } from "../memory-query.js";
import { loadLibrary } from "../optional-peer.js";
import { makeQueryResult } from "../protocols-result.js";
import { readBytes } from "../server-reply.js";
import type { HonuaClient, HonuaQuery, HonuaSource, QueryFeature, SourceMetadata } from "../types.js";
import { headerCrs, headerExtent, headerMetadata } from "./flatgeobuf-header.js";
import { readRow } from "./flatgeobuf-row.js";
import type { FlatGeobufDriverLike, FlatGeobufHeader, FlatGeobufOptions } from "./types.js";

interface FlatGeobufFile {
  readonly id: string;
  readonly url: string;
  readonly options: FlatGeobufOptions;
  readonly transport: HttpTransport;
}

interface FlatGeobufRows<P> {
  /** Missing when a driver of the caller does not report it. */
  readonly header?: FlatGeobufHeader;
  readonly rows: QueryFeature<P>[];
}

async function readRows<P extends Record<string, unknown>>(
  { id, url, options, transport }: FlatGeobufFile,
  signal = options.signal,
): Promise<FlatGeobufRows<P>> {
  const driver = await loadLibrary<FlatGeobufDriverLike>("flatgeobuf", {
    driver: options.driver,
    member: "deserialize",
    protocol: "flatgeobuf",
    id,
  });
  const bytes = await transport.request(
    url,
    { headers: options.headers, signal },
    async (...reply) => new Uint8Array(await readBytes(...reply)),
  );
  let header: FlatGeobufHeader | undefined;
  const headerMetaFn = (declared: FlatGeobufHeader) => {
    header = declared;
  };
  const rows: QueryFeature<P>[] = [];
  for await (const row of driver.deserialize(bytes, { headerMetaFn, fromFeature: readRow })) rows.push(row);
  return { header, rows: requireEveryRow(rows, header) };
}

function requireEveryRow<Row>(rows: Row[], header: FlatGeobufHeader | undefined): Row[] {
  const declared = header?.featuresCount;
  if (!declared || rows.length === declared) return rows;
  throw new HonuaValidationError(`The file gave ${rows.length} of the ${declared} rows that it declares`);
}

const CAPABILITIES = {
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
};

/** The name of the coordinate system of the rows, refusing a query that asks for another one. */
function rowsCrs({ id }: FlatGeobufFile, header: FlatGeobufHeader | undefined, wanted: HonuaQuery["crs"]) {
  const crs = header && headerCrs(header, id);
  if (wanted !== undefined) resultCrs({ crs: wanted }, { protocol: "flatgeobuf", id }, crs ?? "undefined");
  return crs;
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
  const identity = { id, protocol: "flatgeobuf", url } as const;
  let inspected: SourceMetadata | undefined;

  async function matching(query: HonuaQuery = {}, signal?: AbortSignal) {
    const { header, rows } = await readRows<P>(file, signal);
    const { features } = applyQueryInMemory(rows, { ...query, offset: undefined, limit: undefined });
    return { header, features };
  }

  return {
    ...identity,
    async inspect(opts) {
      if (inspected && !opts?.refresh) return inspected;
      const { header } = await readRows<P>(file, opts?.signal);
      const described = header ? headerMetadata(header, id) : { crs: "OGC:CRS84", fields: [] };
      inspected = { ...identity, ...described, capabilities: CAPABILITIES };
      return inspected;
    },
    async query(query, opts) {
      const start = performance.now();
      const { header, rows } = await readRows<P>(file, opts?.signal);
      const crs = rowsCrs(file, header, query?.crs);
      const meta = { sourceId: id, protocol: identity.protocol, start, pushdown: [], crs };
      return makeQueryResult(meta, applyQueryInMemory(rows, query));
    },
    count: async (query, opts) => (await matching(query, opts?.signal)).features.length,
    extent: async (query, opts): Promise<BBox | null> => {
      const { header, features } = await matching(query, opts?.signal);
      return (header && !query && headerExtent(header)) || computeFeaturesBBox(features);
    },
    stream: () => {
      throw new HonuaCapabilityNotSupportedError("stream", "flatgeobuf", id);
    },
    applyEdits: () => Promise.reject(new HonuaCapabilityNotSupportedError("edit", "flatgeobuf", id)),
  };
}
