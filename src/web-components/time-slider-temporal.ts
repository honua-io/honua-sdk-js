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
  const state: BindingState = { active: undefined, disposed: false, generation: 0 };
  const onTimeChange: EventListener = (event) => {
    const detail = (event as CustomEvent<HonuaTimeChangeDetail>).detail;
    if (!detail?.window) return;
    const instant = options.cursorEdge === "start" ? detail.window.start : detail.window.end;
    void runAsOfQuery(state, options, { epochMs: instant, detail });
  };
  slider.addEventListener("honua-time-change", onTimeChange);
  return {
    refresh: () => refreshTemporalBinding(slider, state, options),
    dispose: () => {
      if (state.disposed) return;
      state.disposed = true;
      state.generation += 1;
      state.active?.abort();
      state.active = undefined;
      slider.removeEventListener("honua-time-change", onTimeChange);
    },
  };
}

interface BindingState {
  active: AbortController | undefined;
  disposed: boolean;
  generation: number;
}

async function runAsOfQuery(
  state: BindingState,
  options: TemporalHistorySliderBindingOptions,
  target: { readonly epochMs: number; readonly detail?: HonuaTimeChangeDetail },
): Promise<void> {
  if (state.disposed || !Number.isFinite(target.epochMs)) return;
  state.active?.abort();
  const controller = new AbortController();
  state.active = controller;
  const seq = ++state.generation;
  try {
    const snapshot = await options.client.queryAsOf(options.layer, {
      timestamp: new Date(target.epochMs).toISOString(),
      limit: options.limit,
      signal: controller.signal,
    });
    if (!state.disposed && seq === state.generation) {
      state.active = undefined;
      options.onSnapshot(snapshot, target.detail);
    }
  } catch (error) {
    if (!state.disposed && seq === state.generation && !controller.signal.aborted) {
      state.active = undefined;
      options.onError?.(error);
    }
  }
}

async function refreshTemporalBinding(
  slider: TemporalHistorySliderHost,
  state: BindingState,
  options: TemporalHistorySliderBindingOptions,
): Promise<TemporalCapability> {
  const controller = new AbortController();
  state.active?.abort();
  state.active = controller;
  const cap = await options.client.capabilities(options.layer, controller.signal);
  if (state.disposed) return cap;
  if (!cap.supportsHistory || !cap.supportsAsOf) {
    slider.setAttribute("unavailable-reason", "Layer does not support temporal as-of history.");
    return cap;
  }
  slider.removeAttribute("unavailable-reason");
  const current = slider.playback?.window;
  if (current) {
    await runAsOfQuery(state, options, {
      epochMs: options.cursorEdge === "start" ? current.start : current.end,
    });
  }
  return cap;
}
