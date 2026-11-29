/**
 * Several dashboard figures over one source and one shared filter state, requested together.
 *
 * Count, sum, mean, min and max share one aggregate request when the source pushes aggregates
 * down; grouped counts and distinct values take one request per field, and each histogram takes
 * one. Without aggregate pushdown every scalar figure falls back to its own request. The result
 * reports how many requests the batch sent.
 *
 * @experimental
 * @module
 */

import type { AggregationFn, AggregationMetric } from "../contract/types.js";
import type {
  WidgetFormulasRequest,
  WidgetFormulasResult,
  WidgetSource,
  WidgetSourceOrderBy,
  WidgetSourceProjection,
} from "../contract/widget-source.js";
import type { ExplorationState } from "../exploration/types.js";
import { type AnalyticsStatisticsMode, analyticsStatisticProjection } from "./statistics.js";
import type { AnalyticsArtifact, AnalyticsOrdering } from "./types.js";
import {
  type AcceptWidgetArtifactOptions,
  acceptWidgetAggregateArtifact,
  acceptWidgetCategoriesArtifact,
  acceptWidgetHistogramArtifact,
} from "./widget-source-bridge.js";

export type AnalyticsScalarFigureKind = "sum" | "mean" | "min" | "max";

/** One figure of a batch. `distinct` lists a field's values in value order; `grouped-count` counts per value. */
export type AnalyticsBatchFigure =
  | { readonly kind: "count" }
  | { readonly kind: AnalyticsScalarFigureKind; readonly field: string }
  | { readonly kind: "distinct"; readonly field: string; readonly limit?: number }
  | {
      readonly kind: "grouped-count";
      readonly field: string;
      readonly limit?: number;
      readonly orderBy?: WidgetSourceOrderBy;
    }
  | {
      readonly kind: "histogram";
      readonly field: string;
      readonly bins?: number;
      readonly min?: number;
      readonly max?: number;
    };

/** Figures keyed by the id each artifact is returned under. */
export type AnalyticsBatchFigures = Readonly<Record<string, AnalyticsBatchFigure>>;

export interface AnalyticsStatisticsBatch {
  /** One accepted artifact per figure id; each lineage is `${artifactId}:${figureId}`. */
  readonly artifacts: Readonly<Record<string, AnalyticsArtifact>>;
  /** Requests the batch sent: 1 when every figure shared one aggregate request. */
  readonly requests: number;
}

export interface AnalyticsStatisticsBatchOptions extends Omit<AcceptWidgetArtifactOptions, "artifactId"> {
  /** Lineage prefix of the batch; each figure's clauses are left out of its own projection. */
  readonly artifactId: string;
  /** @default "whole-layer" */
  readonly mode?: AnalyticsStatisticsMode;
}

export interface RequestAnalyticsStatisticsOptions extends AnalyticsStatisticsBatchOptions {
  /** Shared exploration state to project. Omit for unfiltered whole-layer figures. */
  readonly state?: ExplorationState;
  readonly signal?: AbortSignal;
}

const AGGREGATION_FUNCTIONS: Readonly<Record<"count" | AnalyticsScalarFigureKind, AggregationFn>> = {
  count: "count",
  sum: "sum",
  mean: "avg",
  min: "min",
  max: "max",
};

/** The order a category response arrives in, declared so the accepted artifact can verify it. */
const CATEGORY_ORDERING: Readonly<Record<WidgetSourceOrderBy, AnalyticsOrdering>> = {
  "count-desc": { by: "value", direction: "desc", tieBreak: "key" },
  "count-asc": { by: "value", direction: "asc", tieBreak: "key" },
  "metric-desc": { by: "value", direction: "desc", tieBreak: "key" },
  "metric-asc": { by: "value", direction: "asc", tieBreak: "key" },
  "value-asc": { by: "label", direction: "asc" },
  "value-desc": { by: "label", direction: "desc" },
};

type FigureEntry = readonly [id: string, figure: AnalyticsBatchFigure];
type ScalarFigure = Extract<AnalyticsBatchFigure, { readonly kind: "count" | AnalyticsScalarFigureKind }>;
type GroupedFigure = Extract<AnalyticsBatchFigure, { readonly kind: "distinct" | "grouped-count" }>;
type HistogramFigure = Extract<AnalyticsBatchFigure, { readonly kind: "histogram" }>;

interface BatchCall {
  readonly widgets: WidgetSource;
  readonly options: RequestAnalyticsStatisticsOptions;
}

interface FigureResult {
  readonly artifacts: readonly (readonly [string, AnalyticsArtifact])[];
  readonly requests: number;
}

