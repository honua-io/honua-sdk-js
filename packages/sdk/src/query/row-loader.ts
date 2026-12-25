import type { BBox, Geometry } from "geojson";
import { flatBBox } from "../bbox-geometry.js";
import { HonuaCapabilityNotSupportedError, HonuaValidationError } from "../errors.js";
import { filter } from "../filter.js";
import type { FilterExpr, HonuaQuery, HonuaSource, LoadMode, LoadedRows, SourceMetadata } from "../types.js";
import { type CollectedFeatures, queryAll } from "./collect.js";
import { fitsDegrees, isLonLat } from "./degrees.js";
import { requireDrawable } from "./drawable.js";

/** A Layer with more rows than this is not loaded whole unless `load` is `all`. */
export const WHOLE_LAYER_ROW_LIMIT = 10_000;
/** The most rows that one visible area loads, unless the query has its own `limit`. */
export const VISIBLE_AREA_ROW_LIMIT = 5_000;

export interface LoadOptions {
  /** How much to load. By default a Layer is loaded whole up to `WHOLE_LAYER_ROW_LIMIT` rows, else by visible area. */
  readonly load?: LoadMode;
}

export interface LoadedFeatures<P extends Record<string, unknown>> extends CollectedFeatures<P> {
  readonly loadedRows: LoadedRows;
}

/** What narrows a load: a filter on top of the query, and the visible area or a geometry in its place. */
export interface RowScope {
  readonly filter?: FilterExpr | null;
  readonly visibleArea?: BBox | null;
  readonly intersects?: Geometry | null;
}

type CountQuery = Parameters<HonuaSource["count"]>[0];
type RowReader<P extends Record<string, unknown>> = {
  readonly source: HonuaSource<P>;
  readonly query: HonuaQuery;
  readonly signal: AbortSignal;
  /** Number of rows that match the query in the whole Layer, or null when the source cannot tell. */
  readonly countRows: () => Promise<number | null>;
};

interface Count {
  readonly key: string;
  readonly total: Promise<number | null>;
  readonly stop: AbortController;
  readonly signal: AbortSignal;
}

const hasGeometryFilter = ({ intersects, within, contains }: HonuaQuery) => Boolean(intersects ?? within ?? contains);

const either = (caller: AbortSignal | undefined, own: AbortSignal) => (caller ? AbortSignal.any([caller, own]) : own);

/** The extent that a source declares, when it is in longitude and latitude. */
export function lonLatExtent(metadata: SourceMetadata | null): BBox | null {
  const { bbox, crs } = metadata ?? {};
  return bbox && (crs ? isLonLat(crs) : fitsDegrees(bbox)) ? flatBBox(bbox) : null;
}

const WORLD: BBox = [-180, -90, 180, 90];

/** The west and the east side on one line of longitudes. A box around the whole world has no other sides. */
function lngRange([west, , side]: readonly number[]): readonly [number, number] {
  const east = side < west ? side + 360 : side;
  return east - west >= 360 ? [-180, 180] : [west, east];
}

/** The part of the visible area inside the query's own area, or null when they do not touch. */
function overlap(area: BBox, own: BBox = WORLD): BBox | null {
  const [seen, owned] = [flatBBox(area), flatBBox(own)];
  const [lower, upper] = [Math.max(-90, seen[1], owned[1]), Math.min(90, seen[3], owned[3])];
  const [west, east] = lngRange(seen);
  const [ownWest, ownEast] = lngRange(owned);
  const isWorld = ownEast - ownWest >= 360;
  // The own area comes back with every turn around the world.
  const parts = [-360, 0, 360]
    .map((turn) => (isWorld ? [west, east] : [Math.max(west, ownWest + turn), Math.min(east, ownEast + turn)]))
    .filter(([from, to]) => from <= to);
  if (!parts.length || lower > upper) return null;
  // Two parts are no box, and the own area holds them both.
  const [from, to] = isWorld || parts.length === 1 ? parts[0] : [ownWest, ownEast];
  return [from, lower, to, upper];
}

