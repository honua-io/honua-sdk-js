// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  UNBOUNDED,
  acceptAggregateArtifact,
  analyticsArtifactIdentity,
  analyticsProvenance,
} from "../src/analytics/index.js";
import type { AnalyticsArtifact, AnalyticsStatisticSnapshot, AnalyticsStatisticWatch } from "../src/analytics/index.js";
import {
  type HonuaIndicatorElement,
  POLITE_ANNOUNCEMENT_INTERVAL_MS,
  defineHonuaWebComponents,
  indicatorState,
  indicatorValue,
} from "../src/web-components/index.js";

const COUNT = { field: "*", fn: "count", label: "Parcels", unit: "count", unitSystem: "count" } as const;

function aggregate(value: number | null, sequence = 0): AnalyticsArtifact {
  return acceptAggregateArtifact({
    identity: analyticsArtifactIdentity({
      artifactId: "parcel-count",
      sourceId: "parcels",
      sequence,
      acceptedAt: "2026-11-28T12:00:00.000Z",
    }),
    provenance: analyticsProvenance({ computedBy: "server", bounds: UNBOUNDED }),
    measure: COUNT,
    marks: [{ key: "count", label: "Parcels", value, measure: COUNT }],
  });
}

/** A hand-driven watch that counts its live subscribers. */
function manualWatch(initial: AnalyticsStatisticSnapshot): AnalyticsStatisticWatch & {
  emit(next: AnalyticsStatisticSnapshot): void;
  readonly subscriberCount: number;
} {
  let snapshot = initial;
  const listeners = new Set<(value: AnalyticsStatisticSnapshot) => void>();
  return {
    mode: "in-view",
    get status() {
      return snapshot.status;
    },
    get artifact() {
      return snapshot.artifact;
    },
    get error() {
      return snapshot.error;
    },
    get subscriberCount() {
      return listeners.size;
    },
    subscribe(listener) {
      listeners.add(listener);
      listener(snapshot);
      return () => listeners.delete(listener);
    },
    async refresh() {},
    dispose() {},
    emit(next) {
      snapshot = next;
      for (const listener of listeners) listener(snapshot);
    },
  };
}

function mount(): HonuaIndicatorElement {
  const element = document.createElement("honua-indicator");
  document.body.append(element);
  return element;
}

function root(element: HTMLElement): ShadowRoot {
  if (!element.shadowRoot) throw new Error("missing shadow root");
  return element.shadowRoot;
}

it("indicator model: reads the headline value only from aggregate artifacts", () => {
  expect(indicatorValue(aggregate(42))).toBe(42);
  expect(indicatorValue(aggregate(null))).toBeNull();
  expect(indicatorValue(undefined)).toBeNull();
});

it("indicator model: maps statistic snapshots to indicator states", () => {
  expect(indicatorState(undefined)).toBe("unbound");
  expect(indicatorState({ status: "loading" })).toBe("loading");
  expect(indicatorState({ status: "loading", artifact: aggregate(1) })).toBe("ready");
  expect(indicatorState({ status: "error", error: new Error("x") })).toBe("error");
  expect(indicatorState({ status: "ready", artifact: aggregate(null) })).toBe("empty");
  expect(indicatorState({ status: "disposed" })).toBe("unbound");
});

let consoleError: ReturnType<typeof vi.spyOn>;
let consoleWarn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  document.body.replaceChildren();
  defineHonuaWebComponents();
  consoleError = vi.spyOn(console, "error");
  consoleWarn = vi.spyOn(console, "warn");
});