/** Request every figure once and return them together with the number of requests sent. */
export async function requestAnalyticsStatistics(
  widgets: WidgetSource,
  figures: AnalyticsBatchFigures,
  options: RequestAnalyticsStatisticsOptions,
): Promise<AnalyticsStatisticsBatch> {
  const entries: readonly FigureEntry[] = Object.entries(figures);
  const call: BatchCall = { widgets, options };
  const scalars = entries.filter(
    (entry): entry is readonly [string, ScalarFigure] => entry[1].kind in AGGREGATION_FUNCTIONS,
  );
  const grouped = entries.filter((entry): entry is readonly [string, GroupedFigure] => isGrouped(entry[1]));
  const histograms = entries.filter(
    (entry): entry is readonly [string, HistogramFigure] => entry[1].kind === "histogram",
  );
  const results = await Promise.all([
    requestScalars(call, scalars),
    ...groupByRequest(call, grouped).map((group) => requestGrouped(call, group)),
    ...histograms.map((entry) => requestHistogram(call, entry)),
  ]);
  return {
    artifacts: Object.fromEntries(results.flatMap((result) => result.artifacts)),
    requests: results.reduce((total, result) => total + result.requests, 0),
  };
}

function isGrouped(figure: AnalyticsBatchFigure): figure is GroupedFigure {
  return figure.kind === "distinct" || figure.kind === "grouped-count";
}

function figureArtifactId(options: AnalyticsStatisticsBatchOptions, id: string): string {
  return `${options.artifactId}:${id}`;
}

function acceptOptionsFor(options: RequestAnalyticsStatisticsOptions, id: string): AcceptWidgetArtifactOptions {
  const { state: _state, signal: _signal, mode: _mode, ...accept } = options;
  return { ...accept, artifactId: figureArtifactId(options, id) };
}

/** The projection one request runs with; `lineage` names whose clauses it leaves out. */
function projectionFor(call: BatchCall, lineage: string): WidgetSourceProjection | undefined {
  const { state, mode } = call.options;
  return state
    ? analyticsStatisticProjection(state, call.widgets.source.descriptor.id, { artifactId: lineage, mode })
    : undefined;
}

function requestBase(call: BatchCall, lineage: string) {
  const projection = projectionFor(call, lineage);
  const { signal } = call.options;
  return { ...(projection ? { projection } : {}), ...(signal ? { signal } : {}) };
}

async function requestScalars(
  call: BatchCall,
  scalars: readonly (readonly [string, ScalarFigure])[],
): Promise<FigureResult> {
  if (scalars.length === 0) return { artifacts: [], requests: 0 };
  const metrics = scalars.map(
    ([, figure]): AggregationMetric => ({
      fn: AGGREGATION_FUNCTIONS[figure.kind],
      field: figure.kind === "count" ? "*" : figure.field,
    }),
  );
  const formulas = await requestFormulas(call.widgets, { ...requestBase(call, call.options.artifactId), metrics });
  return {
    artifacts: scalars.map(([id], index) => [
      id,
      acceptWidgetAggregateArtifact([formulas.results[index]], acceptOptionsFor(call.options, id)),
    ]),
    requests: formulas.requests,
  };
}

async function requestFormulas(widgets: WidgetSource, request: WidgetFormulasRequest): Promise<WidgetFormulasResult> {
  if (widgets.formulas) return widgets.formulas(request);
  const { metrics, ...shared } = request;
  const results = await Promise.all(metrics.map((metric) => widgets.formula({ ...shared, metric })));
  return { results, requests: results.length };
}

interface GroupedRequest {
  readonly field: string;
  readonly limit?: number;
  readonly orderBy: WidgetSourceOrderBy;
  readonly ids: readonly string[];
}

/** Figures that ask the same field in the same order share one request. */
function groupByRequest(
  call: BatchCall,
  grouped: readonly (readonly [string, GroupedFigure])[],
): readonly GroupedRequest[] {
  const requests = new Map<string, GroupedRequest>();
  for (const [id, figure] of grouped) {
    const orderBy = figure.kind === "distinct" ? "value-asc" : (figure.orderBy ?? "count-desc");
    const key = JSON.stringify([
      figure.field,
      figure.limit,
      orderBy,
      projectionFor(call, figureArtifactId(call.options, id)),
    ]);
    const shared = requests.get(key);
    requests.set(key, { field: figure.field, limit: figure.limit, orderBy, ids: [...(shared?.ids ?? []), id] });
  }
  return [...requests.values()];
}

async function requestGrouped(call: BatchCall, group: GroupedRequest): Promise<FigureResult> {
  const [first] = group.ids;
  const response = await call.widgets.categories({
    ...requestBase(call, figureArtifactId(call.options, first)),
    field: group.field,
    orderBy: group.orderBy,
    ...(group.limit === undefined ? {} : { limit: group.limit }),
  });
  return {
    artifacts: group.ids.map((id) => [
      id,
      acceptWidgetCategoriesArtifact(response, {
        ordering: CATEGORY_ORDERING[group.orderBy],
        ...acceptOptionsFor(call.options, id),
      }),
    ]),
    requests: 1,
  };
}

async function requestHistogram(
  call: BatchCall,
  [id, figure]: readonly [string, HistogramFigure],
): Promise<FigureResult> {
  const { kind: _kind, ...histogram } = figure;
  const response = await call.widgets.histogram({
    ...requestBase(call, figureArtifactId(call.options, id)),
    ...histogram,
  });
  return {
    artifacts: [[id, acceptWidgetHistogramArtifact(response, acceptOptionsFor(call.options, id))]],
    requests: 1,
  };
}