async function countOf(source: HonuaSource<any>, query: HonuaQuery, signal?: AbortSignal): Promise<number | null> {
  const { where, filter: expr, bbox, intersects, within, contains, time } = query;
  const scope: CountQuery = { where, filter: expr, bbox, intersects, within, contains, time };
  try {
    return await source.count(scope, { signal });
  } catch (error) {
    if (error instanceof HonuaCapabilityNotSupportedError) return null;
    throw error;
  }
}

function describe<P extends Record<string, unknown>>(
  rows: CollectedFeatures<P>,
  rowsTotal: number | null,
  partialReason: LoadedRows["partialReason"],
): LoadedFeatures<P> {
  const rowsLoaded = rows.features.length;
  return { ...rows, loadedRows: { rowsLoaded, rowsTotal: partialReason ? rowsTotal : rowsLoaded, partialReason } };
}

async function readPage<P extends Record<string, unknown>>(reader: RowReader<P>): Promise<LoadedFeatures<P>> {
  const { source, query, signal, countRows } = reader;
  const page = await source.query(query, { signal });
  const isPartial = page.truncated || Boolean(query.offset);
  return describe(page, isPartial ? await countRows() : null, isPartial ? "page" : null);
}

async function readAll<P extends Record<string, unknown>>(reader: RowReader<P>): Promise<LoadedFeatures<P>> {
  const { source, query, signal, countRows } = reader;
  const rows = await queryAll(source, query, { signal });
  const isPartial = rows.truncated || Boolean(query.offset);
  return describe(rows, isPartial ? await countRows() : null, isPartial ? "limit" : null);
}

/** A map shows degrees, so a source that refuses its area for that has rows that the map cannot draw. */
async function explainRefusedArea(source: HonuaSource<any>, refusal: unknown, signal: AbortSignal): Promise<never> {
  if (refusal instanceof HonuaCapabilityNotSupportedError) {
    const described = await source.inspect({ signal }).catch(() => null);
    if (described) await requireDrawable(source, { crs: described.crs ?? null, features: [] }, signal);
  }
  throw refusal;
}

async function readVisibleArea<P extends Record<string, unknown>>(
  reader: RowReader<P>,
  area: BBox,
): Promise<LoadedFeatures<P>> {
  const { source, query, signal, countRows } = reader;
  const bbox = overlap(area, query.bbox);
  const areaQuery = { ...query, limit: query.limit ?? VISIBLE_AREA_ROW_LIMIT, ...(bbox && { bbox }) };
  const readNothing = async () => ({ ...(await source.query({ ...query, limit: 0 }, { signal })), truncated: false });
  const [rows, rowsTotal] = await Promise.all([
    bbox
      ? queryAll(source, areaQuery, { signal }).catch((error) => explainRefusedArea(source, error, signal))
      : readNothing(),
    countRows(),
  ]);
  const isWhole = !rows.truncated && rows.features.length === rowsTotal;
  return describe(rows, rowsTotal, isWhole ? null : rows.truncated ? "limit" : "viewport");
}

/**
 * Loads one source for a map or a dashboard. It keeps the query, and builds every request from it and the current
 * scope. A newer load cancels the one before it, whose result is then `null`.
 */
export class RowLoader<P extends Record<string, unknown> = Record<string, unknown>> {
  readonly #source: HonuaSource<P>;
  readonly #query: HonuaQuery;
  #mode: LoadMode | null;
  #hasOwnArea: boolean;
  #current: AbortController | null = null;
  #counted: Count | null = null;

  constructor(source: HonuaSource<P>, { load, ...query }: HonuaQuery & LoadOptions = {}) {
    this.#source = source;
    this.#query = query;
    this.#mode = load ?? null;
    this.#hasOwnArea = hasGeometryFilter(query);
  }

  /** Null until the first load has settled how much to load. */
  get mode(): LoadMode | null {
    return this.#mode;
  }

  /** Rows inside an area of the query itself stay the same when the map moves. */
  get followsVisibleArea(): boolean {
    return this.#mode === "viewport" && !this.#hasOwnArea;
  }

  cancel(): void {
    this.#current?.abort();
    this.#current = null;
    this.forgetCount();
  }

