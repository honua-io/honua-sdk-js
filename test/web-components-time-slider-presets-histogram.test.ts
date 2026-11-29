// @vitest-environment jsdom

import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { createTemporalPlayback } from "../src/map/index.js";
import type {
  HonuaTimeChangeDetail,
  HonuaTimeHistogramChangeDetail,
  HonuaTimePlaybackChangeDetail,
  HonuaTimeSliderPlayback,
} from "../src/web-components/index.js";
import { type HonuaTimeSliderElement, defineHonuaWebComponents } from "../src/web-components/index.js";

const DAY = 24 * 60 * 60 * 1000;
const WEEK = 7 * DAY;
const START = Date.parse("2026-06-01T00:00:00Z");
const END = START + 30 * DAY;
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

type Listener = (payload: { window: { start: number; end: number } }) => void;

/** A hand-driven controller without `setWindow`, so presets stay hidden. */
class FakePlayback implements HonuaTimeSliderPlayback {
  playing = false;
  window = { start: START + 5 * DAY, end: START + 6 * DAY };
  extent = { start: START, end: END };
  stepMs = DAY;
  speed = 1;
  playCalls = 0;
  readonly #listeners = new Map<string, Set<Listener>>();

  play(): void {
    this.playCalls += 1;
    this.playing = true;
    this.emit("play");
  }

  pause(): void {
    this.playing = false;
    this.emit("pause");
  }

  scrub(time: number): void {
    const span = this.window.end - this.window.start;
    const start = Math.min(Math.max(time, this.extent.start), this.extent.end - span);
    this.window = { start, end: start + span };
  }

  on(type: string, listener: Listener): { remove(): void } {
    const set = this.#listeners.get(type) ?? new Set();
    set.add(listener);
    this.#listeners.set(type, set);
    return { remove: () => set.delete(listener) };
  }

