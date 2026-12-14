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

export interface WidgetAggregationProvider {
  aggregate?(req: WidgetAggregationRequest): WidgetAggregationResult | Promise<WidgetAggregationResult | null> | null;
}

declare module "./types.js" {
  interface ExplorationSnapshot {
    readonly rasterStats?: RasterBandStats | null;
  }
}

export interface AggregationScope {
  readonly filter: FilterExpr | null;
  readonly spatialFilters: readonly Geometry[];
  readonly extent: BBox | null;
  readonly searchText: string;
}

export type AggregationStore = [
  provider: WidgetAggregationProvider | null,
  version: number,
  cache: Map<string, readonly [number, WidgetAggregationResult | null]>,
  onResolve: () => void,
  onError: (detail: string) => void,
];

export function getFeatureId(feature: Feature | null | undefined, fallbackIndex?: number): string {
  if (!feature) return "";
  const p = feature.properties as Record<string, unknown> | null | undefined;
  const c = feature.id ?? p?.id ?? p?.tmk ?? p?.unitId ?? p?.assetId ?? p?.code ?? p?.name;
  return c != null && String(c) !== "" ? String(c) : fallbackIndex !== undefined ? `feature-${fallbackIndex}` : "";
}

export const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export const combineFilterExprs = (exprs: readonly FilterExpr[]): FilterExpr | null =>
  exprs.length === 0 ? null : exprs.length === 1 ? exprs[0] : filter.and(...exprs);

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
    deltaPct: baseline !== 0 ? (delta / Math.abs(baseline)) * 100 : null,
    count: counts[0],
    totalCount: counts[1],
  };
}

export function runWidgetAggregation(
  store: AggregationStore,
  req: WidgetAggregationQuery,
  scope: AggregationScope,
): WidgetAggregationResult | null {
  const provider = store[0];
  if (!provider?.aggregate) return null;
  const slot = JSON.stringify(req);
  const cached = store[2].get(slot);
  const ver = store[1];
  if (cached?.[0] === ver) return cached[1];
  const prev = cached?.[1] ?? null;
  const put = (res: WidgetAggregationResult | null) => store[2].set(slot, [ver, res]);
  const fail = (err: unknown) => {
    put(prev);
    store[4](errMsg(err));
  };
  try {
    const out = provider.aggregate({ ...req, ...scope });
    if (out && "then" in out) {
      put(prev);
      out.then(
        (res) => {
          if (store[1] === ver) {
            put(res ?? null);
            store[3]();
          }
        },
        (err) => store[1] === ver && fail(err),
      );
      return prev;
    }
    put(out ?? null);
    return out ?? null;
  } catch (err) {
    fail(err);
    return prev;
  }
}
