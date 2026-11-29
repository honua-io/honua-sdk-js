/**
 * Feeds `<honua-chart>` from a watched statistic, so a chart and the indicators beside it read
 * the same batch.
 */

import type { HonuaIndicatorStatistic } from "./indicator.js";
import type { HonuaChartModel, HonuaComponentStatus } from "./types.js";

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

interface ChartableArtifact {
  readonly title?: string;
  readonly measure: { readonly label?: string };
  readonly marks: readonly { readonly label?: string; readonly value: number | null }[];
}

const CHART_STATUS: Readonly<Record<HonuaIndicatorStatistic["status"], HonuaComponentStatus>> = {
  loading: "loading",
  ready: "ready",
  error: "error",
  disposed: "idle",
};

/** Write each statistic snapshot into the chart as labelled bars; returns an unsubscribe. */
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
      data: (artifact?.marks ?? []).flatMap((mark) =>
        typeof mark.value === "number" ? [{ label: mark.label ?? "", value: mark.value }] : [],
      ),
    };
  };
  return statistic.subscribe(render);
}
