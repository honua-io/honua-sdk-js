/**
 * Dashboard statistics over one source, in whole-layer or in-view mode.
 *
 * A statistic is one widget-source call (count/formula, categories, histogram,
 * or time series) projected through the shared exploration state and accepted
 * as an {@link AnalyticsArtifact}. The same artifact feeds the default
 * presentation, a third-party chart, or `<honua-indicator>`, so every view of a
 * figure reads one set of numbers.
 *
 * - `"whole-layer"` counts every feature that matches the shared filters and
 *   the shared spatial filter, ignoring the viewport.
 * - `"in-view"` also restricts to the viewport extent (a shared spatial filter,
 *   when set, takes precedence over the extent, matching the linked views).
 *
 * A statistic never filters itself: clauses written by the binding for the
 * same artifact lineage are left out of its own projection, so selecting a bar
 * filters the map and the other widgets but not the chart that was clicked.
 *
 * @experimental
 * @module
 */

import type { AggregationMetric, SourceId } from "../contract/types.js";
import type {
  WidgetSource,
  WidgetSourceOrderBy,
  WidgetSourceProjection,
  WidgetTimeSeriesInterval,
  WidgetTimeSeriesIntervalUnit,
} from "../contract/widget-source.js";
import { selectLinkedViewQueryProjection, subscribeExplorationSelector } from "../exploration/selectors.js";
import type { ExplorationSlice, ExplorationState, ExplorationViewController } from "../exploration/types.js";
import { analyticsClauseIds } from "./linked-state.js";
import { HonuaAnalyticsError } from "./types.js";
import type { AnalyticsArtifact, AnalyticsFilterClauseIds } from "./types.js";
import {
  type AcceptWidgetArtifactOptions,
  acceptWidgetAggregateArtifact,
  acceptWidgetCategoriesArtifact,
  acceptWidgetHistogramArtifact,
  acceptWidgetTimeSeriesArtifact,
} from "./widget-source-bridge.js";

/** Which features a statistic covers. */
export type AnalyticsStatisticsMode = "whole-layer" | "in-view";

/** A single figure: a row count, or one metric (sum, avg, ...) when `metric` is set. */
export interface AnalyticsAggregateStatistic {
  readonly kind: "aggregate";
  readonly metric?: AggregationMetric;
}

export interface AnalyticsCategoryStatistic {
  readonly kind: "category";
  readonly field: string;
  readonly limit?: number;
  readonly orderBy?: WidgetSourceOrderBy;
  readonly metric?: AggregationMetric;
}

export interface AnalyticsHistogramStatistic {
  readonly kind: "histogram";
  readonly field: string;
  readonly bins?: number;
  readonly min?: number;
  readonly max?: number;
}

export interface AnalyticsTimeSeriesStatistic {
  readonly kind: "time-series";
  readonly field: string;
  readonly interval?: WidgetTimeSeriesInterval | WidgetTimeSeriesIntervalUnit;
  readonly metric?: AggregationMetric;
}

export type AnalyticsStatistic =
  | AnalyticsAggregateStatistic
  | AnalyticsCategoryStatistic
  | AnalyticsHistogramStatistic
  | AnalyticsTimeSeriesStatistic;

/** Options shared by {@link requestAnalyticsStatistic} and {@link watchAnalyticsStatistic}. */
export interface AnalyticsStatisticOptions extends Omit<AcceptWidgetArtifactOptions, "artifactId"> {
  /** Stable lineage id; also the prefix of the clauses the statistic excludes from its own projection. */
  readonly artifactId: string;
  /** @default "whole-layer" */
  readonly mode?: AnalyticsStatisticsMode;
  /** Clause ids this statistic's own binding writes. @default analyticsClauseIds(artifactId) */
  readonly clauseIds?: AnalyticsFilterClauseIds;
}

export interface RequestAnalyticsStatisticOptions extends AnalyticsStatisticOptions {
  /** Shared exploration state to project. Omit for an unfiltered whole-layer figure. */
  readonly state?: ExplorationState;
  readonly signal?: AbortSignal;
}

/**
 * Project the shared exploration state into the widget-source projection a
 * statistic runs with.
 */
