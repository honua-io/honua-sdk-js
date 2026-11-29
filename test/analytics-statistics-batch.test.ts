import { afterEach, expect, it, vi } from "vitest";

import { requestAnalyticsStatistics, watchAnalyticsStatistics } from "../src/analytics/index.js";
import type { AnalyticsBatchFigures } from "../src/analytics/index.js";
import { createExplorationContext } from "../src/exploration/context.js";
import { parcelSource } from "./analytics-parcel-source.js";

const ACCEPTED_AT = "2026-11-28T12:00:00.000Z";
const EXTENT = { xmin: -158, ymin: 21, xmax: -157, ymax: 22, spatialReference: { wkid: 4326 } };
const SCALARS: AnalyticsBatchFigures = {
  parcels: { kind: "count" },
  assessed: { kind: "sum", field: "value" },
  meanArea: { kind: "mean", field: "area" },
  smallest: { kind: "min", field: "area" },
  largest: { kind: "max", field: "area" },
};

function headline(batch: {
  readonly artifacts: Readonly<Record<string, { readonly marks: readonly { readonly value: unknown }[] }>>;
}) {
  return Object.fromEntries(Object.entries(batch.artifacts).map(([id, artifact]) => [id, artifact.marks[0]?.value]));
}

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

afterEach(() => vi.useRealTimers());

it("requestAnalyticsStatistics: scalar figures share one aggregate request", async () => {
  const { widgets, calls } = parcelSource({ pushdown: true });
  const batch = await requestAnalyticsStatistics(widgets, SCALARS, { artifactId: "kpi", acceptedAt: ACCEPTED_AT });
  expect(batch.requests).toBe(1);
  expect(calls).toHaveLength(1);
  expect(calls[0].query.aggregation?.metrics.map((metric) => metric.fn)).toEqual(["count", "sum", "avg", "min", "max"]);
  expect(headline(batch)).toEqual({ parcels: 3, assessed: 1300, meanArea: 100 / 3, smallest: 10, largest: 60 });
  expect(batch.artifacts.parcels.identity.artifactId).toBe("kpi:parcels");
});

it("requestAnalyticsStatistics: grouped, distinct and histogram figures add one request each", async () => {
  const { widgets, calls } = parcelSource({ pushdown: true });
  const batch = await requestAnalyticsStatistics(
    widgets,
    {
      ...SCALARS,
      byZone: { kind: "grouped-count", field: "zone" },
      byZoneAgain: { kind: "grouped-count", field: "zone" },
      zones: { kind: "distinct", field: "zone" },
      areas: { kind: "distinct", field: "area" },
      areaBins: { kind: "histogram", field: "area", bins: 2, min: 0, max: 100 },
    },
    { artifactId: "kpi", acceptedAt: ACCEPTED_AT },
  );
  expect(batch.requests).toBe(5);
  expect(calls).toHaveLength(5);
  const labels = (id: string) => batch.artifacts[id].marks.map((mark) => (mark as { label: string }).label);
  expect(labels("byZone")).toEqual(["R1", "C2"]);
  expect(labels("byZoneAgain")).toEqual(["R1", "C2"]);
  expect(labels("zones")).toEqual(["C2", "R1"]);
  expect(labels("areas")).toEqual(["10", "30", "60"]);
  expect(batch.artifacts.areaBins.marks.map((mark) => mark.value)).toEqual([2, 1]);
});

it("requestAnalyticsStatistics: without aggregate pushdown each scalar falls back to its own request", async () => {
  const { widgets, calls } = parcelSource({ pushdown: false });
  const batch = await requestAnalyticsStatistics(widgets, SCALARS, { artifactId: "kpi", acceptedAt: ACCEPTED_AT });
  expect(batch.requests).toBe(5);
  expect(calls).toHaveLength(5);
  expect(headline(batch)).toEqual({ parcels: 3, assessed: 1300, meanArea: 100 / 3, smallest: 10, largest: 60 });
});

it("requestAnalyticsStatistics: a widget source without formulas still batches by falling back", async () => {
  const { widgets } = parcelSource({ pushdown: true });
  const { formulas: _formulas, ...withoutFormulas } = widgets;
  const batch = await requestAnalyticsStatistics(withoutFormulas, SCALARS, {
    artifactId: "kpi",
    acceptedAt: ACCEPTED_AT,
  });
  expect(batch.requests).toBe(5);
  expect(headline(batch).assessed).toBe(1300);
});

function watchInView(debounceMs?: number) {
  const parcels = parcelSource({ pushdown: true, deferred: true });
  const ctx = createExplorationContext({ datasetId: "parcels", sourceIds: ["parcels"] });
  const view = ctx.connectView({ id: "dashboard", role: "chart" });
  const watch = watchAnalyticsStatistics(
    parcels.widgets,
    { parcels: { kind: "count" }, byZone: { kind: "grouped-count", field: "zone" } },
    {
      view,
      mode: "in-view",
      artifactId: "kpi",
      acceptedAt: ACCEPTED_AT,
      ...(debounceMs === undefined ? {} : { debounceMs }),
    },
  );
  return { ...parcels, view, watch };
}