  emit(type: string): void {
    for (const listener of [...(this.#listeners.get(type) ?? [])]) listener({ window: this.window });
  }
}

const disposers: (() => void)[] = [];

beforeEach(() => {
  document.body.innerHTML = "";
});

afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  vi.unstubAllGlobals();
});

function realPlayback() {
  const playback = createTemporalPlayback({ extent: [START, END], windowMs: DAY, stepMs: DAY, apply: () => undefined });
  disposers.push(() => playback.dispose());
  return playback;
}

function mount(attributes: Record<string, string> = {}, playback?: HonuaTimeSliderPlayback): HonuaTimeSliderElement {
  defineHonuaWebComponents();
  const element = document.createElement("honua-time-slider") as HonuaTimeSliderElement;
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  document.body.append(element);
  if (playback) element.playback = playback;
  return element;
}

function query<E extends Element>(element: HonuaTimeSliderElement, selector: string): E | null {
  return element.shadowRoot?.querySelector<E>(selector) ?? null;
}

function presetSelect(element: HonuaTimeSliderElement): HTMLSelectElement {
  const select = query<HTMLSelectElement>(element, "[data-time-preset]");
  if (!select) throw new Error("missing preset control");
  return select;
}

function choosePreset(element: HonuaTimeSliderElement, value: string): void {
  presetSelect(element).value = value;
  presetSelect(element).dispatchEvent(new Event("change"));
}

function scrubber(element: HonuaTimeSliderElement): HTMLElement {
  const node = query<HTMLElement>(element, "[data-time-slider]");
  if (!node) throw new Error("missing scrubber");
  return node;
}

function bars(element: HonuaTimeSliderElement): HTMLElement[] {
  return [...(element.shadowRoot?.querySelectorAll<HTMLElement>("[data-time-histogram] .histogram-bar") ?? [])];
}

function collect<D>(target: EventTarget, name: string): D[] {
  const details: D[] = [];
  target.addEventListener(name, (event) => details.push((event as CustomEvent<D>).detail));
  return details;
}

test("window-presets parses duration units and drops invalid and repeated tokens", () => {
  const element = mount({ "window-presets": "2h, 90m, junk, 0d, 7200000, all" });
  expect(element.windowPresets).toEqual([2 * 3_600_000, 90 * 60_000, "all"]);
  element.windowPresets = [DAY, "all"];
  expect(element.getAttribute("window-presets")).toBe(`${DAY},all`);
  element.windowPresets = undefined;
  expect(element.hasAttribute("window-presets")).toBe(false);
});

test("no preset control renders without the attribute or without a controller setWindow", () => {
  const withoutSetWindow = mount({ "window-presets": "1d,all" }, new FakePlayback());
  expect(query(withoutSetWindow, "[data-time-preset]")).toBeNull();
  const withoutAttribute = mount({}, realPlayback());
  expect(query(withoutAttribute, "[data-time-preset]")).toBeNull();
});

test("preset options carry English duration names and the window label", () => {
  const element = mount({ "window-presets": "1d,7d,all" }, realPlayback());
  expect([...presetSelect(element).options].map((option) => option.textContent)).toEqual(["1 day", "1 week", "All"]);
  expect(query(element, "[data-time-preset-label]")?.textContent).toBe("Window");
  expect(element.windowPreset).toBe(DAY);
});

test("a fixed preset goes through setWindow and is reported on honua-time-change", () => {
  const playback = realPlayback();
  const element = mount({ "window-presets": "1d,7d,all" }, playback);
  const changes = collect<HonuaTimeChangeDetail>(element, "honua-time-change");
  choosePreset(element, String(WEEK));
  expect(playback.window.end - playback.window.start).toBe(WEEK);
  expect(element.windowPreset).toBe(WEEK);
  expect(changes.at(-1)).toMatchObject({ source: "preset", preset: WEEK });
  expect(scrubber(element).getAttribute("aria-valuemax")).toBe(String(END - WEEK));
});

test("the all preset pauses and shows one window over the whole extent", () => {
  const playback = realPlayback();
  const element = mount({ "window-presets": "1d,all" }, playback);
  element.play();
  choosePreset(element, "all");
  expect(playback.playing).toBe(false);
  expect(playback.window).toEqual({ start: START, end: END });
  expect(element.windowPreset).toBe("all");
});

test("the all preset disables play, step and the scrubber but not the preset control", () => {
  const playback = realPlayback();
  const element = mount({ "window-presets": "1d,all" }, playback);
  choosePreset(element, "all");
  expect(scrubber(element).getAttribute("aria-disabled")).toBe("true");
  expect(scrubber(element).getAttribute("tabindex")).toBe("-1");
  expect(query<HTMLButtonElement>(element, "[data-time-toggle]")?.disabled).toBe(true);
  for (const button of element.shadowRoot?.querySelectorAll<HTMLButtonElement>("[data-time-step]") ?? []) {
    expect(button.disabled).toBe(true);
  }
  element.play();
  element.step(1);
  expect(playback.playing).toBe(false);
  expect(presetSelect(element).disabled).toBe(false);
});

test("choosing a fixed preset after all re-enables movement", () => {
  const element = mount({ "window-presets": "1d,all" }, realPlayback());
  choosePreset(element, "all");
  choosePreset(element, String(DAY));
  expect(element.windowPreset).toBe(DAY);
  expect(scrubber(element).getAttribute("aria-disabled")).toBe("false");
  expect(query<HTMLButtonElement>(element, "[data-time-toggle]")?.disabled).toBe(false);
});

test("caller messages name the presets and their control", () => {
  const element = mount({ "window-presets": "1d,all" });
  element.messages = {
    windowPresetLabel: "Zeitraum",
    windowPresetOption: (preset) => (preset === "all" ? "Alles" : `${Number(preset) / DAY} Tag`),
  };
  element.playback = realPlayback();
  expect(query(element, "[data-time-preset-label]")?.textContent).toBe("Zeitraum");
  expect([...presetSelect(element).options].map((option) => option.textContent)).toEqual(["1 Tag", "Alles"]);
});

const SUPPLIED_BINS = [
  { start: START, end: START + 5 * DAY, count: 4 },
  { start: START + 5 * DAY, end: START + 10 * DAY, count: 8 },
  { start: START + 10 * DAY, end: END, count: 2 },
  { start: START, end: START, count: 99 },
];

test("supplied bins draw scaled bars and mark the bins the window overlaps", () => {
  const element = mount({}, new FakePlayback());
  expect(query<HTMLElement>(element, "[data-time-histogram]")?.hidden).toBe(true);
  element.histogram = SUPPLIED_BINS;
  expect(query<HTMLElement>(element, "[data-time-histogram]")?.hidden).toBe(false);
  expect(bars(element).map((bar) => bar.style.blockSize)).toEqual(["50.0%", "100.0%", "25.0%"]);
  expect(bars(element).map((bar) => bar.hasAttribute("data-in-window"))).toEqual([false, true, false]);
});

test("the scrubber describes the counts in the overlapping bins", () => {
  const element = mount({}, new FakePlayback());
  expect(scrubber(element).hasAttribute("aria-describedby")).toBe(false);
  element.histogram = SUPPLIED_BINS;
  expect(scrubber(element).getAttribute("aria-describedby")).toBe("honua-time-slider-histogram-summary");
  expect(query(element, "[data-time-histogram-summary]")?.textContent).toBe(
    "8 of 14 features in the periods this window overlaps",
  );
  element.histogram = undefined;
  expect(bars(element)).toHaveLength(0);
  expect(scrubber(element).hasAttribute("aria-describedby")).toBe(false);
});

test("a tick re-marks the existing bars instead of rebuilding them", () => {
  const playback = new FakePlayback();
  const element = mount({}, playback);
  element.histogram = SUPPLIED_BINS;
  const [first] = bars(element);
  playback.scrub(START);
  playback.emit("tick");
  expect(bars(element)[0]).toBe(first);
  expect(bars(element).map((bar) => bar.hasAttribute("data-in-window"))).toEqual([true, false, false]);
});

test("supplied bins are laid out again when a controller with another extent is bound", () => {
  const element = mount({}, new FakePlayback());
  element.histogram = [{ start: START, end: START + 15 * DAY, count: 1 }];
  expect(bars(element)[0]?.style.inlineSize).toBe("50.000%");
  const wider = new FakePlayback();
  wider.extent = { start: START, end: START + 60 * DAY };
  element.playback = wider;
  expect(bars(element)[0]?.style.inlineSize).toBe("25.000%");
});

test("the counter is asked for equal buckets over the extent and its answer is drawn", async () => {
  const element = mount({ "histogram-buckets": "3" }, new FakePlayback());
  const requests: (readonly { start: number; end: number }[])[] = [];
  const changes = collect<HonuaTimeHistogramChangeDetail>(element, "honua-time-histogram-change");
  element.histogramCounter = (buckets) => {
    requests.push(buckets);
    return [1, 2, 3];
  };
  await vi.waitFor(() => expect(changes).toHaveLength(1));
  expect(requests.at(-1)).toEqual([
    { start: START, end: START + 10 * DAY },
    { start: START + 10 * DAY, end: START + 20 * DAY },
    { start: START + 20 * DAY, end: END },
  ]);
  expect(changes[0]).toEqual({ bins: element.histogramBins });
  expect(element.histogramBins.map((bin) => bin.count)).toEqual([1, 2, 3]);
  expect(bars(element)).toHaveLength(3);
});

test("a newer count request aborts the older one so only the newest answer lands", async () => {
  const element = mount({ "histogram-buckets": "2" }, new FakePlayback());
  const signals: AbortSignal[] = [];
  const resolvers: ((counts: readonly number[]) => void)[] = [];
  element.histogramCounter = (_buckets, signal) => {
    signals.push(signal);
    return new Promise((resolve) => resolvers.push(resolve));
  };
  await vi.waitFor(() => expect(resolvers).toHaveLength(1));
  element.setAttribute("histogram-buckets", "4");
  await vi.waitFor(() => expect(resolvers).toHaveLength(2));
  expect(signals[0]?.aborted).toBe(true);
  resolvers[1]?.([5, 5, 5, 5]);
  resolvers[0]?.([9, 9]);
  await vi.waitFor(() => expect(bars(element)).toHaveLength(4));
  expect(element.histogramBins.map((bin) => bin.count)).toEqual([5, 5, 5, 5]);
});

test("changing the counter drops the previous bins at once", async () => {
  const element = mount({ "histogram-buckets": "2" }, new FakePlayback());
  element.histogramCounter = () => [3, 4];
  await vi.waitFor(() => expect(bars(element)).toHaveLength(2));
  element.histogramCounter = () => new Promise<readonly number[]>(() => undefined);
  expect(bars(element)).toHaveLength(0);
  expect(element.histogramBins).toEqual([]);
});

test("a failing counter is reported and draws no bars", async () => {
  const element = mount({ "histogram-buckets": "2" }, new FakePlayback());
  const changes = collect<HonuaTimeHistogramChangeDetail>(element, "honua-time-histogram-change");
  const failure = new Error("count query failed");
  element.histogramCounter = () => Promise.reject(failure);
  await vi.waitFor(() => expect(changes).toHaveLength(1));
  expect(changes[0]).toEqual({ bins: [], error: failure });
  expect(bars(element)).toHaveLength(0);
});

test("a counter returning unusable counts is reported as a TypeError", async () => {
  const element = mount({ "histogram-buckets": "2" }, new FakePlayback());
  const changes = collect<HonuaTimeHistogramChangeDetail>(element, "honua-time-histogram-change");
  element.histogramCounter = () => [1, -1];
  await vi.waitFor(() => expect(changes).toHaveLength(1));
  expect(changes[0]?.error).toBeInstanceOf(TypeError);
  expect(bars(element)).toHaveLength(0);
});

test("autoplay is declined under prefers-reduced-motion, while an explicit play still works", () => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === REDUCED_MOTION_QUERY }));
  const changes = collect<HonuaTimePlaybackChangeDetail>(document, "honua-time-playback-change");
  const playback = new FakePlayback();
  const element = mount({ autoplay: "" }, playback);
  expect(playback.playCalls).toBe(0);
  expect(changes.at(-1)).toMatchObject({ playing: false, autoplaySuppressed: true });
  element.play();
  expect(playback.playing).toBe(true);
});

test("autoplay starts once per binding without reduced motion", () => {
  const playback = new FakePlayback();
  const element = mount({ autoplay: "" }, playback);
  expect(playback.playCalls).toBe(1);
  element.remove();
  document.body.append(element);
  expect(playback.playCalls).toBe(1);
});

test("controller apply errors reach honua-time-playback-change", () => {
  const playback = new FakePlayback();
  const element = mount({}, playback);
  const changes = collect<HonuaTimePlaybackChangeDetail>(element, "honua-time-playback-change");
  playback.emit("error");
  expect(changes).toHaveLength(1);
  expect(Object.hasOwn(changes[0] ?? {}, "error")).toBe(true);
});
