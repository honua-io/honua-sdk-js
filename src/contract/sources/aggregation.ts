import type { HonuaQueryResponse, HonuaTypedFeature, HonuaTypedQueryResponse } from "../../core/types.js";
import type { AggregationFn, AggregationMetric, AggregationSpec, Result } from "../types.js";

/**
 * Build the GeoServices aggregation fields that must live on the top-level
 * `QueryFeaturesRequest` / `MapLayerQueryRequest`.
 */
export function buildAggregationFields(aggregation: AggregationSpec): {
  outStatistics: ReadonlyArray<Record<string, unknown>>;
  groupByFieldsForStatistics?: string;
  returnGeometry: false;
  aggregateAlias: string | undefined;
} {
  const stats = aggregation.metrics.map((m) => ({
    statisticType: toGeoServicesStatisticType(m.fn),
    onStatisticField: m.field,
    outStatisticFieldName: m.alias ?? `${m.fn}_${m.field}`,
  }));
  const out: {
    outStatistics: ReadonlyArray<Record<string, unknown>>;
    groupByFieldsForStatistics?: string;
    returnGeometry: false;
    aggregateAlias: string | undefined;
  } = {
    outStatistics: stats,
    returnGeometry: false,
    aggregateAlias: stats[0]?.outStatisticFieldName,
  };
  if (aggregation.groupBy && aggregation.groupBy.length > 0) {
    out.groupByFieldsForStatistics = aggregation.groupBy.join(",");
  }
  return out;
}

export function toGeoServicesStatisticType(fn: AggregationFn): string {
  switch (fn) {
    case "stddev":
      return "stddev";
    case "var":
      return "var";
    default:
      return fn;
  }
}

export function aggregateResultFromFeatureLayer<T>(
  response: HonuaTypedQueryResponse<T>,
  _aggregateAlias?: string,
): Result<T> {
  const aggregateRows = (response.features ?? []).map((f) => f.attributes as Record<string, unknown>);
  return {
    features: [],
    exceededTransferLimit: response.exceededTransferLimit ?? false,
    aggregateRows,
    fields: response.fields,
  };
}

export function aggregateResultFromUntyped<T>(response: HonuaQueryResponse, _alias?: string): Result<T> {
  const aggregateRows = (response.features ?? []).map((f) => f.attributes);
  return {
    features: [],
    exceededTransferLimit: response.exceededTransferLimit ?? false,
    aggregateRows,
    fields: response.fields,
  };
}

export function clientSideAggregate<T>(
  features: ReadonlyArray<HonuaTypedFeature<T>>,
  aggregation: AggregationSpec,
): Array<Record<string, unknown>> {
  const groupKeys = aggregation.groupBy ?? [];
  if (groupKeys.length === 0) {
    return [computeMetrics(features, aggregation.metrics)];
  }
  const groups = groupFeaturesByKeys(features, groupKeys);
  return Array.from(groups.values(), (bucket) => buildGroupRow(bucket, groupKeys, aggregation.metrics));
}

function groupFeaturesByKeys<T>(
  features: ReadonlyArray<HonuaTypedFeature<T>>,
  groupKeys: readonly string[],
): Map<string, HonuaTypedFeature<T>[]> {
  const groups = new Map<string, HonuaTypedFeature<T>[]>();
  for (const feature of features) {
    const key = groupKeys.map((field) => String(readField(feature.attributes, field) ?? "")).join("\u0000");
    let bucket = groups.get(key);
    if (!bucket) {
      bucket = [];
      groups.set(key, bucket);
    }
    bucket.push(feature);
  }
  return groups;
}

function buildGroupRow<T>(
  bucket: ReadonlyArray<HonuaTypedFeature<T>>,
  groupKeys: readonly string[],
  metrics: ReadonlyArray<AggregationMetric>,
): Record<string, unknown> {
  const head = bucket[0];
  const row: Record<string, unknown> = {};
  for (const field of groupKeys) {
    row[field] = readField(head.attributes, field);
  }
  return { ...row, ...computeMetrics(bucket, metrics) };
}

export function computeMetrics<T>(
  features: ReadonlyArray<HonuaTypedFeature<T>>,
  metrics: ReadonlyArray<AggregationMetric>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const metric of metrics) {
    const alias = metric.alias ?? `${metric.fn}_${metric.field}`;
    const values = features
      .map((f) => readField(f.attributes, metric.field))
      .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
    out[alias] = applyAggregation({
      fn: metric.fn,
      values,
      totalLength: features.length,
      varianceMode: "population",
    });
  }
  return out;
}

export interface AggregationInput {
  readonly fn: AggregationFn;
  readonly values: readonly number[];
  readonly totalLength: number;
  readonly varianceMode?: "population" | "sample";
}

export function applyAggregation(input: AggregationInput): number {
  const { fn, values, totalLength, varianceMode = "population" } = input;
  if (fn === "count") return totalLength;
  if (values.length === 0) return 0;
  switch (fn) {
    case "sum":
      return values.reduce((a, b) => a + b, 0);
    case "avg":
      return values.reduce((a, b) => a + b, 0) / values.length;
    case "min":
      return values.reduce((a, b) => Math.min(a, b));
    case "max":
      return values.reduce((a, b) => Math.max(a, b));
    case "stddev":
    case "var": {
      const mean = values.reduce((a, b) => a + b, 0) / values.length;
      const denom = values.length - (varianceMode === "sample" ? 1 : 0);
      const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / denom;
      return fn === "var" ? variance : Math.sqrt(variance);
    }
    default:
      return 0;
  }
}

export function readField(attributes: unknown, field: string): unknown {
  if (typeof attributes !== "object" || attributes === null) return undefined;
  return (attributes as Record<string, unknown>)[field];
}