it("watchAnalyticsStatistics: debounces in-view changes into one batch", async () => {
  vi.useFakeTimers();
  const { view, watch, calls } = watchInView();
  await vi.advanceTimersByTimeAsync(0);
  expect(calls).toHaveLength(2);
  for (const xmin of [-157.9, -157.8, -157.7]) view.setExtent({ ...EXTENT, xmin });
  await vi.advanceTimersByTimeAsync(0);
  expect(calls).toHaveLength(2);
  expect(calls.every((call) => call.query.signal?.aborted)).toBe(true);
  await vi.advanceTimersByTimeAsync(150);
  expect(calls).toHaveLength(4);
  expect(calls[2].query.spatialFilter?.geometry).toMatchObject({ xmin: -157.7 });
  watch.dispose();
});

it("watchAnalyticsStatistics: aborts the superseded batch and never lets its answer overwrite a newer one", async () => {
  const { view, watch, calls } = watchInView(0);
  view.setExtent(EXTENT);
  await flush();
  expect(calls).toHaveLength(4);
  expect(calls.slice(0, 2).every((call) => call.query.signal?.aborted)).toBe(true);
  for (const call of calls.slice(2)) call.release();
  await flush();
  const newer = watch.artifacts.parcels;
  expect(watch.status).toBe("ready");
  for (const call of calls.slice(0, 2)) call.release();
  await flush();
  expect(watch.artifacts.parcels).toBe(newer);
  expect(newer.identity.sequence).toBe(1);
  watch.dispose();
});

it("watchAnalyticsStatistics: indicator and chart figures share one batch per change", async () => {
  const { view, watch, calls } = watchInView(0);
  const indicator = watch.figure("parcels");
  const chart = watch.figure("byZone");
  const indicatorValues: unknown[] = [];
  const chartStatuses: string[] = [];
  indicator.subscribe((snapshot) => indicatorValues.push(snapshot.artifact?.marks[0]?.value));
  chart.subscribe((snapshot) => chartStatuses.push(snapshot.status));
  await flush();
  for (const call of calls) call.release();
  await flush();
  view.setFilter("status", { field: "status", operator: "=", value: "OPEN" });
  await flush();
  expect(calls).toHaveLength(4);
  for (const call of calls.slice(2)) call.release();
  await flush();
  expect(indicator.artifact?.marks[0]?.value).toBe(3);
  expect(chart.artifact?.kind).toBe("category");
  expect(chartStatuses).toEqual(["loading", "ready", "loading", "ready"]);
  expect(indicatorValues.at(-1)).toBe(3);
  expect(() => watch.figure("missing")).toThrow(RangeError);
  watch.dispose();
  expect(chart.status).toBe("disposed");
});

it("requestAnalyticsStatistics: a scalar figure leaves out only the clauses it wrote", async () => {
  const { widgets, calls } = parcelSource({ pushdown: true });
  const ctx = createExplorationContext({ datasetId: "parcels", sourceIds: ["parcels"] });
  const view = ctx.connectView({ id: "dashboard", role: "chart" });
  view.setFilter("analytics:kpi:parcels:marks", { field: "zone", operator: "=", value: "R1" });
  const batch = await requestAnalyticsStatistics(widgets, SCALARS, { artifactId: "kpi", state: view.state });
  const metricsOf = (call: (typeof calls)[number]) => call.query.aggregation?.metrics.map((metric) => metric.fn);
  const own = calls.find((call) => metricsOf(call)?.join() === "count");
  const others = calls.find((call) => call !== own);
  expect(batch.requests).toBe(2);
  expect(own?.query.where ?? "").not.toContain("zone");
  expect(metricsOf(others!)).toEqual(["sum", "avg", "min", "max"]);
  expect(others?.query.where).toContain("zone");
});

it("watchAnalyticsStatistics: a failed figure aborts the rest of its batch", async () => {
  const parcels = parcelSource({ pushdown: true, deferred: true });
  const failing = { ...parcels.widgets, histogram: async () => Promise.reject(new Error("histogram unavailable")) };
  const ctx = createExplorationContext({ datasetId: "parcels", sourceIds: ["parcels"] });
  const view = ctx.connectView({ id: "dashboard", role: "chart" });
  const watch = watchAnalyticsStatistics(
    failing,
    { parcels: { kind: "count" }, bins: { kind: "histogram", field: "area" } },
    { view, artifactId: "kpi" },
  );
  await flush();
  expect(watch.status).toBe("error");
  expect(parcels.calls[0].query.signal?.aborted).toBe(true);
  watch.dispose();
});
