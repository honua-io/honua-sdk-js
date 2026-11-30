/**
 * A statistics batch kept current against the shared exploration state. Every indicator and chart
 * bound to one batch watch shares one batch per change: one debounce, one set of requests, one
 * sequence number.
 *
 * @experimental
 * @module
 */

import type { WidgetSource, WidgetSourceProjection } from "../contract/widget-source.js";
import { subscribeExplorationSelector } from "../exploration/selectors.js";
import type { ExplorationState, ExplorationViewController } from "../exploration/types.js";
import { SnapshotChannel } from "./snapshot-channel.js";
import {
  type AnalyticsBatchFigures,
  type AnalyticsStatisticsBatchOptions,
  requestAnalyticsStatistics,
} from "./statistics-batch.js";
import {
  type AnalyticsStatisticSnapshot,
  type AnalyticsStatisticStatus,
  type AnalyticsStatisticsMode,
  analyticsStatisticProjection,
  dependentSlices,
} from "./statistics.js";
import type { AnalyticsArtifact, HonuaAnalyticsError } from "./types.js";

/** In-view figures wait this long for the viewport to settle before requesting. */
export const DEFAULT_IN_VIEW_DEBOUNCE_MS = 150;

export interface AnalyticsStatisticsBatchSnapshot {
  readonly status: AnalyticsStatisticStatus;
  /** The last accepted artifacts; kept while a refresh is loading. */
  readonly artifacts: Readonly<Record<string, AnalyticsArtifact>>;
  /** Requests the last completed batch sent. */
  readonly requests?: number;
  /** Figures the last completed batch could not compute, by id; the others still have artifacts. */
  readonly failures?: Readonly<Record<string, HonuaAnalyticsError>>;
  readonly error?: unknown;
}

/** One figure of a watched batch; `<honua-indicator>` and chart bindings accept it as a statistic. */
export interface AnalyticsFigureWatch extends AnalyticsStatisticSnapshot {
  subscribe(listener: (snapshot: AnalyticsStatisticSnapshot) => void): () => void;
}

export interface AnalyticsStatisticsBatchWatch extends AnalyticsStatisticsBatchSnapshot {
  readonly mode: AnalyticsStatisticsMode;
  /** A view of one figure that follows this batch. */
  figure(id: string): AnalyticsFigureWatch;
  /** Notified on every status change; called once immediately. Returns an unsubscribe. */
  subscribe(listener: (snapshot: AnalyticsStatisticsBatchSnapshot) => void): () => void;
  /** Re-run now, superseding any pending or in-flight batch. */
  refresh(): Promise<void>;
  /** Abort the in-flight batch and stop listening. Idempotent. */
  dispose(): void;
}

export interface WatchAnalyticsStatisticsOptions extends AnalyticsStatisticsBatchOptions {
  readonly view: ExplorationViewController;
  /** @default DEFAULT_IN_VIEW_DEBOUNCE_MS in "in-view" mode, 0 in "whole-layer" mode */
  readonly debounceMs?: number;
}

/**
 * Watch a batch of figures. A change to the slices they depend on schedules one batch after the
 * debounce; a newer batch aborts the older one and its response is dropped, so a stale result
 * never replaces a newer one.
 */
export function watchAnalyticsStatistics(
  widgets: WidgetSource,
  figures: AnalyticsBatchFigures,
  options: WatchAnalyticsStatisticsOptions,
): AnalyticsStatisticsBatchWatch {
  return new StatisticsBatchWatch(widgets, figures, options);
}

function figureProjections(
  state: ExplorationState,
  widgets: WidgetSource,
  { figureIds, options }: { readonly figureIds: readonly string[]; readonly options: AnalyticsStatisticsBatchOptions },
): readonly WidgetSourceProjection[] {
  const sourceId = widgets.source.descriptor.id;
  const lineages = [options.artifactId, ...figureIds.map((id) => `${options.artifactId}:${id}`)];
  return lineages.map((artifactId) =>
    analyticsStatisticProjection(state, sourceId, { artifactId, mode: options.mode }),
  );
}

class StatisticsBatchWatch implements AnalyticsStatisticsBatchWatch {
  public readonly mode: AnalyticsStatisticsMode;
  readonly #widgets: WidgetSource;
  readonly #figures: AnalyticsBatchFigures;
  readonly #view: ExplorationViewController;
  readonly #options: AnalyticsStatisticsBatchOptions;
  readonly #debounceMs: number;
  readonly #unsubscribe: () => void;
  readonly #channel = new SnapshotChannel<AnalyticsStatisticsBatchSnapshot>({ status: "loading", artifacts: {} });
  #sequence: number;
  #inFlight: AbortController | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;

