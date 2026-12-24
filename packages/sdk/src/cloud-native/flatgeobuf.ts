import { CRS84, requireRowsCrs } from "../crs.js";
import { HonuaCapabilityNotSupportedError } from "../errors.js";
import { computeFeaturesBBox } from "../filter.js";
import { type HttpTransport, clientTransport } from "../http.js";
import { applyQueryInMemory, matchesEveryRow } from "../memory-query.js";
import { loadLibrary } from "../optional-peer.js";
import { makeQueryResult } from "../protocols-result.js";
import { asksInDegrees, queryBox, requireAreaInRowUnits } from "../query/area-units.js";
import { everyMatch, requirePageBounds } from "../query/page-bounds.js";
import { openRemoteBytes } from "../remote-bytes.js";
import { timeAsFilter } from "../time-filter.js";
import type { HonuaClient, HonuaQuery, HonuaSource, SourceMetadata } from "../types.js";
import { type FlatGeobufFile, openFlatGeobufFile } from "./flatgeobuf-file.js";
import { headerCrs, headerExtent, headerFields, headerMetadata } from "./flatgeobuf-header.js";
import type { FlatGeobufDriverLike, FlatGeobufOptions } from "./types.js";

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

type OpenedFile = Awaited<ReturnType<typeof openFor>>;

/** Every row that matches, wherever the query starts or stops. */
async function readMatches({ file, crs, wanted }: OpenedFile) {
  const query = everyMatch(wanted);
  const box = queryBox(query);
  const rows = await file.readRows(box ? { box } : undefined);
  return applyQueryInMemory(rows, query, crs).features;
}

async function readPage({ file, crs, wanted: query }: OpenedFile) {
  const { offset = 0, limit } = query;
  const pushdown = (...parts: string[]) => (file.readsParts ? ["http-range", ...parts] : []);
  const box = queryBox(query);
  if (box) return { ...applyQueryInMemory(await file.readRows({ box }), query, crs), pushdown: pushdown("bbox-index") };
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

/** Where the rows are. Without an extent in the header, the first row tells. */
const areaOf = async (file: FlatGeobufFile) =>
  (file.header && headerExtent(file.header)) ?? computeFeaturesBBox(await file.readRows({ first: 0, end: 1 }));

/** The file, and what to look for in it once the file can answer that. */
async function openFor(source: FlatGeobufSource, query: HonuaQuery, signal?: AbortSignal) {
  const file = await openFile(source, signal);
  const { header } = file;
  const crs = header && headerCrs(header, source.id);
  const identity = { protocol: "flatgeobuf", id: source.id } as const;
  requireRowsCrs(query, identity, crs);
  const area = asksInDegrees(query, crs) ? await areaOf(file) : null;
  requireAreaInRowUnits(query, identity, { crs, locate: () => area });
  const fields = header && headerFields(header);
  return { file, crs, wanted: timeAsFilter(query, { ...identity, fields }) };
}

function flatGeobufReads<P extends Record<string, unknown>>(
  source: FlatGeobufSource,
): Pick<HonuaSource<P>, "query" | "count" | "extent"> {
  return {
    async query(query = {}, opts = {}) {
      requirePageBounds(query);
      const start = performance.now();
      const opened = await openFor(source, query, opts.signal);
      const page = await readPage(opened);
      return makeQueryResult(
        { sourceId: source.id, protocol: "flatgeobuf", start, pushdown: page.pushdown, crs: opened.crs },
        page,
      );
    },
    async count(query = {}, opts = {}) {
      const opened = await openFor(source, query, opts.signal);
      const { file } = opened;
      const declared = matchesEveryRow(query) && file.header?.featuresCount;
      return declared || (await readMatches(opened)).length;
    },
    async extent(query = {}, opts = {}) {
      const opened = await openFor(source, query, opts.signal);
      const { file } = opened;
      const declared = matchesEveryRow(query) && file.header && headerExtent(file.header);
      return declared || computeFeaturesBBox(await readMatches(opened));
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
