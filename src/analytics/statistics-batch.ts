/**
 * Several dashboard figures over one source and one shared filter state, requested together.
 *
 * Count, sum, mean, min and max share one aggregate request when the source pushes aggregates
 * down; grouped counts and distinct values take one request per field, and each histogram takes
 * one. Without aggregate pushdown every scalar figure falls back to its own request. A widget source
 * with server figures (`withServerFigures`) instead sends every figure that shares a projection in one
 * request, and a figure the server could not compute fails alone. The result reports how many
 * requests the batch sent.
 *
 * @experimental
 * @module
 */

import type { AggregationFn, AggregationMetric } from "../contract/types.js";
import type {
  WidgetFigure,
  WidgetFigureOutcome,
  WidgetFigureResult,
  WidgetFiguresResult,
} from "../contract/widget-source-figures.js";
import type {
  WidgetCountResult,
  WidgetFormulaResult,
  WidgetSource,
  WidgetSourceOrderBy,
  WidgetSourceProjection,
  WidgetSourceRequestBase,
} from "../contract/widget-source.js";
import type { ExplorationState } from "../exploration/types.js";
import { type AnalyticsStatisticsMode, analyticsStatisticProjection } from "./statistics.js";
import { HonuaAnalyticsError } from "./types.js";
import type { AnalyticsArtifact, AnalyticsOrdering } from "./types.js";
import {
  type AcceptWidgetArtifactOptions,
  acceptWidgetAggregateArtifact,
  acceptWidgetCategoriesArtifact,
  acceptWidgetHistogramArtifact,
} from "./widget-source-bridge.js";

export type AnalyticsScalarFigureKind = "sum" | "mean" | "min" | "max";

/** Orders a grouped count can take; metric orders need a metric, which a grouped count has none of. */
export type AnalyticsGroupedCountOrder = Extract<
  WidgetSourceOrderBy,
  "count-desc" | "count-asc" | "value-asc" | "value-desc"
>;