  public constructor(widgets: WidgetSource, figures: AnalyticsBatchFigures, options: WatchAnalyticsStatisticsOptions) {
    const { view, debounceMs, ...batchOptions } = options;
    this.mode = options.mode ?? "whole-layer";
    this.#widgets = widgets;
    this.#figures = figures;
    this.#view = view;
    this.#options = { ...batchOptions, mode: this.mode };
    this.#debounceMs = debounceMs ?? (this.mode === "in-view" ? DEFAULT_IN_VIEW_DEBOUNCE_MS : 0);
    this.#sequence = options.sequence ?? 0;
    const scope = { figureIds: Object.keys(figures), options: this.#options };
    this.#unsubscribe = subscribeExplorationSelector(
      view,
      dependentSlices(this.mode),
      (state) => figureProjections(state, widgets, scope),
      () => this.#schedule(),
      { includeSelf: true, equals: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
    );
    void this.refresh();
  }

  public get status(): AnalyticsStatisticStatus {
    return this.#channel.current.status;
  }

  public get artifacts(): Readonly<Record<string, AnalyticsArtifact>> {
    return this.#channel.current.artifacts;
  }

  public get requests(): number | undefined {
    return this.#channel.current.requests;
  }

  public get failures(): Readonly<Record<string, HonuaAnalyticsError>> | undefined {
    return this.#channel.current.failures;
  }

  public get error(): unknown {
    return this.#channel.current.error;
  }

  public figure(id: string): AnalyticsFigureWatch {
    if (!(id in this.#figures)) throw new RangeError(`The batch has no figure "${id}".`);
    return createFigureWatch(this, id);
  }

  public subscribe(listener: (snapshot: AnalyticsStatisticsBatchSnapshot) => void): () => void {
    return this.#channel.subscribe(listener);
  }

  public async refresh(): Promise<void> {
    if (this.#channel.current.status === "disposed") return;
    this.#cancelPending();
    const controller = new AbortController();
    this.#inFlight = controller;
    try {
      this.#channel.publish({ ...this.#settled(), status: "loading" });
      const batch = await requestAnalyticsStatistics(this.#widgets, this.#figures, {
        ...this.#options,
        state: this.#view.state,
        sequence: this.#sequence++,
        signal: controller.signal,
      });
      if (this.#inFlight === controller) this.#channel.publish({ status: "ready", ...batch });
    } catch (error) {
      controller.abort();
      if (this.#inFlight === controller) this.#channel.publish({ ...this.#settled(), status: "error", error });
    } finally {
      if (this.#inFlight === controller) this.#inFlight = undefined;
    }
  }

  public dispose(): void {
    if (this.#channel.current.status === "disposed") return;
    this.#unsubscribe();
    this.#cancelPending();
    this.#channel.publish({ ...this.#settled(), status: "disposed" });
    this.#channel.clear();
  }

  /** The in-flight batch answers a projection that just changed, so it is aborted before the debounce starts. */
  #schedule(): void {
    if (this.#debounceMs <= 0) {
      void this.refresh();
      return;
    }
    this.#cancelPending();
    this.#timer = setTimeout(() => void this.refresh(), this.#debounceMs);
  }

  #cancelPending(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#inFlight?.abort();
    this.#inFlight = undefined;
  }

  #settled(): AnalyticsStatisticsBatchSnapshot {
    const { artifacts, requests } = this.#channel.current;
    return { status: this.#channel.current.status, artifacts, ...(requests === undefined ? {} : { requests }) };
  }
}

/** One figure of a batch: its artifact, or the batch's error, or (as status `"error"` in a ready batch) the reason the server gave for this figure alone. */
export function analyticsFigureSnapshot(
  batch: AnalyticsStatisticsBatchSnapshot,
  id: string,
): AnalyticsStatisticSnapshot {
  const artifact = batch.artifacts[id];
  const failure = batch.failures?.[id];
  const error = batch.error ?? failure;
  return {
    status: batch.status === "ready" && failure ? "error" : batch.status,
    ...(artifact ? { artifact } : {}),
    ...(error === undefined ? {} : { error }),
  };
}

function createFigureWatch(batch: AnalyticsStatisticsBatchWatch, id: string): AnalyticsFigureWatch {
  return {
    get status() {
      return analyticsFigureSnapshot(batch, id).status;
    },
    get artifact() {
      return batch.artifacts[id];
    },
    get error() {
      return analyticsFigureSnapshot(batch, id).error;
    },
    subscribe: (listener) => batch.subscribe((snapshot) => listener(analyticsFigureSnapshot(snapshot, id))),
  };
}