export function analyticsStatisticProjection(
  state: ExplorationState,
  sourceId: SourceId,
  options: Pick<AnalyticsStatisticOptions, "artifactId" | "mode" | "clauseIds">,
): WidgetSourceProjection {
  const linked = selectLinkedViewQueryProjection(state, {
    sourceId,
    spatialMode: options.mode === "in-view" ? "state-or-extent" : "state",
  });
  const ownClauseIds = options.clauseIds ?? analyticsClauseIds(options.artifactId);
  const filters = Object.fromEntries(Object.entries(linked.filters).filter(([id]) => !isOwnClause(id, ownClauseIds)));
  return {
    filters,
    ...(linked.spatialFilter ? { spatialFilter: linked.spatialFilter } : {}),
  };
}

export function isOwnClause(id: string, clauseIds: AnalyticsFilterClauseIds): boolean {
  return (
    id === clauseIds.marks ||
    id === clauseIds.range ||
    id === clauseIds.temporal ||
    id.startsWith(`${clauseIds.range}:`)
  );
}

/** Run one statistic once and accept the response as an artifact. */
export async function requestAnalyticsStatistic(
  widgets: WidgetSource,
  statistic: AnalyticsStatistic,
  options: RequestAnalyticsStatisticOptions,
): Promise<AnalyticsArtifact> {
  const { state, signal, mode, clauseIds, ...acceptOptions } = options;
  const projection = state
    ? analyticsStatisticProjection(state, widgets.source.descriptor.id, {
        artifactId: options.artifactId,
        mode,
        clauseIds,
      })
    : undefined;
  const request: StatisticRequest = { ...(projection ? { projection } : {}), ...(signal ? { signal } : {}) };
  return acceptStatistic(widgets, statistic, { request, acceptOptions });
}

interface StatisticRequest {
  readonly projection?: WidgetSourceProjection;
  readonly signal?: AbortSignal;
}

async function acceptStatistic(
  widgets: WidgetSource,
  statistic: AnalyticsStatistic,
  call: { readonly request: StatisticRequest; readonly acceptOptions: AcceptWidgetArtifactOptions },
): Promise<AnalyticsArtifact> {
  const { request, acceptOptions } = call;
  switch (statistic.kind) {
    case "aggregate": {
      const response = statistic.metric
        ? await widgets.formula({ ...request, metric: statistic.metric })
        : await widgets.count(request);
      return acceptWidgetAggregateArtifact([response], acceptOptions);
    }
    case "category":
      return acceptWidgetCategoriesArtifact(
        await widgets.categories({ ...request, ...withoutKind(statistic) }),
        acceptOptions,
      );
    case "histogram":
      return acceptWidgetHistogramArtifact(
        await widgets.histogram({ ...request, ...withoutKind(statistic) }),
        acceptOptions,
      );
    case "time-series":
      return acceptWidgetTimeSeriesArtifact(
        await widgets.timeSeries({ ...request, ...withoutKind(statistic) }),
        acceptOptions,
      );
    default:
      throw new HonuaAnalyticsError("artifact-invalid", "Unknown statistic kind.", {
        kind: (statistic as { kind?: unknown }).kind,
      });
  }
}

function withoutKind<S extends AnalyticsStatistic>(statistic: S): Omit<S, "kind"> {
  const { kind: _kind, ...rest } = statistic;
  return rest;
}

/** Lifecycle of a watched statistic. */
export type AnalyticsStatisticStatus = "loading" | "ready" | "error" | "disposed";

/** What a watched statistic currently shows. */
export interface AnalyticsStatisticSnapshot {
  readonly status: AnalyticsStatisticStatus;
  /** The last accepted artifact; kept while a refresh is loading. */
  readonly artifact?: AnalyticsArtifact;
  readonly error?: unknown;
}

/** A statistic that recalculates when the shared state it depends on changes. */
export interface AnalyticsStatisticWatch extends AnalyticsStatisticSnapshot {
  readonly mode: AnalyticsStatisticsMode;
  /** Notified on every status change; called once immediately. Returns an unsubscribe. */
  subscribe(listener: (snapshot: AnalyticsStatisticSnapshot) => void): () => void;
  /** Re-run now, superseding any in-flight request. */
  refresh(): Promise<void>;
  /** Abort the in-flight request and stop listening. Idempotent. */
  dispose(): void;
}

export interface WatchAnalyticsStatisticOptions extends AnalyticsStatisticOptions {
  readonly view: ExplorationViewController;
}

export function dependentSlices(mode: AnalyticsStatisticsMode): readonly ExplorationSlice[] {
  return mode === "in-view" ? ["filters", "spatialFilter", "extent"] : ["filters", "spatialFilter"];
}

