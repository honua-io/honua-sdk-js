import { type FilterExpr, evaluateFilter } from "@honua/sdk";
import { aggregateMetric } from "@honua/sdk/cartography";
import type { QueryFeature } from "@honua/sdk/query";
import { type WidgetAggregationResult, makeMetric } from "./context-aggregation.js";
import type { ChartGroupDatum, MetricResult, MetricStat } from "./types.js";

type Metric = Omit<MetricResult, "status">;
type Group = NonNullable<WidgetAggregationResult["groups"]>[number];

const UNKNOWN_CATEGORY = "Unknown";
const UNKNOWN_COLOR = "#cbd5e1";

export const UNKNOWN_METRIC: Metric = makeMetric(Number.NaN, Number.NaN, [Number.NaN, Number.NaN]);

/** The number of rows is only known when the answer gives it, or when it is what was asked for. */
export function metricOfAnswer(stat: MetricStat, value: number, answer: WidgetAggregationResult): Metric {
  const count = answer.count ?? (stat === "count" ? value : Number.NaN);
  return makeMetric(value, answer.baseline ?? value, [count, answer.totalCount ?? count]);
}

export function metricOfRows(
  { stat, field, where }: { readonly stat: MetricStat; readonly field?: string; readonly where?: FilterExpr | null },
  visible: readonly QueryFeature[],
  all: readonly QueryFeature[],
): Metric {
  const pick = (list: readonly QueryFeature[]) => (where ? list.filter((row) => evaluateFilter(row, where)) : list);
  const [active, base] = [pick(visible), pick(all)];
  const total = where ? visible.length : all.length;
  return makeMetric(aggregateMetric(active, stat, field), aggregateMetric(base, stat, field), [active.length, total]);
}

export function groupRows(
  rows: readonly QueryFeature[],
  { groupBy, stat, valueField }: { readonly groupBy: string; readonly stat: MetricStat; readonly valueField?: string },
): Group[] {
  const byCategory = new Map<string, QueryFeature[]>();
  for (const row of rows) {
    const raw = row.properties?.[groupBy];
    const category = raw == null || raw === "" ? UNKNOWN_CATEGORY : `${raw}`;
    (byCategory.get(category) ?? byCategory.set(category, []).get(category)!).push(row);
  }
  return [...byCategory].map(([category, items]) => ({
    category,
    count: items.length,
    value: aggregateMetric(items, stat, valueField),
  }));
}

/** Largest first, each with its share of the total. */
export function describeGroups(
  groups: readonly Group[],
  { activeCategory, colorOf }: { activeCategory: string | null; colorOf: (category: string, index: number) => string },
): ChartGroupDatum[] {
  const sorted = [...groups].sort((a, b) => b.value - a.value || a.category.localeCompare(b.category));
  const total = sorted.reduce((sum, { value }) => sum + Math.max(0, value), 0);
  return sorted.map((group, index) => ({
    ...group,
    share: total > 0 ? group.value / total : 0,
    color: group.category === UNKNOWN_CATEGORY ? UNKNOWN_COLOR : colorOf(group.category, index),
    active: activeCategory === group.category,
  }));
}
