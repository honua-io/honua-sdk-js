import { describe, expect, it } from "vitest";

import {
  type AnalyticsBatchFigures,
  type AnalyticsStatisticsBatch,
  HonuaAnalyticsError,
  requestAnalyticsStatistics,
  watchAnalyticsStatistics,
  withServerFigures,
} from "../src/analytics/index.js";
import { queryFilter } from "../src/contract/query-filter.js";
import { createExplorationContext } from "../src/exploration/context.js";
import { aggregateFixture, aggregateManifest, manifestWithoutAggregate } from "./helpers/honua-aggregate-fixtures.js";

const ACCEPTED_AT = "2026-11-29T12:00:00.000Z";
const DASHBOARD: AnalyticsBatchFigures = {
  total: { kind: "count" },
  idSum: { kind: "sum", field: "objectid" },
  idMean: { kind: "mean", field: "objectid" },
  idMin: { kind: "min", field: "objectid" },
  idMax: { kind: "max", field: "objectid" },
  byCategory: { kind: "grouped-count", field: "category" },
  categories: { kind: "distinct", field: "category" },
  ids: { kind: "histogram", field: "objectid", bins: 2 },
};

function marks(batch: AnalyticsStatisticsBatch, id: string) {
  return batch.artifacts[id]?.marks.map((mark) => ({ label: (mark as { label?: string }).label, value: mark.value }));
}

async function batchOver(figures: AnalyticsBatchFigures, analysis?: Record<string, number>) {
  const fixture = aggregateFixture();
  const widgets = withServerFigures(fixture.widgets, aggregateManifest(analysis));
  const batch = await requestAnalyticsStatistics(widgets, figures, { artifactId: "kpi", acceptedAt: ACCEPTED_AT });
  return { ...fixture, batch };
}

describe("a batch over a server that lists query.aggregate", () => {
  it("sends every figure in one aggregate request and reports one request", async () => {
    const { batch, calls } = await batchOver(DASHBOARD);
    expect(batch.requests).toBe(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url.pathname).toBe("/ogc/features/collections/0/aggregate");
    expect(Object.values(calls[0]?.figures ?? {})).toEqual([
      { kind: "count" },
      { kind: "sum", field: "objectid" },
      { kind: "mean", field: "objectid" },
      { kind: "min", field: "objectid" },
      { kind: "max", field: "objectid" },
      { kind: "grouped-count", field: "category" },
      { kind: "grouped-count", field: "category", orderBy: "value-asc" },
      { kind: "histogram", field: "objectid", bins: 2 },
    ]);
    expect(batch.failures).toBeUndefined();
  });

  it("accepts each answer as the artifact the per-figure requests would give", async () => {
    const { batch } = await batchOver(DASHBOARD);
    const headline = (id: string) => batch.artifacts[id]?.marks[0]?.value;
    expect(["total", "idSum", "idMean", "idMin", "idMax"].map(headline)).toEqual([5, 15, 3, 1, 5]);
    expect(marks(batch, "byCategory")).toEqual([
      { label: "test", value: 3 },
      { label: "sample", value: 2 },
    ]);
    expect(marks(batch, "categories")?.map((mark) => mark.label)).toEqual(["sample", "test"]);
    expect(marks(batch, "ids")).toEqual([
      { label: "1 - 3", value: 2 },
      { label: "3 - 5", value: 3 },
    ]);
    expect(batch.artifacts.total?.identity.artifactId).toBe("kpi:total");
    expect(batch.artifacts.idSum?.provenance).toMatchObject({ computedBy: "server", pushdown: true });
    expect(batch.artifacts.total?.identity.cacheKey).not.toBe(batch.artifacts.idSum?.identity.cacheKey);
  });
});

