/**
 * Figures a Honua server computes in one aggregate request per collection, offered to a widget source when the
 * server's capability manifest lists `query.aggregate`.
 *
 * @experimental
 * @module
 */

import { toOgcRequest } from "../contract/source.js";
import type { DegradedReason, Source } from "../contract/types.js";
import type {
  WidgetFigure,
  WidgetFigureOutcome,
  WidgetFigureResult,
  WidgetFiguresRequest,
  WidgetFiguresResult,
} from "../contract/widget-source-figures.js";
import {
  type ResolvedWidgetQuery,
  type WidgetSource,
  type WidgetSourceRequestBase,
  baseResponse,
  formatNumber,
  label,
  metricAlias,
  normalizeBucketValue,
  nullableNumeric,
  resolveWidgetQuery,
} from "../contract/widget-source.js";
import type {
  OgcAggregateFigureResult,
  OgcAggregateFigureSpec,
  OgcAggregateQuery,
  OgcAggregateRequest,
} from "../core/ogc-aggregate.js";
import type { HonuaOgcAggregateResponse } from "../core/ogc-aggregate.js";
import { type StudioCapabilityManifest, hasCapability } from "../studio/capability-manifest.js";

/** The capability manifest id of the aggregate route. */
export const SERVER_FIGURES_CAPABILITY = "query.aggregate";

/** Per-request bounds the server reports under `limits.analysis`. */
export interface ServerFigureLimits {
  readonly maxFigures: number;
  readonly maxGroups: number;
  readonly maxHistogramBins: number;
}

/** The server's documented defaults, used for a bound the manifest leaves out. */
export const DEFAULT_SERVER_FIGURE_LIMITS: ServerFigureLimits = Object.freeze({
  maxFigures: 20,
  maxGroups: 1000,
  maxHistogramBins: 200,
});

interface AggregateCollection {
  aggregate(request: Omit<OgcAggregateRequest, "collectionId" | "layout">): Promise<HonuaOgcAggregateResponse>;
}

interface ServerFigures {
  readonly source: Source<never>;
  readonly collection: AggregateCollection;
  readonly limits: ServerFigureLimits;
}

/**
 * The widget source with `figures()` added when the manifest lists the aggregate capability and the source is an
 * OGC API Features collection; otherwise the widget source unchanged, so batches keep their per-figure requests.
 */
export function withServerFigures<T>(widgets: WidgetSource<T>, manifest: StudioCapabilityManifest): WidgetSource<T> {
  const collection = widgets.source.protocol("ogc-features");
  if (!collection || !hasCapability(manifest, SERVER_FIGURES_CAPABILITY)) return widgets;
  const figures: ServerFigures = {
    source: widgets.source as Source<never>,
    collection,
    limits: serverFigureLimits(manifest),
  };
  return { ...widgets, figures: (request) => requestServerFigures(figures, request) };
}

/** The bounds `limits.analysis` reports, with the server defaults for any it leaves out. */
export function serverFigureLimits(manifest: StudioCapabilityManifest): ServerFigureLimits {
  const analysis = manifest.limits?.analysis;
  return {
    maxFigures: positiveBound(analysis?.maxAggregateFigures, DEFAULT_SERVER_FIGURE_LIMITS.maxFigures),
    maxGroups: positiveBound(analysis?.maxAggregateGroups, DEFAULT_SERVER_FIGURE_LIMITS.maxGroups),
    maxHistogramBins: positiveBound(analysis?.maxAggregateHistogramBins, DEFAULT_SERVER_FIGURE_LIMITS.maxHistogramBins),
  };
}

function positiveBound(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : fallback;
}

type FigureEntry = readonly [name: string, figure: WidgetFigure];

/** Figures beyond the per-request limit go in further requests; the query string is the same for each. */
async function requestServerFigures<T>(
  context: ServerFigures,
  request: WidgetFiguresRequest<T>,
): Promise<WidgetFiguresResult> {
  const { figures, ...base } = request;
  const resolved = resolveWidgetQuery(context.source, base as WidgetSourceRequestBase<never>);
  const query = aggregateQuery(toOgcRequest(resolved.query, context.source.descriptor));
  const batches = inBatches(Object.entries(figures), context.limits.maxFigures);
  const responses = await Promise.all(
    batches.map((batch) =>
      context.collection.aggregate({ ...query, ...signalOf(request), figures: wireFigures(batch, context) }),
    ),
  );
  const outcomes = batches.flatMap((batch, index) =>
    batch.map(([name, figure], position): readonly [string, WidgetFigureOutcome] => [
      name,
      figureOutcome({ context, base, resolved, name, figure }, responses[index]?.figures[wireName(position)]),
    ]),
  );
  return { figures: Object.fromEntries(outcomes), requests: batches.length };
}

function signalOf(request: WidgetSourceRequestBase<unknown>): { readonly signal?: AbortSignal } {
  return request.signal ? { signal: request.signal } : {};
}

/** The parameters the aggregate route shares with `/items`; paging, sorting and output options are left out. */
function aggregateQuery(items: Record<string, unknown>): OgcAggregateQuery {
  const pick = (key: keyof OgcAggregateQuery) => (typeof items[key] === "string" ? { [key]: items[key] } : {});
  return { ...pick("filter"), ...pick("filterLang"), ...pick("bbox"), ...pick("datetime") };
}

