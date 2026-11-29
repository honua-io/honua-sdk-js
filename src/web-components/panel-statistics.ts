/**
 * One statistics batch per source and mode, shared by every panel bound to an
 * exploration context: each `<honua-chart>` or `<honua-indicator>` that names
 * a figure joins its source's batch, so one change to the filters, time window
 * or in-view extent sends one set of requests for all of them.
 *
 * @module
 */

import { analyticsClauseIds } from "../analytics/linked-state.js";
import { SnapshotChannel } from "../analytics/snapshot-channel.js";
import { type AnalyticsStatisticsBatchWatch, watchAnalyticsStatistics } from "../analytics/statistics-batch-watch.js";
import type { AnalyticsBatchFigure, AnalyticsBatchFigures } from "../analytics/statistics-batch.js";
import type { AnalyticsStatisticSnapshot, AnalyticsStatisticsMode } from "../analytics/statistics.js";
import type { WidgetSource } from "../contract/widget-source.js";
import { HonuaCapabilityNotSupportedError } from "../core/errors.js";
import type { ExplorationViewController } from "../exploration/types.js";
import type { HonuaIndicatorStatistic } from "./indicator.js";

/** The figure a panel shows, requested in the batch its context shares for `widgets` and `mode`. */
export interface HonuaPanelStatisticSource {
  readonly widgets: WidgetSource;
  readonly figure: AnalyticsBatchFigure;
  /** The figure's id in the shared batch; unique among the panels of one context. */
  readonly figureId: string;
  /** @default "whole-layer" */
  readonly mode?: AnalyticsStatisticsMode;
}

/** A panel's figure in a shared batch, until `release()` takes it out. */
export interface HonuaPanelStatisticLease {
  readonly statistic: HonuaIndicatorStatistic;
  release(): void;
}

/** Lineage prefix of every shared batch. */
export const PANEL_BATCH_ARTIFACT_ID = "exploration";

/** The filter id a panel publishes its selection under, which its own figure leaves out. */
export function panelSelectionFilterId(source: Pick<HonuaPanelStatisticSource, "figureId">): string {
  return analyticsClauseIds(`${PANEL_BATCH_ARTIFACT_ID}:${source.figureId}`).marks;
}

/** Whether a statistic source names a batch figure rather than a single statistic. */
export function isPanelStatisticSource(source: unknown): source is HonuaPanelStatisticSource {
  return typeof source === "object" && source !== null && "figure" in source && "figureId" in source;
}

/** What a panel says when its source cannot evaluate part of the shared filter, or `undefined` for other failures. */
export function unappliedFilterText(error: unknown): string | undefined {
  if (!(error instanceof HonuaCapabilityNotSupportedError)) return undefined;
  return `This source cannot apply part of the shared filter (${error.capability}), so the figure is not shown.`;
}

interface PanelGroup {
  readonly widgets: WidgetSource;
  readonly mode: AnalyticsStatisticsMode;
  readonly members: Map<string, SnapshotChannel<AnalyticsStatisticSnapshot>>;
  readonly figures: Map<string, AnalyticsBatchFigure>;
}

interface RunningBatch {
  readonly watch: AnalyticsStatisticsBatchWatch;
  readonly stopWatching: () => void;
}

function figureSnapshot(watch: AnalyticsStatisticsBatchWatch, figureId: string): AnalyticsStatisticSnapshot {
  const artifact = watch.artifacts[figureId];
  return {
    status: watch.status,
    ...(artifact ? { artifact } : {}),
    ...(watch.error === undefined ? {} : { error: watch.error }),
  };
}

/** A rebuilt batch starts without artifacts; keep showing the last one until it answers, so a selection survives. */
function keptWhileLoading(
  channel: SnapshotChannel<AnalyticsStatisticSnapshot>,
  next: AnalyticsStatisticSnapshot,
): AnalyticsStatisticSnapshot {
  const kept = channel.current.artifact;
  return next.status === "loading" && !next.artifact && kept ? { status: "loading", artifact: kept } : next;
}

function channelStatistic(channel: SnapshotChannel<AnalyticsStatisticSnapshot>): HonuaIndicatorStatistic {
  return {
    get status() {
      return channel.current.status;
    },
    get artifact() {
      return channel.current.artifact;
    },
    get error() {
      return channel.current.error;
    },
    subscribe: (listener) => channel.subscribe(() => listener()),
  };
}

/** The shared batches of one exploration view, rebuilt once per microtask when panels join or leave. */
export class PanelStatisticsPool {
  readonly #view: ExplorationViewController;
  readonly #groups = new Map<WidgetSource, Map<AnalyticsStatisticsMode, PanelGroup>>();
  readonly #pending = new Set<PanelGroup>();
  readonly #running = new Map<PanelGroup, RunningBatch>();

  public constructor(view: ExplorationViewController) {
    this.#view = view;
  }

  public join(source: HonuaPanelStatisticSource): HonuaPanelStatisticLease {
    const group = this.#group(source.widgets, source.mode ?? "whole-layer");
    if (group.members.has(source.figureId))
      throw new RangeError(`Another panel already shows the figure "${source.figureId}".`);
    const channel = new SnapshotChannel<AnalyticsStatisticSnapshot>({ status: "loading" });
    group.members.set(source.figureId, channel);
    group.figures.set(source.figureId, source.figure);
    this.#schedule(group);
    const release = (): void => {
      if (group.members.get(source.figureId) !== channel) return;
      group.members.delete(source.figureId);
      group.figures.delete(source.figureId);
      channel.clear();
      this.#schedule(group);
    };
    return { statistic: channelStatistic(channel), release };
  }

  /** Stop every batch. */
  public dispose(): void {
    for (const modes of this.#groups.values()) for (const group of modes.values()) this.#stop(group);
    this.#groups.clear();
    this.#pending.clear();
  }

  #group(widgets: WidgetSource, mode: AnalyticsStatisticsMode): PanelGroup {
    const modes = this.#groups.get(widgets) ?? new Map<AnalyticsStatisticsMode, PanelGroup>();
    this.#groups.set(widgets, modes);
    const group = modes.get(mode) ?? { widgets, mode, members: new Map(), figures: new Map() };
    modes.set(mode, group);
    return group;
  }

  #schedule(group: PanelGroup): void {
    if (this.#pending.has(group)) return;
    this.#pending.add(group);
    queueMicrotask(() => {
      if (this.#pending.delete(group)) this.#rebuild(group);
    });
  }

  #rebuild(group: PanelGroup): void {
    this.#stop(group);
    if (group.members.size === 0) {
      this.#forget(group);
      return;
    }
    const figures: AnalyticsBatchFigures = Object.fromEntries(group.figures);
    const watch = watchAnalyticsStatistics(group.widgets, figures, {
      view: this.#view,
      artifactId: PANEL_BATCH_ARTIFACT_ID,
      mode: group.mode,
    });
    const stopWatching = watch.subscribe(() => {
      for (const [figureId, channel] of group.members)
        channel.publish(keptWhileLoading(channel, figureSnapshot(watch, figureId)));
    });
    this.#running.set(group, { watch, stopWatching });
  }

  #forget(group: PanelGroup): void {
    const modes = this.#groups.get(group.widgets);
    modes?.delete(group.mode);
    if (modes?.size === 0) this.#groups.delete(group.widgets);
  }

  #stop(group: PanelGroup): void {
    const running = this.#running.get(group);
    this.#running.delete(group);
    running?.stopWatching();
    running?.watch.dispose();
  }
}
