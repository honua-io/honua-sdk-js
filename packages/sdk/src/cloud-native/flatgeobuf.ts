import type { BBox } from "geojson";
import { CRS84, resultCrs } from "../crs.js";
import { HonuaCapabilityNotSupportedError } from "../errors.js";
import { computeFeaturesBBox, computeGeometryBBox } from "../filter.js";
import { type HttpTransport, clientTransport } from "../http.js";
import { applyQueryInMemory, matchesEveryRow } from "../memory-query.js";
import { loadLibrary } from "../optional-peer.js";
import { makeQueryResult } from "../protocols-result.js";
import { everyMatch, requirePageBounds } from "../query/page-bounds.js";
import { openRemoteBytes } from "../remote-bytes.js";
import { timeAsFilter } from "../time-filter.js";
import type { HonuaClient, HonuaQuery, HonuaSource, SourceMetadata } from "../types.js";
import { type FlatGeobufFile, openFlatGeobufFile } from "./flatgeobuf-file.js";
import { headerCrs, headerExtent, headerFields, headerMetadata } from "./flatgeobuf-header.js";
import type { FlatGeobufDriverLike, FlatGeobufHeader, FlatGeobufOptions } from "./types.js";

interface FlatGeobufSource {
  readonly id: string;
  readonly url: string;
  readonly options: FlatGeobufOptions;
  readonly transport: HttpTransport;
}

async function openFile(
  { id, url, options, transport }: FlatGeobufSource,
  signal = options.signal,
): Promise<FlatGeobufFile> {
  const { headers } = options;
  const driver = await loadLibrary<FlatGeobufDriverLike>("flatgeobuf", {
    driver: options.driver,
    member: "deserialize",
    protocol: "flatgeobuf",
    id,
  });
  return openFlatGeobufFile(driver, await openRemoteBytes({ url, transport, headers, signal }));
}

/** The box around everything that can match, or null when the query looks everywhere. */
const queryBox = ({ bbox, intersects, within, contains }: HonuaQuery): BBox | null =>
  bbox ?? computeGeometryBBox(intersects ?? within ?? contains);

/** Every row that matches, wherever the query starts or stops. */
async function readMatches(file: FlatGeobufFile, wanted: HonuaQuery) {
  const query = everyMatch(wanted);
  const box = queryBox(query);
  const rows = await file.readRows(box ? { box } : undefined);
  return applyQueryInMemory(rows, query).features;
}

async function readPage(file: FlatGeobufFile, query: HonuaQuery) {
  const { offset = 0, limit } = query;
  const pushdown = (...parts: string[]) => (file.readsParts ? ["http-range", ...parts] : []);
  const box = queryBox(query);
  if (box) return { ...applyQueryInMemory(await file.readRows({ box }), query), pushdown: pushdown("bbox-index") };
  if (!file.readsParts || limit === undefined || query.orderBy?.length || !matchesEveryRow(query)) {
    return { ...applyQueryInMemory(await file.readRows(), query), pushdown: pushdown() };
  }
  // One row more shows whether the page is the last one.
  const rows = await file.readRows({ first: offset, end: offset + limit + 1 });
  const page = applyQueryInMemory(rows, { ...query, offset: 0 });
  const nextOffset = page.truncated ? { nextOffset: offset + limit } : {};
  return { ...page, ...nextOffset, pushdown: pushdown("limit") };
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
function rowsCrs({ id }: FlatGeobufSource, header: FlatGeobufHeader | undefined, wanted: HonuaQuery["crs"]) {
  const crs = header && headerCrs(header, id);
  if (wanted !== undefined) resultCrs({ crs: wanted }, { protocol: "flatgeobuf", id }, crs ?? "undefined");
  return crs;
}

/** The file, and what to look for in it once the file can answer that. */
async function openFor(source: FlatGeobufSource, query: HonuaQuery, signal?: AbortSignal) {
  const file = await openFile(source, signal);
  const { header } = file;
  const crs = rowsCrs(source, header, query.crs);
  const fields = header && headerFields(header);
  return { file, crs, wanted: timeAsFilter(query, { id: source.id, protocol: "flatgeobuf", fields }) };
}

function flatGeobufReads<P extends Record<string, unknown>>(
  source: FlatGeobufSource,
): Pick<HonuaSource<P>, "query" | "count" | "extent"> {
  return {
    async query(query = {}, opts = {}) {
      requirePageBounds(query);
      const start = performance.now();
      const { file, crs, wanted } = await openFor(source, query, opts.signal);
      const page = await readPage(file, wanted);
      return makeQueryResult(
        { sourceId: source.id, protocol: "flatgeobuf", start, pushdown: page.pushdown, crs },
        page,
      );
    },
    async count(query = {}, opts = {}) {
      const { file, wanted } = await openFor(source, query, opts.signal);
      const declared = matchesEveryRow(query) && file.header?.featuresCount;
      return declared || (await readMatches(file, wanted)).length;
    },
    async extent(query = {}, opts = {}) {
      const { file, wanted } = await openFor(source, query, opts.signal);
      const declared = matchesEveryRow(query) && file.header && headerExtent(file.header);
      return declared || computeFeaturesBBox(await readMatches(file, wanted));
    },
  };
}

/**
 * `HonuaSource` over a FlatGeobuf (`.fgb`) file. A query for an area or a page reads only that part of a file with an
 * index; other queries read the file whole.
 */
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
  const source: FlatGeobufSource = { id, url, options, transport };
  const identity = { id, protocol: "flatgeobuf", url } as const;
  let inspected: SourceMetadata | undefined;

  return {
    ...identity,
    async inspect(opts) {
      if (inspected && !opts?.refresh) return inspected;
      const { header } = await openFile(source, opts?.signal);
      const described = header ? headerMetadata(header, id) : { crs: CRS84, fields: [] };
      inspected = { ...identity, ...described, capabilities: CAPABILITIES };
      return inspected;
    },
    ...flatGeobufReads<P>(source),
    stream: () => {
      throw new HonuaCapabilityNotSupportedError("stream", "flatgeobuf", id);
    },
    applyEdits: () => Promise.reject(new HonuaCapabilityNotSupportedError("edit", "flatgeobuf", id)),
  };
}
