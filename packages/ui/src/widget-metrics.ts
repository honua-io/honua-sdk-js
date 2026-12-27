import { type FilterExpr, evaluateFilter } from "@honua/sdk";
import {
  type GroupSummary,
  aggregateMetric,
  choosesStoredValues,
  isUnknownGroup,
  largestFirst,
} from "@honua/sdk/cartography";
import type { QueryFeature } from "@honua/sdk/query";
import { type WidgetAggregationResult, makeMetric } from "./context-aggregation.js";
import type { ChartGroupDatum, MetricResult, MetricStat } from "./types.js";

type Metric = Omit<MetricResult, "status">;

const UNKNOWN_COLOR = "#cbd5e1";

export const UNKNOWN_METRIC: Metric = makeMetric(Number.NaN, Number.NaN, [Number.NaN, Number.NaN]);

/** The number of rows is only known when the answer gives it, or when it is what was asked for. */
export function metricOfAnswer(stat: MetricStat, answer: WidgetAggregationResult): Metric {
  const value = answer.value ?? Number.NaN;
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
  const statisticOf = (rows: readonly QueryFeature[]) => aggregateMetric(rows, stat, field) ?? Number.NaN;
  return makeMetric(statisticOf(active), statisticOf(base), [active.length, total]);
}

interface GroupStyle {
  /** The filter that is set by a choice in this widget. */
  readonly activeFilter: FilterExpr | null | undefined;
  readonly field: string;
  readonly colorOf: (storedValue: string, index: number) => string;
}

/** Largest first, each with its share of the total. */
export function describeGroups(groups: readonly GroupSummary[], style: GroupStyle): ChartGroupDatum[] {
  const sorted = [...groups].sort(largestFirst);
  const total = sorted.reduce(
    (sum, { value }) => sum + (typeof value === "number" && Number.isFinite(value) ? Math.max(0, value) : 0),
    0,
  );
  return sorted.map((group, index) => ({
    ...group,
    share: total > 0 && typeof group.value === "number" && Number.isFinite(group.value) ? group.value / total : 0,
    color: isUnknownGroup(group) ? UNKNOWN_COLOR : style.colorOf(`${group.storedValues[0]}`, index),
    active: choosesStoredValues(style.activeFilter, style.field, group.storedValues),
  }));
}