afterEach(() => {
  expect(consoleError).not.toHaveBeenCalled();
  expect(consoleWarn).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

it("<honua-indicator>: renders loading, ready, empty and error states with live-region semantics", () => {
  const watch = manualWatch({ status: "loading" });
  const element = mount();
  expect(root(element).querySelector("[part=status]")?.textContent).toBe("No statistic is bound.");

  element.statistic = watch;
  const section = () => root(element).querySelector("section");
  expect(section()?.getAttribute("aria-busy")).toBe("true");
  expect(section()?.dataset.state).toBe("loading");

  watch.emit({ status: "ready", artifact: aggregate(1204) });
  expect(section()?.getAttribute("aria-busy")).toBe("false");
  expect(section()?.getAttribute("aria-label")).toBe("Parcels");
  const value = root(element).querySelector("[part=value]");
  expect(value?.textContent).toBe("1,204");
  const announcement = root(element).querySelector("[part=announcement]");
  expect(announcement?.getAttribute("role")).toBe("status");
  expect(announcement?.getAttribute("aria-live")).toBe("polite");
  expect(announcement?.textContent).toBe("Parcels: 1,204");

  watch.emit({ status: "ready", artifact: aggregate(null) });
  expect(section()?.dataset.state).toBe("empty");

  expect(root(element).querySelector("button, input, select, a, [tabindex]")).toBeNull();

  watch.emit({ status: "error", error: new Error("offline") });
  expect(root(element).querySelector("[role=alert]")?.textContent).toBe("The statistic could not be loaded.");
});

it("<honua-indicator>: shows the share of a comparison statistic", () => {
  const element = mount();
  element.setAttribute("unit", "parcels");
  element.statistic = manualWatch({ status: "ready", artifact: aggregate(25) });
  element.comparison = manualWatch({ status: "ready", artifact: aggregate(200) });
  expect(root(element).querySelector("[part=value]")?.textContent).toBe("25 parcels");
  expect(root(element).querySelector("[part=comparison]")?.textContent).toBe("12.5% of 200");
});

it("<honua-indicator>: renders caller messages in German", () => {
  const element = mount();
  element.setAttribute("locale", "de-DE");
  element.messages = {
    label: "Flurstücke",
    unbound: "Keine Kennzahl verbunden.",
    loading: "Wird geladen …",
    empty: "Kein Wert.",
    error: () => "Kennzahl nicht verfügbar.",
    comparison: (share, reference) => `${share} von ${reference}`,
  };
  expect(root(element).querySelector("[part=status]")?.textContent).toBe("Keine Kennzahl verbunden.");
  const watch = manualWatch({ status: "loading" });
  element.statistic = watch;
  expect(root(element).querySelector("[part=status]")?.textContent).toBe("Wird geladen …");
  watch.emit({ status: "ready", artifact: aggregate(1500) });
  element.comparison = manualWatch({ status: "ready", artifact: aggregate(3000) });
  element.setAttribute("label", "Flurstücke im Ausschnitt");
  expect(root(element).querySelector("h3")?.textContent).toBe("Flurstücke im Ausschnitt");
  expect(root(element).querySelector("[part=value]")?.textContent).toBe("1.500");
  expect(root(element).querySelector("[part=comparison]")?.textContent).toBe("50\u00a0% von 3.000");
  watch.emit({ status: "ready", artifact: aggregate(null) });
  expect(root(element).querySelector("[part=status]")?.textContent).toBe("Kein Wert.");
  watch.emit({ status: "error", error: new Error("x") });
  expect(root(element).querySelector("[role=alert]")?.textContent).toBe("Kennzahl nicht verfügbar.");
});

it("<honua-indicator>: formats with the default locale when the locale attribute is not a valid tag", () => {
  const element = mount();
  element.setAttribute("locale", "en_US");
  element.statistic = manualWatch({ status: "ready", artifact: aggregate(1204) });
  expect(root(element).querySelector("[part=value]")?.textContent).toBe("1,204");
});

it("<honua-indicator>: releases every statistic subscription on disconnect and takes exactly one on reconnect", () => {
  const statistic = manualWatch({ status: "ready", artifact: aggregate(3) });
  const comparison = manualWatch({ status: "ready", artifact: aggregate(9) });
  const element = mount();
  element.statistic = statistic;
  element.comparison = comparison;
  element.statistic = statistic;
  expect(statistic.subscriberCount).toBe(1);
  expect(comparison.subscriberCount).toBe(1);

  element.remove();
  expect(statistic.subscriberCount).toBe(0);
  expect(comparison.subscriberCount).toBe(0);
  statistic.emit({ status: "ready", artifact: aggregate(4) });

  document.body.append(element);
  expect(statistic.subscriberCount).toBe(1);
  expect(root(element).querySelector("[part=value]")?.textContent).toBe("4");
  element.remove();
});

it("<honua-indicator>: ignores an unusable precision on the measure", () => {
  const element = mount();
  const artifact = aggregate(12.345);
  element.statistic = manualWatch({
    status: "ready",
    artifact: { ...artifact, measure: { ...artifact.measure, precision: -1 } } as AnalyticsArtifact,
  });
  expect(root(element).querySelector("[part=value]")?.textContent).toBe("12.35");
});

it("<honua-indicator>: announces a burst of updates once, then the settled figure", () => {
  vi.useFakeTimers();
  try {
    const watch = manualWatch({ status: "ready", artifact: aggregate(1) });
    const element = mount();
    element.statistic = watch;
    const announcement = () => root(element).querySelector("[part=announcement]")?.textContent;
    expect(announcement()).toBe("Parcels: 1");
    for (const value of [2, 3, 4, 5]) {
      watch.emit({ status: "loading", artifact: aggregate(value - 1) });
      watch.emit({ status: "ready", artifact: aggregate(value) });
    }
    expect(root(element).querySelector("[part=value]")?.textContent).toBe("5");
    expect(announcement()).toBe("Parcels: 1");
    vi.advanceTimersByTime(POLITE_ANNOUNCEMENT_INTERVAL_MS);
    expect(announcement()).toBe("Parcels: 5");
    watch.emit({ status: "ready", artifact: aggregate(6) });
    element.remove();
    vi.advanceTimersByTime(POLITE_ANNOUNCEMENT_INTERVAL_MS);
    expect(announcement()).toBe("Parcels: 5");
  } finally {
    vi.useRealTimers();
  }
});

it("<honua-indicator>: drops a figure still waiting to be announced when the statistic fails", () => {
  vi.useFakeTimers();
  try {
    const watch = manualWatch({ status: "ready", artifact: aggregate(1) });
    const element = mount();
    element.statistic = watch;
    watch.emit({ status: "ready", artifact: aggregate(2) });
    watch.emit({ status: "error", error: new Error("statistic failed") });
    vi.advanceTimersByTime(POLITE_ANNOUNCEMENT_INTERVAL_MS);
    expect(root(element).querySelector("[part=announcement]")?.textContent).toBe("Parcels: 1");
  } finally {
    vi.useRealTimers();
  }
});