describe("a figure the server could not compute", () => {
  it("fails alone", async () => {
    const { batch } = await batchOver({
      total: { kind: "count" },
      textSum: { kind: "sum", field: "name" },
      unknownField: { kind: "min", field: "no_such_field" },
    });
    expect(Object.keys(batch.artifacts)).toEqual(["total"]);
    expect(batch.failures?.textSum).toBeInstanceOf(HonuaAnalyticsError);
    expect(batch.failures?.textSum).toMatchObject({
      reason: "figure-failed",
      message: "sum needs a numeric field; name is text.",
      detail: { figureId: "textSum", code: "field-type-unsupported" },
    });
    expect(batch.failures?.unknownField?.detail).toMatchObject({ code: "field-not-found" });
  });
});

describe("a watched batch with a failed figure", () => {
  it("gives that figure its error and the others their artifacts", async () => {
    const fixture = aggregateFixture();
    const widgets = withServerFigures(fixture.widgets, aggregateManifest());
    const ctx = createExplorationContext({ datasetId: "seed", sourceIds: ["layer-0"] });
    const view = ctx.connectView({ id: "dashboard", role: "chart" });
    const figures: AnalyticsBatchFigures = { total: { kind: "count" }, textSum: { kind: "sum", field: "name" } };
    const watch = watchAnalyticsStatistics(widgets, figures, { artifactId: "kpi", view });
    await watch.refresh();
    expect(watch.status).toBe("ready");
    expect(watch.figure("total")).toMatchObject({ status: "ready", error: undefined });
    expect(watch.figure("total").artifact?.marks[0]?.value).toBe(5);
    expect(watch.figure("textSum").artifact).toBeUndefined();
    expect(watch.figure("textSum").error).toBeInstanceOf(HonuaAnalyticsError);
    expect(watch.figure("textSum").status).toBe("error");
    watch.dispose();
  });
});

describe("server limits split or cap a batch instead of failing it", () => {
  it("splits figures past the per-request limit and counts every request", async () => {
    const { batch, calls } = await batchOver(DASHBOARD, { maxAggregateFigures: 3 });
    expect(batch.requests).toBe(3);
    expect(calls.map((call) => Object.keys(call.figures).length)).toEqual([3, 3, 2]);
    expect(Object.keys(batch.artifacts).sort()).toEqual(Object.keys(DASHBOARD).sort());
    expect(new Set(calls.map((call) => call.url.search)).size).toBe(1);
  });

  it("caps groups and histogram bins at the server's bounds and says so", async () => {
    const { batch, calls } = await batchOver(
      {
        byCategory: { kind: "grouped-count", field: "category", limit: 5000 },
        ids: { kind: "histogram", field: "objectid", bins: 500 },
      },
      { maxAggregateGroups: 1000, maxAggregateHistogramBins: 200 },
    );
    expect(Object.values(calls[0]?.figures ?? {})).toEqual([
      { kind: "grouped-count", field: "category", limit: 1000 },
      { kind: "histogram", field: "objectid", bins: 200 },
    ]);
    expect(batch.artifacts.byCategory?.provenance.degraded?.map((entry) => entry.reason)).toEqual([
      "5000 groups asked for; the server lists at most 1000.",
    ]);
    expect(batch.artifacts.ids?.provenance.degraded?.map((entry) => entry.reason)).toEqual([
      "500 histogram bins asked for; the server computes at most 200.",
    ]);
  });
});

function inViewState() {
  const ctx = createExplorationContext({ datasetId: "seed", sourceIds: ["layer-0"] });
  const view = ctx.connectView({ id: "dashboard", role: "chart" });
  view.setFilter("category", { field: "category", operator: "=", value: "test" });
  view.setFilter("window", {
    expression: queryFilter.during("timestamp", "2023-01-01T00:00:00Z", "2023-03-01T00:00:00Z"),
  });
  view.setExtent({ xmin: -122.6, ymin: 37.4, xmax: -122.2, ymax: 37.9, spatialReference: { wkid: 4326 } });
  return view;
}
describe("the shared state travels on the aggregate query string", () => {
  it("carries field and expression filters, the time window and the in-view extent", async () => {
    const fixture = aggregateFixture();
    const widgets = withServerFigures(fixture.widgets, aggregateManifest());
    const view = inViewState();
    await requestAnalyticsStatistics(
      widgets,
      { total: { kind: "count" } },
      { artifactId: "kpi", mode: "in-view", state: view.state },
    );
    const params = fixture.calls[0]?.url.searchParams;
    expect(params?.get("filter")).toContain("category = 'test'");
    expect(params?.get("filter-lang")).toBe("cql2-text");
    expect(`${params?.get("filter")} ${params?.get("datetime") ?? ""}`).toContain("2023-01-01T00:00:00Z");
    expect(params?.get("bbox")).toBe("-122.6,37.4,-122.2,37.9");
    expect(
      [...(params?.keys() ?? [])].every((key) => ["filter", "filter-lang", "bbox", "datetime"].includes(key)),
    ).toBe(true);
  });
});

