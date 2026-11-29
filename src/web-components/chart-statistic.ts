/**
 * Feeds `<honua-chart>` from a watched statistic, so a chart and the indicators beside it read
 * the same batch.
 */

import type { HonuaIndicatorStatistic } from "./indicator.js";
import { type HonuaPanelStatisticSource, unappliedFilterText } from "./panel-statistics.js";
import type { HonuaChartDatum, HonuaChartModel, HonuaComponentStatus } from "./types.js";

/** The figure `<honua-chart>` queries for itself when an exploration context binds it. */
export interface HonuaChartStatisticSource extends HonuaPanelStatisticSource {
  /** @default the artifact title, then the measure label */
  readonly title?: string;
  /** @default "bar" */
  readonly kind?: HonuaChartModel["kind"];
}

/** The part of `<honua-chart>` the binding writes. */
export interface HonuaChartStatisticTarget {
  chartModel: HonuaChartModel | undefined;
}

export interface HonuaChartStatisticOptions {
  readonly id: string;
  /** @default the artifact title, then the measure label */
  readonly title?: string;
  /** @default "bar" */
  readonly kind?: HonuaChartModel["kind"];
}

interface ChartableMark {
  readonly label?: string;
  readonly value: number | null;
  /** A category's raw field value. */
  readonly filterValue?: unknown;
  /** A histogram bin's range. */
  readonly min?: number;
  readonly max?: number;
}

interface ChartableArtifact {
  readonly title?: string;
  readonly measure: { readonly label?: string };
  readonly marks: readonly ChartableMark[];
}

/** One mark as a chart datum that keeps the raw category value or bin range its selection filters on. */
function chartDatum(mark: ChartableMark & { readonly value: number }): HonuaChartDatum {
  const { filterValue, min, max } = mark;
  const key = typeof filterValue === "string" || typeof filterValue === "number" ? { key: filterValue } : {};
  const bin = typeof min === "number" && typeof max === "number" ? { bin: { min, max } } : {};
  return { label: mark.label ?? "", value: mark.value, ...key, ...bin };
}

const CHART_STATUS: Readonly<Record<HonuaIndicatorStatistic["status"], HonuaComponentStatus>> = {
  loading: "loading",
  ready: "ready",
  error: "error",
  disposed: "idle",
};

function chartMarks(statistic: HonuaIndicatorStatistic): NonNullable<HonuaChartModel["data"]> {
  if (statistic.status === "error") return [];
  const artifact = statistic.artifact as ChartableArtifact | undefined;
  return (artifact?.marks ?? []).flatMap((mark) =>
    typeof mark.value === "number" ? [chartDatum({ ...mark, value: mark.value })] : [],
  );
}

/** Write each statistic snapshot into the chart as labelled marks, or the failure in words; returns an unsubscribe. */
export function bindHonuaChartToStatistic(
  chart: HonuaChartStatisticTarget,
  statistic: HonuaIndicatorStatistic,
  options: HonuaChartStatisticOptions,
): () => void {
  const render = (): void => {
    const artifact = statistic.artifact as ChartableArtifact | undefined;
    chart.chartModel = {
      id: options.id,
      title: options.title ?? artifact?.title ?? artifact?.measure.label ?? options.id,
      kind: options.kind ?? "bar",
      status: CHART_STATUS[statistic.status],
      ...(statistic.status === "error"
        ? { message: unappliedFilterText(statistic.error) ?? "The chart data could not be loaded." }
        : {}),
      data: chartMarks(statistic),
    };
  };
  return statistic.subscribe(render);
}