/**
 * Watch one statistic. Each change to the slices it depends on (filters and
 * spatial filter; plus the viewport extent in `"in-view"` mode) aborts the
 * superseded request and issues one new request. A change that leaves the
 * statistic's own projection untouched (for example its own selection clause)
 * issues none. Artifacts carry an increasing `sequence`, so a session's
 * `accept()` replaces the previous figures in order.
 */
export function watchAnalyticsStatistic(
  widgets: WidgetSource,
  statistic: AnalyticsStatistic,
  options: WatchAnalyticsStatisticOptions,
): AnalyticsStatisticWatch {
  return new StatisticWatch(widgets, statistic, options);
}

class StatisticWatch implements AnalyticsStatisticWatch {
  public readonly mode: AnalyticsStatisticsMode;
  readonly #widgets: WidgetSource;
  readonly #statistic: AnalyticsStatistic;
  readonly #view: ExplorationViewController;
  readonly #options: Omit<WatchAnalyticsStatisticOptions, "view">;
  readonly #listeners = new Set<(snapshot: AnalyticsStatisticSnapshot) => void>();
  readonly #unsubscribe: () => void;
  #snapshot: AnalyticsStatisticSnapshot = { status: "loading" };
  #sequence: number;
  #inFlight: AbortController | undefined;

  public constructor(widgets: WidgetSource, statistic: AnalyticsStatistic, options: WatchAnalyticsStatisticOptions) {
    const { view, ...statisticOptions } = options;
    this.mode = options.mode ?? "whole-layer";
    this.#widgets = widgets;
    this.#statistic = statistic;
    this.#view = view;
    this.#options = { ...statisticOptions, mode: this.mode };
    this.#sequence = options.sequence ?? 0;
    this.#unsubscribe = subscribeExplorationSelector(
      view,
      dependentSlices(this.mode),
      (state) => analyticsStatisticProjection(state, widgets.source.descriptor.id, this.#options),
      () => void this.refresh(),
      { includeSelf: true, equals: sameProjection },
    );
    void this.refresh();
  }

  public get status(): AnalyticsStatisticStatus {
    return this.#snapshot.status;
  }

  public get artifact(): AnalyticsArtifact | undefined {
    return this.#snapshot.artifact;
  }

  public get error(): unknown {
    return this.#snapshot.error;
  }

  public subscribe(listener: (snapshot: AnalyticsStatisticSnapshot) => void): () => void {
    listener(this.#snapshot);
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  public async refresh(): Promise<void> {
    if (this.#snapshot.status === "disposed") return;
    this.#inFlight?.abort();
    const controller = new AbortController();
    this.#inFlight = controller;
    try {
      this.#publish({ ...withoutError(this.#snapshot), status: "loading" });
      const artifact = await requestAnalyticsStatistic(this.#widgets, this.#statistic, {
        ...this.#options,
        state: this.#view.state,
        sequence: this.#sequence++,
        signal: controller.signal,
      });
      if (!controller.signal.aborted) this.#publish({ status: "ready", artifact });
    } catch (error) {
      if (!controller.signal.aborted) this.#publish({ ...withoutError(this.#snapshot), status: "error", error });
    } finally {
      if (this.#inFlight === controller) this.#inFlight = undefined;
    }
  }

  public dispose(): void {
    if (this.#snapshot.status === "disposed") return;
    this.#unsubscribe();
    this.#inFlight?.abort();
    this.#inFlight = undefined;
    this.#publish({ ...withoutError(this.#snapshot), status: "disposed" });
    this.#listeners.clear();
  }

  /**
   * Like DOM event listeners: a throwing listener is reported and never stops
   * the others or the watch. A listener that publishes a newer snapshot (for
   * example by disposing the watch) ends this delivery, so no listener sees an
   * older state after a newer one.
   */
  #publish(next: AnalyticsStatisticSnapshot): void {
    this.#snapshot = next;
    for (const listener of [...this.#listeners]) {
      if (this.#snapshot !== next) return;
      try {
        listener(next);
      } catch (error) {
        reportListenerError(error);
      }
    }
  }
}

export function sameProjection(a: WidgetSourceProjection, b: WidgetSourceProjection): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function reportListenerError(error: unknown): void {
  const report = (globalThis as { reportError?: (error: unknown) => void }).reportError;
  if (report) report(error);
  else
    queueMicrotask(() => {
      throw error;
    });
}

export function withoutError(snapshot: AnalyticsStatisticSnapshot): AnalyticsStatisticSnapshot {
  return snapshot.artifact ? { status: snapshot.status, artifact: snapshot.artifact } : { status: snapshot.status };
}