describe("a figure's own selection", () => {
  it("stays out of its own request, so projections split the batch", async () => {
    const fixture = aggregateFixture();
    const widgets = withServerFigures(fixture.widgets, aggregateManifest());
    const view = inViewState();
    view.setFilter("analytics:kpi:byCategory:marks", { field: "category", operator: "=", value: "sample" });
    const batch = await requestAnalyticsStatistics(
      widgets,
      { total: { kind: "count" }, byCategory: { kind: "grouped-count", field: "category" } },
      { artifactId: "kpi", state: view.state },
    );
    expect(batch.requests).toBe(2);
    const [shared, own] = fixture.calls.map((call) => call.url.searchParams.get("filter"));
    expect(shared).toContain("'sample'");
    expect(own).not.toContain("'sample'");
  });
});

describe("a server without query.aggregate", () => {
  it("leaves the widget source as it was, so each figure keeps its own request", async () => {
    const fixture = aggregateFixture();
    expect(withServerFigures(fixture.widgets, manifestWithoutAggregate())).toBe(fixture.widgets);
  });
});

describe("figures the aggregate route cannot take as given", () => {
  it("keeps a one-sided histogram on its own request and normalizes zero bins and limits", async () => {
    const { batch, calls } = await batchOver({
      total: { kind: "count" },
      fromOne: { kind: "histogram", field: "objectid", bins: 2, min: 1 },
      noBins: { kind: "histogram", field: "objectid", bins: 0 },
      noGroups: { kind: "grouped-count", field: "category", limit: 0 },
    });
    expect(Object.values(calls[0]?.figures ?? {})).toEqual([
      { kind: "count" },
      { kind: "histogram", field: "objectid", bins: 1 },
      { kind: "grouped-count", field: "category", limit: 1 },
    ]);
    expect(Object.keys(batch.artifacts).sort()).toEqual(["fromOne", "noBins", "noGroups", "total"]);
    expect(batch.artifacts.fromOne?.provenance.computedBy).toBe("client");
  });

  it("keeps the widget source's realtime and cache options on each figure", async () => {
    const fixture = aggregateFixture();
    const widgets = withServerFigures(fixture.widgets, aggregateManifest(), { realtime: true, ttlMs: 5000 });
    const batch = await requestAnalyticsStatistics(widgets, { total: { kind: "count" } }, { artifactId: "kpi" });
    expect(batch.artifacts.total?.identity.freshness.authority).toBe("live");
    expect(batch.artifacts.total?.identity.freshness.staleAfter).toBeDefined();
  });
});

describe("a grouped count the server truncated", () => {
  it("shares each group of every matching row and reports the figure degraded", async () => {
    const fixture = aggregateFixture({
      "grouped-count:category:count-desc": {
        kind: "grouped-count",
        status: "ok",
        groups: [{ value: "test", count: 3 }],
        truncated: true,
        otherCount: 2,
      },
    });
    const widgets = withServerFigures(fixture.widgets, aggregateManifest());
    const outcome = (await widgets.figures?.({ figures: { byCategory: { kind: "grouped-count", field: "category" } } }))
      ?.figures.byCategory;
    if (outcome?.status !== "ok" || outcome.result.kind !== "categories") throw new Error("expected categories");
    expect(outcome.result.buckets.map((bucket) => bucket.percent)).toEqual([0.6]);
    expect(outcome.result.degraded?.[0]?.reason).toContain("first 1 groups");
  });
});
