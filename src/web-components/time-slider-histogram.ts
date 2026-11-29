/**
 * The histogram behind `<honua-time-slider>`'s track: feature counts per time
 * bucket, either supplied as bins or produced by a count callback over equal
 * buckets spanning the playback extent.
 *
 * Only the newest count request may land: each refresh aborts the previous
 * one and drops its bins, so a slow answer for a stale binding never
 * overwrites a fresh one. Bars overlapping the current window are marked, and
 * the scrubber's accessible description names the count in those bars (whole
 * bins, so it can exceed the window's exact count).
 *
 * @module
 */

import { themedCss } from "../controls/theme-tokens.js";
import type { HonuaTimeSliderMessages, HonuaTimeSliderWindow } from "./types.js";

/** One histogram bucket drawn behind the time slider track. */
export interface HonuaTimeSliderHistogramBin {
  readonly start: number;
  readonly end: number;
  readonly count: number;
}

/**
 * Supplies histogram counts on demand: receives equal-width buckets spanning
 * the playback extent and returns one non-negative count per bucket, in order.
 * The signal aborts when the extent, the counter, or the binding changes.
 */
export type HonuaTimeSliderHistogramCounter = (
  buckets: readonly HonuaTimeSliderWindow[],
  signal: AbortSignal,
) => readonly number[] | Promise<readonly number[]>;

/** Detail of the `honua-time-histogram-change` event. */
export interface HonuaTimeHistogramChangeDetail {
  readonly bins: readonly HonuaTimeSliderHistogramBin[];
  /** Present when the count callback failed or returned unusable counts. */
  readonly error?: unknown;
}

const DEFAULT_HISTOGRAM_BUCKETS = 24;
const MAX_HISTOGRAM_BUCKETS = 240;
const SUMMARY_ID = "honua-time-slider-histogram-summary";
const PERCENT = 100;
const POSITION_DECIMALS = 3;
const HEIGHT_DECIMALS = 1;

/** The `histogram-buckets` attribute as a bucket count: default 24, at most 240. */
export function histogramBucketCount(declared: string | null): number {
  const count = Number(declared);
  if (!Number.isFinite(count) || count < 1) return DEFAULT_HISTOGRAM_BUCKETS;
  return Math.min(MAX_HISTOGRAM_BUCKETS, Math.trunc(count));
}

export interface TimeSliderHistogramHooks {
  /** The drawn bins changed; re-render. */
  changed(): void;
  /** A count request settled; announce it. */
  counted(detail: HonuaTimeHistogramChangeDetail): void;
}

export class TimeSliderHistogram {
  readonly #hooks: TimeSliderHistogramHooks;
  #supplied: readonly HonuaTimeSliderHistogramBin[] | undefined;
  #counter: HonuaTimeSliderHistogramCounter | undefined;
  #counted: readonly HonuaTimeSliderHistogramBin[] = [];
  #request: AbortController | undefined;
  #renderedBins: readonly HonuaTimeSliderHistogramBin[] | undefined;
  #renderedExtent: HonuaTimeSliderWindow | undefined;

  public constructor(hooks: TimeSliderHistogramHooks) {
    this.#hooks = hooks;
  }

  public get supplied(): readonly HonuaTimeSliderHistogramBin[] | undefined {
    return this.#supplied;
  }

  public set supplied(bins: readonly HonuaTimeSliderHistogramBin[] | undefined) {
    this.#supplied = bins ? bins.filter(isUsableBin) : undefined;
  }

  public get counter(): HonuaTimeSliderHistogramCounter | undefined {
    return this.#counter;
  }

  public set counter(counter: HonuaTimeSliderHistogramCounter | undefined) {
    this.#counter = counter;
  }

  /** The bins drawn: the supplied ones, else the last counted ones. */
  public get bins(): readonly HonuaTimeSliderHistogramBin[] {
    return this.#supplied ?? this.#counted;
  }

  /**
   * Drops the previous counts and, when a counter is set and no bins are
   * supplied, asks it for `bucketCount` buckets over `extent`. An undefined
   * extent (no binding, or disconnected) only cancels.
   */
  public refresh(extent: HonuaTimeSliderWindow | undefined, bucketCount: number): void {
    this.cancel();
    if (this.#counted.length > 0) {
      this.#counted = [];
      this.#hooks.changed();
    }
    const counter = this.#counter;
    if (!counter || !extent || this.#supplied) return;
    const buckets = equalBuckets(extent, bucketCount);
    const request = new AbortController();
    this.#request = request;
    void Promise.resolve()
      .then(() => counter(buckets, request.signal))
      .then((counts) => {
        if (!request.signal.aborted) this.#land(binsFromCounts(buckets, counts));
      })
      .catch((error: unknown) => {
        if (!request.signal.aborted) this.#land([], { error });
      });
  }

  public cancel(): void {
    this.#request?.abort();
    this.#request = undefined;
  }

  /** Forgets the drawn bars, for a rebuilt shadow tree. */
  public forgetRendering(): void {
    this.#renderedBins = undefined;
    this.#renderedExtent = undefined;
  }

  /** Rebuilds the bars when the bins or extent change, then marks the bars the window covers. */
  public sync(root: ShadowRoot, messages: HonuaTimeSliderMessages, view: HistogramView | undefined): void {
    const container = root.querySelector<HTMLElement>("[data-time-histogram]");
    if (!container) return;
    const bins = view ? this.bins : [];
    this.#rebuildIfChanged(container, bins, view?.extent);
    container.hidden = bins.length === 0;
    const counts = view && bins.length > 0 ? markWindow(container, bins, view.window) : undefined;
    describeScrubber(root, counts && summaryText(messages, counts));
  }

  #rebuildIfChanged(
    container: HTMLElement,
    bins: readonly HonuaTimeSliderHistogramBin[],
    extent: HonuaTimeSliderWindow | undefined,
  ): void {
    const extentChanged = extent?.start !== this.#renderedExtent?.start || extent?.end !== this.#renderedExtent?.end;
    if (bins === this.#renderedBins && !extentChanged) return;
    this.#renderedBins = bins;
    this.#renderedExtent = extent;
    container.replaceChildren(...histogramBars(container.ownerDocument, bins, extent));
  }

  #land(bins: readonly HonuaTimeSliderHistogramBin[], failure?: { readonly error: unknown }): void {
    this.#request = undefined;
    this.#counted = bins;
    this.#hooks.changed();
    this.#hooks.counted(failure ? { bins, error: failure.error } : { bins });
  }
}

