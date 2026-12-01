/**
 * Optional binding connecting {@link HonuaTemporalClient} as-of history reads
 * to `<honua-time-slider>` without coupling the slider element to HTTP clients.
 */

import type { TemporalAsOfResponse, TemporalCapability, TemporalLayerTarget } from "../core/temporal-types.js";
import type { HonuaTimeChangeDetail } from "./types.js";

/** Structural subset of `HonuaTemporalClient` used by the time-slider binding. */
export interface TemporalHistoryReader {
  capabilities(layer: TemporalLayerTarget, signal?: AbortSignal): Promise<TemporalCapability>;
  queryAsOf(
    layer: TemporalLayerTarget,
    options?: { readonly timestamp?: string; readonly limit?: number; readonly signal?: AbortSignal },
  ): Promise<TemporalAsOfResponse>;
}

/** Minimal `<honua-time-slider>` host contract for temporal history binding. */
export interface TemporalHistorySliderHost {
  addEventListener(type: string, listener: EventListener): void;
  removeEventListener(type: string, listener: EventListener): void;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  readonly playback?: { readonly window: { readonly start: number; readonly end: number } };
}

export interface TemporalHistorySliderBindingOptions {
  readonly client: TemporalHistoryReader;
  readonly layer: TemporalLayerTarget;
  readonly limit?: number;
  readonly cursorEdge?: "end" | "start";
  readonly onSnapshot: (snapshot: TemporalAsOfResponse, detail?: HonuaTimeChangeDetail) => void;
  readonly onError?: (error: unknown) => void;
}

export interface TemporalHistorySliderBinding {
  /** Verify layer temporal capabilities and query the slider's current instant if supported. */
  refresh(): Promise<TemporalCapability>;
  /** Detach slider listeners and abort any in-flight temporal read. */
  dispose(): void;
}

/**
 * Bind `<honua-time-slider>` `honua-time-change` events to `HonuaTemporalClient.queryAsOf`.
 * Cancels superseded in-flight queries and marks the slider unavailable when the layer lacks history.
 */
export function bindTemporalHistoryToTimeSlider(
  slider: TemporalHistorySliderHost,
  options: TemporalHistorySliderBindingOptions,
): TemporalHistorySliderBinding {
  return new TemporalSliderController(slider, options);
}

class TemporalSliderController implements TemporalHistorySliderBinding {
  private active: AbortController | undefined;
  private disposed = false;
  private generation = 0;
  private readonly onTimeChange: EventListener;

  public constructor(
    private readonly slider: TemporalHistorySliderHost,
    private readonly options: TemporalHistorySliderBindingOptions,
  ) {
    this.onTimeChange = (event) => {
      const detail = (event as CustomEvent<HonuaTimeChangeDetail>).detail;
      if (!detail?.window) return;
      const epochMs = this.options.cursorEdge === "start" ? detail.window.start : detail.window.end;
      void this.runAsOfQuery({ epochMs, detail });
    };
    this.slider.addEventListener("honua-time-change", this.onTimeChange);
  }

  public async refresh(): Promise<TemporalCapability> {
    const controller = new AbortController();
    this.active?.abort();
    this.active = controller;
    const cap = await this.options.client.capabilities(this.options.layer, controller.signal);
    if (this.disposed) return cap;
    if (!cap.supportsHistory || !cap.supportsAsOf) {
      this.slider.setAttribute("unavailable-reason", "Layer does not support temporal as-of history.");
      return cap;
    }
    this.slider.removeAttribute("unavailable-reason");
    const current = this.slider.playback?.window;
    if (current) {
      await this.runAsOfQuery({ epochMs: this.options.cursorEdge === "start" ? current.start : current.end });
    }
    return cap;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.generation += 1;
    this.active?.abort();
    this.active = undefined;
    this.slider.removeEventListener("honua-time-change", this.onTimeChange);
  }

  private async runAsOfQuery(target: {
    readonly epochMs: number;
    readonly detail?: HonuaTimeChangeDetail;
  }): Promise<void> {
    if (this.disposed || !Number.isFinite(target.epochMs)) return;
    this.active?.abort();
    const controller = new AbortController();
    this.active = controller;
    const seq = ++this.generation;
    try {
      const snapshot = await this.options.client.queryAsOf(this.options.layer, {
        timestamp: new Date(target.epochMs).toISOString(),
        limit: this.options.limit,
        signal: controller.signal,
      });
      if (!this.disposed && seq === this.generation) {
        this.active = undefined;
        this.options.onSnapshot(snapshot, target.detail);
      }
    } catch (error) {
      if (!this.disposed && seq === this.generation && !controller.signal.aborted) {
        this.active = undefined;
        this.options.onError?.(error);
      }
    }
  }
}