  /** The rows of the Layer changed, so the next load counts them again. */
  forgetCount(): void {
    this.#counted?.stop.abort();
    this.#counted = null;
  }

  async load(scope: RowScope = {}, signal?: AbortSignal): Promise<LoadedFeatures<P> | null> {
    this.#current?.abort();
    const current = new AbortController();
    this.#current = current;
    try {
      const rows = await this.#read(scope, either(signal, current.signal), signal);
      return this.#current === current ? rows : null;
    } catch (error) {
      if (this.#current !== current) return null;
      throw error;
    }
  }

  /** Settle how much to load, without loading rows where the source can count them. */
  async settleMode(signal?: AbortSignal): Promise<LoadMode> {
    if (this.#mode) return this.#mode;
    const total = await countOf(this.#source, this.#query, signal);
    const isWhole =
      total === null ? !(await this.#source.query(this.#query, { signal })).truncated : total <= WHOLE_LAYER_ROW_LIMIT;
    this.#mode ??= isWhole ? "all" : "viewport";
    return this.#mode;
  }

  async #read(scope: RowScope, signal: AbortSignal, caller?: AbortSignal): Promise<LoadedFeatures<P>> {
    const mode = await this.settleMode(signal);
    signal.throwIfAborted();
    const query = this.#narrow(scope);
    this.#hasOwnArea = hasGeometryFilter(query);
    const reader = { source: this.#source, query, signal, countRows: () => this.#countRows(query, signal, caller) };
    if (mode === "all") return readAll(reader);
    if (mode === "viewport" && this.#hasOwnArea) {
      return readAll({ ...reader, query: { ...query, limit: query.limit ?? VISIBLE_AREA_ROW_LIMIT } });
    }
    return mode === "viewport" && scope.visibleArea ? readVisibleArea(reader, scope.visibleArea) : readPage(reader);
  }

  #narrow({ filter: expr, intersects }: RowScope): HonuaQuery {
    const own = this.#query;
    const combined = own.filter && expr ? filter.and(own.filter, expr) : (expr ?? own.filter);
    return { ...own, ...(combined && { filter: combined }), ...(intersects && { intersects }) };
  }

  /** Moving the visible area does not change the total, so one count serves until the filter changes. */
  async #countRows(query: HonuaQuery, current: AbortSignal, caller?: AbortSignal): Promise<number | null> {
    // A load that was overtaken must not take the count away from the newer one.
    current.throwIfAborted();
    const key = JSON.stringify([query.filter, query.intersects]);
    if (this.#counted?.key !== key || this.#counted.signal.aborted) {
      this.#counted?.stop.abort();
      const stop = new AbortController();
      const signal = either(caller, stop.signal);
      const total = countOf(this.#source, query, signal);
      const counted = { key, total, stop, signal };
      this.#counted = counted;
      total.catch(() => {
        if (this.#counted === counted) this.#counted = null;
      });
    }
    return this.#counted!.total;
  }
}

/**
 * Load a source and say how much of it was loaded. With `load: "viewport"` the visible area is the query's `bbox`.
 * Without `load`, a Layer of up to `WHOLE_LAYER_ROW_LIMIT` rows is loaded whole. A larger one is loaded by its
 * visible area, or by its first page when the query has no `bbox`.
 */
export async function loadFeatures<P extends Record<string, unknown>>(
  source: HonuaSource<P>,
  query: HonuaQuery & LoadOptions = {},
  options: { readonly signal?: AbortSignal } = {},
): Promise<LoadedFeatures<P>> {
  const { bbox, ...rest } = query;
  if (query.load === "viewport" && !bbox) {
    throw new HonuaValidationError('Loading by visible area needs the area. Set `bbox`, or use load: "page"');
  }
  // A source is asked for the area of the query and the visible area together, or says that it cannot.
  const isWindow = query.load === "viewport" && !hasGeometryFilter(rest);
  const loader = new RowLoader(source, isWindow ? rest : query);
  const loaded = await loader.load({ visibleArea: bbox }, options.signal);
  return loaded!;
}