/** The controller state the histogram draws against. */
export interface HistogramView {
  readonly window: HonuaTimeSliderWindow;
  readonly extent: HonuaTimeSliderWindow;
}

/** The histogram container and its screen-reader summary, placed above the scrubber. */
export function histogramTemplate(): string {
  return `
          <div class="histogram" part="histogram" data-time-histogram aria-hidden="true" hidden></div>
          <span class="visually-hidden" id="${SUMMARY_ID}" data-time-histogram-summary></span>`;
}

export function histogramStyles(): string {
  return themedCss`
    .histogram { block-size: 32px; inline-size: 100%; margin-block-end: 4px; position: relative; }
    .histogram[hidden] { display: none; }
    .histogram-bar { background: var(--honua-ui-border); inset-block-end: 0; position: absolute; }
    .histogram-bar[data-in-window] { background: var(--honua-ui-accent); opacity: 0.6; }
    .visually-hidden {
      block-size: 1px;
      clip-path: inset(50%);
      inline-size: 1px;
      overflow: hidden;
      position: absolute;
      white-space: nowrap;
    }
    @media (forced-colors: active), (prefers-contrast: more) {
      .histogram-bar { background: GrayText; forced-color-adjust: none; }
      .histogram-bar[data-in-window] { background: Highlight; opacity: 1; }
    }
  `;
}

/** Points the scrubber's accessible description at the summary, or detaches it when there is none. */
function describeScrubber(root: ShadowRoot, text: string | undefined): void {
  const summary = root.querySelector("[data-time-histogram-summary]");
  const slider = root.querySelector("[data-time-slider]");
  if (summary && summary.textContent !== (text ?? "")) summary.textContent = text ?? "";
  if (text === undefined) slider?.removeAttribute("aria-describedby");
  else slider?.setAttribute("aria-describedby", SUMMARY_ID);
}

function summaryText(
  messages: HonuaTimeSliderMessages,
  { windowCount, totalCount }: { windowCount: number; totalCount: number },
): string {
  return (
    messages.histogramSummary?.(windowCount, totalCount) ??
    `${windowCount} of ${totalCount} features in the periods this window overlaps`
  );
}

function markWindow(
  container: HTMLElement,
  bins: readonly HonuaTimeSliderHistogramBin[],
  window: HonuaTimeSliderWindow,
): { windowCount: number; totalCount: number } {
  let windowCount = 0;
  let totalCount = 0;
  bins.forEach((bin, index) => {
    const inWindow = bin.start < window.end && bin.end > window.start;
    totalCount += bin.count;
    if (inWindow) windowCount += bin.count;
    container.children[index]?.toggleAttribute("data-in-window", inWindow);
  });
  return { windowCount, totalCount };
}

function isUsableBin(bin: HonuaTimeSliderHistogramBin): boolean {
  return Number.isFinite(bin.start) && Number.isFinite(bin.end) && bin.end > bin.start && bin.count >= 0;
}

function equalBuckets(extent: HonuaTimeSliderWindow, count: number): HonuaTimeSliderWindow[] {
  const width = (extent.end - extent.start) / count;
  return Array.from({ length: count }, (_, index) => ({
    start: extent.start + index * width,
    end: index === count - 1 ? extent.end : extent.start + (index + 1) * width,
  }));
}

function binsFromCounts(
  buckets: readonly HonuaTimeSliderWindow[],
  counts: readonly number[],
): HonuaTimeSliderHistogramBin[] {
  const usable =
    Array.isArray(counts) &&
    counts.length === buckets.length &&
    counts.every((count) => Number.isFinite(count) && count >= 0);
  if (!usable) throw new TypeError("The histogram counter must return one non-negative count per bucket.");
  return buckets.map((bucket, index) => ({ ...bucket, count: counts[index] ?? 0 }));
}

/** One bar per bin, placed along the extent and scaled against the tallest bin. */
function histogramBars(
  document: Document,
  bins: readonly HonuaTimeSliderHistogramBin[],
  extent: HonuaTimeSliderWindow | undefined,
): HTMLElement[] {
  if (!extent || extent.end <= extent.start) return [];
  const span = extent.end - extent.start;
  const tallest = Math.max(1, ...bins.map((bin) => bin.count));
  const percentOfSpan = (milliseconds: number) => `${((milliseconds / span) * PERCENT).toFixed(POSITION_DECIMALS)}%`;
  return bins.map((bin) => {
    const bar = document.createElement("span");
    bar.className = "histogram-bar";
    bar.setAttribute("part", "histogram-bar");
    const start = Math.max(bin.start, extent.start);
    const end = Math.min(bin.end, extent.end);
    bar.style.insetInlineStart = percentOfSpan(start - extent.start);
    bar.style.inlineSize = percentOfSpan(Math.max(0, end - start));
    bar.style.blockSize = `${((bin.count / tallest) * PERCENT).toFixed(HEIGHT_DECIMALS)}%`;
    return bar;
  });
}
