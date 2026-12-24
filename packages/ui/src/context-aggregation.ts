import { filter } from "@honua/sdk";
import type { FilterExpr } from "@honua/sdk";
import type { GroupSummary } from "@honua/sdk/cartography";
import { computeGeometryBBox } from "@honua/sdk/geometry";
import type { QueryFeature } from "@honua/sdk/query";
import type { BBox, Geometry } from "geojson";
import type { LayerEntry, MetricResult, MetricStat, ReadingStatus } from "./types.js";

export interface RasterBandStats {
  readonly min: number;
  readonly max: number;
  readonly mean: number;
  readonly stdDev?: number;
  readonly count: number;
  readonly histogram?: readonly { readonly min: number; readonly max: number; readonly count: number }[];
}

export type WidgetAggregationKind = MetricStat | "groupBy" | "histogram" | "timeseries";

export interface WidgetAggregationRequest {
  readonly kind: WidgetAggregationKind;
  readonly field?: string;
  readonly valueField?: string;
  readonly stat?: MetricStat;
  readonly bins?: number;
  readonly filter?: FilterExpr | null;
  readonly spatialFilters?: readonly Geometry[];
  readonly extent?: BBox | null;
  readonly searchText?: string;
  readonly where?: FilterExpr | null;
  readonly ignoreFilters?: boolean;
  readonly excludeOwnerId?: string;
  readonly signal?: AbortSignal;
}

export type WidgetAggregationQuery = Omit<
  WidgetAggregationRequest,
  "filter" | "spatialFilters" | "extent" | "searchText"
> & {
  readonly followExtent?: boolean;
};

export interface WidgetAggregationResult {
  /** Null when no row has a value to compute the statistic from. */
  readonly value?: number | null;
  readonly baseline?: number | null;
  readonly count?: number;
  readonly totalCount?: number;
  /** Each category with the stored values of its rows, by which a click on it filters. */
  readonly groups?: readonly GroupSummary[];
  readonly bins?: readonly { readonly min: number; readonly max: number; readonly count: number }[];
  readonly points?: readonly {
    readonly time: number;
    readonly label?: string;
    readonly value: number | null;
    readonly count: number;
  }[];
}

export interface TablePageRequest {
  readonly offset: number;
  readonly limit: number;
  readonly sortBy?: string | null;
  readonly sortDir?: "asc" | "desc";
  readonly fields?: readonly string[];
  readonly filters: FilterExpr | null;
  readonly extent: BBox | null;
  readonly searchText?: string;
  readonly spatialFilters?: readonly Geometry[];
  readonly signal?: AbortSignal;
}

export interface TablePageResult {
  readonly features: readonly QueryFeature[];
  readonly totalCount: number;
  readonly offset: number;
  readonly limit: number;
}

export type TablePageQuery = Omit<
  TablePageRequest,
  "filters" | "extent" | "searchText" | "spatialFilters" | "signal"
> & {
  readonly followExtent?: boolean;
  readonly ignoreFilters?: boolean;
  readonly slotId?: string;
};

export interface WidgetAggregationProvider {
  aggregate?(req: WidgetAggregationRequest): WidgetAggregationResult | Promise<WidgetAggregationResult | null> | null;
  queryPage?(request: TablePageRequest): TablePageResult | Promise<TablePageResult>;
}

declare module "./types.js" {
  interface ExplorationSnapshot {
    readonly rasterStats?: RasterBandStats | null;
  }
}

export interface AggregationScope {
  readonly filter: FilterExpr | null;
  readonly filters: FilterExpr | null;
  readonly spatialFilters: readonly Geometry[];
  readonly extent: BBox | null;
  readonly searchText: string;
}

export type AggregationCacheEntry = readonly [
  ver: number,
  result: WidgetAggregationResult | TablePageResult | null,
  key?: string,
  ctrl?: AbortController,
  error?: string,
];

export type AggregationStore = [
  provider: WidgetAggregationProvider | null,
  version: number,
  cache: Map<string, AggregationCacheEntry>,
  onResolve: () => void,
  onError: (detail: string) => void,
  /** The visible area as a part of the cache key, or nothing for a reader that does not follow it. */
  areaKey: (followExtent?: boolean) => string,
];

export function getFeatureId(feature: QueryFeature | null | undefined, fallbackIndex?: number): string {
  if (!feature) return "";
  const p = feature.properties as Record<string, unknown> | null | undefined;
  const c = feature.id ?? p?.id;
  return c != null && `${c}` ? `${c}` : fallbackIndex !== undefined ? `feature-${fallbackIndex}` : "";
}

const MADE_UP_ID = "honua-row-";
let madeUpIds = 0;

/** A row without an id gets one that no other row on the page has, so that it can be selected. */
export function withId(row: QueryFeature): QueryFeature {
  return getFeatureId(row) ? row : { ...row, id: `${MADE_UP_ID}${++madeUpIds}` };
}

export const isStoredId = (id: string | null): boolean => Boolean(id && !id.startsWith(MADE_UP_ID));

/** What a row holds, as text. JSON cannot write whole numbers of 64 bits. */
const contentOf = ({ geometry, properties }: QueryFeature): string =>
  JSON.stringify([geometry, properties], (_key, value) => (typeof value === "bigint" ? `${value}` : value));