/** One figure of a batch. `distinct` lists a field's values in value order; `grouped-count` counts per value. */
export type AnalyticsBatchFigure =
  | { readonly kind: "count" }
  | { readonly kind: AnalyticsScalarFigureKind; readonly field: string }
  | { readonly kind: "distinct"; readonly field: string; readonly limit?: number }
  | {
      readonly kind: "grouped-count";
      readonly field: string;
      readonly limit?: number;
      readonly orderBy?: AnalyticsGroupedCountOrder;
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
  /** Figures the server could not compute, by id; present only when one failed. The others still return. */
  readonly failures?: Readonly<Record<string, HonuaAnalyticsError>>;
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

/**
 * The order a category response arrives in. Value order compares raw values (numbers numerically),
 * which label comparison would misjudge, so it is declared explicit.
 */
const CATEGORY_ORDERING: Readonly<Record<AnalyticsGroupedCountOrder, AnalyticsOrdering>> = {
  "count-desc": { by: "value", direction: "desc", tieBreak: "key" },
  "count-asc": { by: "value", direction: "asc", tieBreak: "key" },
  "value-asc": { by: "explicit", direction: "asc" },
  "value-desc": { by: "explicit", direction: "desc" },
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
  readonly failures?: readonly (readonly [string, HonuaAnalyticsError])[];
}

/** Request every figure once and return them together with the number of requests sent. */
export async function requestAnalyticsStatistics(
  widgets: WidgetSource,
  figures: AnalyticsBatchFigures,
  options: RequestAnalyticsStatisticsOptions,
): Promise<AnalyticsStatisticsBatch> {
  const entries: readonly FigureEntry[] = Object.entries(figures);
  const call: BatchCall = { widgets, options };
  if (!widgets.figures) return combinedBatch(await requestEachFigure(call, entries));
  const results = await Promise.all([
    requestServerFigures(
      call,
      entries.filter(([, figure]) => serverCanExpress(figure)),
    ),
    requestEachFigure(
      call,
      entries.filter(([, figure]) => !serverCanExpress(figure)),
    ),
  ]);
  return combinedBatch(results.flat());
}

/** The aggregate route takes a histogram range as both bounds or neither; a single bound keeps its own request. */
function serverCanExpress(figure: AnalyticsBatchFigure): boolean {
  return figure.kind !== "histogram" || (figure.min === undefined) === (figure.max === undefined);
}

async function requestEachFigure(call: BatchCall, entries: readonly FigureEntry[]): Promise<readonly FigureResult[]> {
  if (entries.length === 0) return [];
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
  return results;
}

function combinedBatch(results: readonly FigureResult[]): AnalyticsStatisticsBatch {
  const failures = results.flatMap((result) => result.failures ?? []);
  return {
    artifacts: Object.fromEntries(results.flatMap((result) => result.artifacts)),
    requests: results.reduce((total, result) => total + result.requests, 0),
    ...(failures.length > 0 ? { failures: Object.fromEntries(failures) } : {}),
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

function requestBase(call: BatchCall, projection: WidgetSourceProjection | undefined) {
  const { signal } = call.options;
  return { ...(projection ? { projection } : {}), ...(signal ? { signal } : {}) };
}

type ScalarEntry = readonly [string, ScalarFigure];

/** Figures whose projections match share one request; a figure never runs with its own clauses. */
function byProjection<E extends FigureEntry>(call: BatchCall, figures: readonly E[]) {
  const groups = new Map<string, { projection?: WidgetSourceProjection; entries: E[] }>();
  for (const entry of figures) {
    const projection = projectionFor(call, figureArtifactId(call.options, entry[0]));
    const key = JSON.stringify(projection ?? null);
    const group = groups.get(key) ?? { ...(projection ? { projection } : {}), entries: [] };
    group.entries.push(entry);
    groups.set(key, group);
  }
  return [...groups.values()];
}

async function requestScalars(call: BatchCall, scalars: readonly ScalarEntry[]): Promise<FigureResult> {
  const results = await Promise.all(
    byProjection(call, scalars).map(async ({ projection, entries }) => {
      const request = requestBase(call, projection);
      const responses = await requestScalarResponses(call.widgets, { request, figures: entries.map(([, f]) => f) });
      const artifacts = entries.map(([id], index): readonly [string, AnalyticsArtifact] => [
        id,
        acceptWidgetAggregateArtifact([responses.results[index]], acceptOptionsFor(call.options, id)),
      ]);
      return { artifacts, requests: responses.requests };
    }),
  );
  return {
    artifacts: results.flatMap((result) => result.artifacts),
    requests: results.reduce((total, result) => total + result.requests, 0),
  };
}

function scalarMetric(figure: ScalarFigure): AggregationMetric {
  return { fn: AGGREGATION_FUNCTIONS[figure.kind], field: figure.kind === "count" ? "*" : figure.field };
}

interface ScalarResponses {
  readonly results: readonly (WidgetCountResult | WidgetFormulaResult)[];
  readonly requests: number;
}

/**
 * One aggregate request when the source pushes aggregates down; otherwise one request per figure,
 * with counts through the widget count so they keep the server's total rather than a row budget.
 */
async function requestScalarResponses(
  widgets: WidgetSource,
  scalars: { readonly request: WidgetSourceRequestBase; readonly figures: readonly ScalarFigure[] },
): Promise<ScalarResponses> {
  const { request, figures } = scalars;
  if (widgets.formulas && widgets.source.capabilities.has("queryAggregate"))
    return widgets.formulas({ ...request, metrics: figures.map(scalarMetric) });
  const results = await Promise.all(
    figures.map((figure) =>
      figure.kind === "count" ? widgets.count(request) : widgets.formula({ ...request, metric: scalarMetric(figure) }),
    ),
  );
  return { results, requests: results.length };
}

interface GroupedRequest {
  readonly field: string;
  readonly limit?: number;
  readonly orderBy: AnalyticsGroupedCountOrder;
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
    ...requestBase(call, projectionFor(call, figureArtifactId(call.options, first))),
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
    ...requestBase(call, projectionFor(call, figureArtifactId(call.options, id))),
    ...histogram,
  });
  return {
    artifacts: [[id, acceptWidgetHistogramArtifact(response, acceptOptionsFor(call.options, id))]],
    requests: 1,
  };
}

/** One figure request per distinct projection; the widget source splits it further only past the server's limit. */
async function requestServerFigures(
  call: BatchCall,
  entries: readonly FigureEntry[],
): Promise<readonly FigureResult[]> {
  const figures = call.widgets.figures as NonNullable<WidgetSource["figures"]>;
  const results = await Promise.all(
    byProjection(call, entries).map(async ({ projection, entries: group }) => {
      const response = await figures({
        ...requestBase(call, projection),
        figures: Object.fromEntries(group.map(([id, figure]) => [id, serverFigure(figure)])),
      });
      return figureResults(call, group, response);
    }),
  );
  return results;
}

/** A distinct list is a grouped count in value order, so it keeps the counts the per-field request returns. */
function serverFigure(figure: AnalyticsBatchFigure): WidgetFigure {
  if (figure.kind === "distinct") return { ...figure, kind: "grouped-count", orderBy: "value-asc" };
  return figure;
}

function figureResults(call: BatchCall, group: readonly FigureEntry[], response: WidgetFiguresResult): FigureResult {
  const artifacts: (readonly [string, AnalyticsArtifact])[] = [];
  const failures: (readonly [string, HonuaAnalyticsError])[] = [];
  for (const entry of group) {
    const [id] = entry;
    const outcome = response.figures[id];
    if (outcome?.status === "ok") artifacts.push([id, figureArtifact(call, entry, outcome.result)]);
    else failures.push([id, figureFailure(id, outcome)]);
  }
  return { artifacts, requests: response.requests, failures };
}

function figureArtifact(call: BatchCall, [id, figure]: FigureEntry, result: WidgetFigureResult): AnalyticsArtifact {
  const accept = acceptOptionsFor(call.options, id);
  if (result.kind === "categories") {
    const orderBy = figure.kind === "grouped-count" ? (figure.orderBy ?? "count-desc") : "value-asc";
    return acceptWidgetCategoriesArtifact(result, { ordering: CATEGORY_ORDERING[orderBy], ...accept });
  }
  if (result.kind === "histogram") return acceptWidgetHistogramArtifact(result, accept);
  return acceptWidgetAggregateArtifact([result], accept);
}

function figureFailure(id: string, outcome: WidgetFigureOutcome | undefined): HonuaAnalyticsError {
  const error =
    outcome?.status === "error"
      ? outcome.error
      : { code: "figure-failed", message: `The figure "${id}" was not computed.` };
  return new HonuaAnalyticsError("figure-failed", error.message, { figureId: id, code: error.code });
}