function inBatches<E>(entries: readonly E[], size: number): readonly (readonly E[])[] {
  const batches: E[][] = [];
  for (let start = 0; start < entries.length; start += size) batches.push(entries.slice(start, start + size));
  return batches;
}

/** Caller ids need not satisfy the server's name rules, so each request names its figures by position. */
function wireName(position: number): string {
  return `f${position}`;
}

function wireFigures(batch: readonly FigureEntry[], context: ServerFigures): Record<string, OgcAggregateFigureSpec> {
  return Object.fromEntries(
    batch.map(([, figure], position) => [wireName(position), boundedSpec(figure, context).spec]),
  );
}

interface BoundedSpec {
  readonly spec: OgcAggregateFigureSpec;
  readonly degraded: readonly DegradedReason[];
}

/** A grouped count or histogram asking for more than the server allows is capped and says so, never failed. */
function boundedSpec(figure: WidgetFigure, { limits, source }: ServerFigures): BoundedSpec {
  if (figure.kind === "grouped-count" && figure.limit !== undefined && figure.limit > limits.maxGroups)
    return capped(
      { ...figure, limit: limits.maxGroups },
      source,
      `${figure.limit} groups asked for; the server lists at most ${limits.maxGroups}.`,
    );
  if (figure.kind === "histogram" && figure.bins !== undefined && figure.bins > limits.maxHistogramBins)
    return capped(
      { ...figure, bins: limits.maxHistogramBins },
      source,
      `${figure.bins} histogram bins asked for; the server computes at most ${limits.maxHistogramBins}.`,
    );
  return { spec: figure, degraded: [] };
}

function capped(spec: OgcAggregateFigureSpec, source: Source<never>, reason: string): BoundedSpec {
  return {
    spec,
    degraded: [
      { capability: "queryAggregate", reason, protocol: source.descriptor.protocol, sourceId: source.descriptor.id },
    ],
  };
}

interface FigureContext {
  readonly context: ServerFigures;
  readonly base: WidgetSourceRequestBase<unknown>;
  readonly resolved: ResolvedWidgetQuery<never>;
  readonly name: string;
  readonly figure: WidgetFigure;
}

function figureOutcome(figure: FigureContext, answer: OgcAggregateFigureResult | undefined): WidgetFigureOutcome {
  if (answer?.status === "ok") return { status: "ok", result: figureResult(figure, answer) };
  return {
    status: "error",
    error: answer?.error ?? { code: "figure-failed", message: `The server returned no result for "${figure.name}".` },
  };
}

const FORMULA_FUNCTIONS = { sum: "sum", mean: "avg", min: "min", max: "max" } as const;

function figureResult(figure: FigureContext, answer: OgcAggregateFigureResult): WidgetFigureResult {
  const spec = figure.figure;
  switch (spec.kind) {
    case "count":
      return { ...responseBase(figure, "count"), value: nullableNumeric(answer.value) ?? 0, label: "Count" };
    case "grouped-count":
      return { ...responseBase(figure, "categories"), field: spec.field, buckets: categoryBuckets(answer) };
    case "histogram":
      return { ...responseBase(figure, "histogram"), field: spec.field, ...histogramBins(answer) };
    default: {
      const metric = { fn: FORMULA_FUNCTIONS[spec.kind], field: spec.field };
      return {
        ...responseBase(figure, "formula"),
        value: nullableNumeric(answer.value),
        metric,
        label: metricAlias(metric),
      };
    }
  }
}

/** Each figure keeps its own cache identity: the shared query plus the figure's name and options. */
function responseBase<K extends "count" | "formula" | "categories" | "histogram">(
  { context, base, resolved, name, figure }: FigureContext,
  kind: K,
) {
  const keyParts = [...(base.cache?.keyParts ?? []), `figure:${name}`, JSON.stringify(figure)];
  const request = { ...base, cache: { ...base.cache, keyParts } } as WidgetSourceRequestBase<never>;
  return baseResponse(context.source, kind, "server", request, resolved, {}, boundedSpec(figure, context).degraded);
}

function categoryBuckets(answer: OgcAggregateFigureResult) {
  const groups = answer.groups ?? [];
  const total = groups.reduce((sum, group) => sum + group.count, 0);
  return groups.map((group) => {
    const value = normalizeBucketValue(group.value);
    return { value, label: label(value), count: group.count, percent: total > 0 ? group.count / total : 0 };
  });
}

function histogramBins(answer: OgcAggregateFigureResult) {
  const bins = answer.bins ?? [];
  const total = bins.reduce((sum, bin) => sum + bin.count, 0);
  return {
    min: bins[0]?.min ?? null,
    max: bins.at(-1)?.max ?? null,
    bins: bins.map((bin, index) => ({
      id: `${index}`,
      min: bin.min,
      max: bin.max,
      label: `${formatNumber(bin.min)} - ${formatNumber(bin.max)}`,
      count: bin.count,
      percent: total > 0 ? bin.count / total : 0,
    })),
  };
}
