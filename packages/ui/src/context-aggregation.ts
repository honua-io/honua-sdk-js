import { filter } from "@honua/sdk";
import type { FilterExpr } from "@honua/sdk";
import { computeGeometryBBox } from "@honua/sdk/geometry";
import type { BBox, Feature, Geometry } from "geojson";
import type { LayerEntry, MetricResult, MetricStat } from "./types.js";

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
  readonly value?: number;
  readonly baseline?: number;
  readonly count?: number;
  readonly totalCount?: number;
  readonly groups?: readonly { readonly category: string; readonly value: number; readonly count: number }[];
  readonly bins?: readonly { readonly min: number; readonly max: number; readonly count: number }[];
  readonly points?: readonly {
    readonly time: number;
    readonly label?: string;
    readonly value: number;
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
  readonly features: readonly Feature[];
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
];

export type AggregationStore = [
  provider: WidgetAggregationProvider | null,
  version: number,
  cache: Map<string, AggregationCacheEntry>,
  onResolve: () => void,
  onError: (detail: string) => void,
];

export function getFeatureId(feature: Feature | null | undefined, fallbackIndex?: number): string {
  if (!feature) return "";
  const p = feature.properties as Record<string, unknown> | null | undefined;
  const c = feature.id ?? p?.id ?? p?.tmk ?? p?.unitId ?? p?.assetId ?? p?.code ?? p?.name;
  return c != null && `${c}` ? `${c}` : fallbackIndex !== undefined ? `feature-${fallbackIndex}` : "";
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

export const filterFeaturesByExtent = (features: readonly Feature[], extent: BBox | null): Feature[] =>
  extent
    ? features.filter((f) => {
        const b = computeGeometryBBox(f.geometry);
        return !!b && bboxesIntersect(b, extent);
      })
    : [...features];

export function makeMetric(value: number, baseline: number, counts: readonly [number, number]): MetricResult {
  const delta = value - baseline;
  return {
    value,
    baseline,
    delta,
    deltaPct: baseline ? (delta / Math.abs(baseline)) * 100 : null,
    count: counts[0],
    totalCount: counts[1],
  };
}

export function upsertBy<T>(list: readonly T[], match: (item: T) => boolean, item: T): T[] {
  const i = list.findIndex(match);
  return i >= 0 ? list.map((x, idx) => (idx === i ? item : x)) : [...list, item];
}

export function nextAggregationStore(store: AggregationStore, mode?: "clear"): AggregationStore {
  for (const entry of store[2].values()) entry[3]?.abort();
  return [store[0], store[1] + 1, mode === "clear" ? new Map() : store[2], store[3], store[4]];
}

function runCachedQuery<T extends WidgetAggregationResult | TablePageResult>(
  store: AggregationStore,
  slotKey: readonly [slot: string, key?: string],
  invoke: (signal?: AbortSignal) => T | Promise<T | null> | null,
): T | null {
  const [slot, key] = slotKey;
  const ver = store[1];
  const cached = store[2].get(slot);
  if (cached?.[0] === ver && cached[2] === key) return cached[1] as T | null;
  cached?.[3]?.abort();
  const ctrl = key ? new AbortController() : undefined;
  const prev = (cached?.[1] as T | null) ?? null;
  const put = (res: T | null, active?: AbortController) => store[2].set(slot, [ver, res, key, active]);
  const fail = (err: unknown) => {
    put(prev);
    store[4](errMsg(err));
    return prev;
  };
  const live = () => store[1] === ver && (!ctrl || store[2].get(slot)?.[3] === ctrl);
  try {
    const out = invoke(ctrl?.signal);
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
    return out ?? null;
  } catch (err) {
    return fail(err);
  }
}

export function runWidgetAggregation(
  store: AggregationStore,
  req: WidgetAggregationQuery,
  getScope: () => AggregationScope,
): WidgetAggregationResult | null {
  const agg = store[0];
  return agg?.aggregate
    ? runCachedQuery(store, [JSON.stringify(req)], () => agg.aggregate!({ ...req, ...getScope() }))
    : null;
}

export function runTablePageQuery(
  store: AggregationStore,
  query: TablePageQuery,
  getScope: () => AggregationScope,
): TablePageResult | null {
  const agg = store[0];
  return agg?.queryPage
    ? runCachedQuery(store, [`p:${query.slotId ?? ""}`, JSON.stringify(query)], (signal) =>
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