/** The rows that come again, where the one that was selected by an id that the page made up has that id again. */
export function withSelectedId(
  rows: readonly QueryFeature[],
  earlier: readonly QueryFeature[],
  selectedId: string | null,
): readonly QueryFeature[] {
  const selected = isStoredId(selectedId) ? -1 : earlier.findIndex((row) => getFeatureId(row) === selectedId);
  if (selected < 0) return rows;
  const content = contentOf(earlier[selected]);
  const isAlike = (row: QueryFeature) => !storedIdOf(row) && contentOf(row) === content;
  let place = earlier.slice(0, selected).filter(isAlike).length;
  return rows.map((row) => (isAlike(row) && place-- === 0 ? { ...row, id: selectedId! } : row));
}

/** The id that the source gave a row, or an empty text. One that the page made up is never shown, searched or sent. */
export function storedIdOf(row: QueryFeature): string {
  const id = getFeatureId(row);
  return isStoredId(id) ? id : "";
}

export const errMsg = (e: unknown): string => (e instanceof Error ? e.message : `${e}`);

export const combineFilterExprs = (exprs: readonly FilterExpr[]): FilterExpr | null =>
  exprs.length > 1 ? filter.and(...exprs) : (exprs[0] ?? null);

export const bboxesIntersect = (a: BBox, b: BBox): boolean =>
  !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3]);

export const bboxesEqual = (a: BBox | null, b: BBox | null): boolean =>
  a === b || (!!a && !!b && a.every((v, i) => Math.abs(v - b[i]) <= 1e-6));

export const normalizeLayerEntry = (entry: LayerEntry): LayerEntry => {
  const group = entry.group?.trim() || undefined;
  return group === entry.group ? entry : { ...entry, group };
};

export const filterFeaturesByExtent = (features: readonly QueryFeature[], extent: BBox | null): QueryFeature[] =>
  extent
    ? features.filter((f) => {
        const b = computeGeometryBBox(f.geometry);
        return !!b && bboxesIntersect(b, extent);
      })
    : [...features];

export function makeMetric(
  value: number,
  baseline: number,
  counts: readonly [number, number],
): Omit<MetricResult, "status"> {
  const delta = value - baseline;
  return {
    value,
    baseline,
    delta,
    deltaPct: baseline && !Number.isNaN(delta) ? (delta / Math.abs(baseline)) * 100 : null,
    count: counts[0],
    totalCount: counts[1],
  };
}

export function upsertBy<T>(list: readonly T[], match: (item: T) => boolean, item: T): T[] {
  const i = list.findIndex(match);
  return i >= 0 ? list.map((x, idx) => (idx === i ? item : x)) : [...list, item];
}

/** A widget asks while it renders, so that it has an answer again is told afterwards. */
function tellRecovery(store: AggregationStore, previous: AggregationCacheEntry | undefined): void {
  if (previous?.[4] !== undefined) queueMicrotask(store[3]);
}

function runCachedQuery<T extends WidgetAggregationResult | TablePageResult>(
  store: AggregationStore,
  slotKey: readonly [slot: string, key?: string],
  invoke: (signal: AbortSignal) => T | Promise<T | null> | null,
): T | null {
  const [slot, key] = slotKey;
  const ver = store[1];
  const cached = store[2].get(slot);
  if (cached?.[0] === ver && cached[2] === key) return cached[1] as T | null;
  cached?.[3]?.abort();
  const ctrl = new AbortController();
  const prev = (cached?.[1] as T | null) ?? null;
  const put = (res: T | null, active?: AbortController) => store[2].set(slot, [ver, res, key, active]);
  const fail = (err: unknown) => {
    store[2].set(slot, [ver, prev, key, undefined, errMsg(err)]);
    store[4](errMsg(err));
    return prev;
  };
  const live = () => store[1] === ver && store[2].get(slot)?.[3] === ctrl;
  try {
    const out = invoke(ctrl.signal);
    if (out && "then" in out) {
      put(prev, ctrl);
      out.then(
        (res) => {
          if (!live()) return;
          put(res ?? null);
          store[3]();
        },
        (err) => live() && fail(err),
      );
      return prev;
    }
    put(out ?? null);
    tellRecovery(store, cached);
    return out ?? null;
  } catch (err) {
    return fail(err);
  }
}

/** How far the newest question of a widget has come. */
export function readingStatus(store: AggregationStore, slot: string): ReadingStatus {
  const entry = store[2].get(slot);
  if (entry?.[4] !== undefined) return "failed";
  return entry?.[3] ? "loading" : "ready";
}

export const widgetSlot = (req: WidgetAggregationQuery): string => JSON.stringify(req);
export const tableSlot = (slotId = ""): string => `p:${slotId}`;

export function runWidgetAggregation(
  store: AggregationStore,
  req: WidgetAggregationQuery,
  getScope: () => AggregationScope,
): WidgetAggregationResult | null {
  const agg = store[0];
  return agg?.aggregate
    ? runCachedQuery(store, [widgetSlot(req), store[5](req.followExtent)], (signal) =>
        agg.aggregate!({
          ...req,
          ...getScope(),
          signal: req.signal ? AbortSignal.any([req.signal, signal]) : signal,
        }),
      )
    : null;
}

export function runTablePageQuery(
  store: AggregationStore,
  query: TablePageQuery,
  getScope: () => AggregationScope,
): TablePageResult | null {
  const agg = store[0];
  return agg?.queryPage
    ? runCachedQuery(store, [tableSlot(query.slotId), JSON.stringify(query) + store[5](query.followExtent)], (signal) =>
        agg.queryPage!({
          ...query,
          ...getScope(),
          offset: Math.max(0, Math.floor(query.offset)),
          limit: Math.max(1, Math.floor(query.limit)),
          signal,
        }),
      )
    : null;
}
