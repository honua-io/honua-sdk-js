import { expect, it, vi } from "vitest";

import {
  analyticsClauseIds,
  analyticsStatisticProjection,
  requestAnalyticsStatistic,
  watchAnalyticsStatistic,
} from "../src/analytics/index.js";
import type { AnalyticsStatisticSnapshot } from "../src/analytics/index.js";
import type { Query, Result, Source } from "../src/contract/types.js";
import { createWidgetSource } from "../src/contract/widget-source.js";
import { createExplorationContext } from "../src/exploration/context.js";
import { EMPTY_STATE } from "../src/exploration/types.js";

const ACCEPTED_AT = "2026-11-28T12:00:00.000Z";
const EXTENT = { xmin: -158, ymin: 21, xmax: -157, ymax: 22, spatialReference: { wkid: 4326 } };

interface RecordedQuery {
  readonly query: Query;
  readonly settle: (rows: ReadonlyArray<Record<string, unknown>>) => void;
  readonly fail: (error: Error) => void;
}

/** A pushdown source whose aggregate answers are released by the test, so request ordering is observable. */
function deferredAggregateSource(): { source: Source; queries: RecordedQuery[] } {
  const queries: RecordedQuery[] = [];
  const capabilities = new Set<string>(["query", "queryAggregate"]);
  const source = {
    descriptor: {
      id: "parcels",
      protocol: "geoservices" as const,
      locator: { url: "https://example.test/FeatureServer/0" },
      capabilities,
    },
    capabilities,
    async query(): Promise<Result> {
      return { features: [], exceededTransferLimit: false };
    },
    async queryAll(): Promise<Result> {
      return {
        features: [
          { attributes: { area: 10, inspected_at: "2026-01-05T00:00:00Z" } },
          { attributes: { area: 60, inspected_at: "2026-02-05T00:00:00Z" } },
        ],
        exceededTransferLimit: false,
      };
    },
    queryAggregate(query: Query): Promise<Result> {
      return new Promise((resolve, reject) => {
        queries.push({
          query,
          settle: (rows) => resolve({ features: [], exceededTransferLimit: false, aggregateRows: rows }),
          fail: reject,
        });
      });
    },
    supports: (capability: string) => capabilities.has(capability),
    protocol: () => undefined,
  };
  return { source: source as unknown as Source, queries };
}

function immediateSource(rows: ReadonlyArray<Record<string, unknown>>): { source: Source; queries: Query[] } {
  const deferred = deferredAggregateSource();
  const queries: Query[] = [];
  const source = {
    ...deferred.source,
    async queryAggregate(query: Query): Promise<Result> {
      queries.push(query);
      return { features: [], exceededTransferLimit: false, aggregateRows: rows };
    },
  };
  return { source: source as unknown as Source, queries };
}

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

const state = {
  ...EMPTY_STATE,
  extent: EXTENT,
  filters: {
    status: { field: "status", operator: "=" as const, value: "OPEN" },
    other: { field: "zone", operator: "=" as const, value: "A", appliesTo: ["roads"] },
    "analytics:by-zone:marks": { field: "zone", operator: "=" as const, value: "B" },
    "analytics:by-zone:range:x": { field: "area", operator: "between" as const, value: [0, 1] },
  },
};

it("analyticsStatisticProjection: ignores the viewport in whole-layer mode", () => {
  const projection = analyticsStatisticProjection(state, "parcels", { artifactId: "by-zone" });
  expect(projection.spatialFilter).toBeUndefined();
  expect(Object.keys(projection.filters ?? {})).toEqual(["status"]);
});

it("analyticsStatisticProjection: restricts to the viewport extent in in-view mode", () => {
  const projection = analyticsStatisticProjection(state, "parcels", { artifactId: "by-zone", mode: "in-view" });
  expect(projection.spatialFilter?.geometryType).toBe("esriGeometryEnvelope");
  expect(projection.spatialFilter?.geometry).toMatchObject({ xmin: -158, ymax: 22 });
});

it("analyticsStatisticProjection: never filters a statistic by the clauses its own binding wrote", () => {
  const clauseIds = analyticsClauseIds("custom");
  const projection = analyticsStatisticProjection(
    { ...state, filters: { ...state.filters, [clauseIds.marks]: { field: "zone", operator: "=", value: "C" } } },
    "parcels",
    { artifactId: "by-zone", clauseIds },
  );
  expect(Object.keys(projection.filters ?? {}).sort()).toEqual([
    "analytics:by-zone:marks",
    "analytics:by-zone:range:x",
    "status",
  ]);
});

it("requestAnalyticsStatistic: accepts a count as an aggregate artifact with pushdown provenance", async () => {
  const { source } = immediateSource([{ widget_count: 12 }]);
  const artifact = await requestAnalyticsStatistic(
    createWidgetSource(source),
    { kind: "aggregate" },
    { artifactId: "parcel-count", acceptedAt: ACCEPTED_AT },
  );
  expect(artifact.kind).toBe("aggregate");
  expect(artifact.marks[0]?.value).toBe(12);
  expect(artifact.provenance.computedBy).toBe("server");
});

it("requestAnalyticsStatistic: runs a metric through the formula call", async () => {
  const { source, queries } = immediateSource([{ sum_assessed: 900 }]);
  const artifact = await requestAnalyticsStatistic(
    createWidgetSource(source),
    { kind: "aggregate", metric: { fn: "sum", field: "assessed", alias: "sum_assessed" } },
    { artifactId: "assessed-total", acceptedAt: ACCEPTED_AT },
  );
  expect(queries[0]?.aggregation?.metrics[0]).toMatchObject({ fn: "sum", field: "assessed" });
  expect(artifact.marks[0]?.value).toBe(900);
});

it("requestAnalyticsStatistic: produces category, histogram and time-series artifacts from the same call", async () => {
  const categories = immediateSource([
    { zone: "A", count: 3 },
    { zone: "B", count: 1 },
  ]);
  const category = await requestAnalyticsStatistic(
    createWidgetSource(categories.source),
    { kind: "category", field: "zone" },
    { artifactId: "by-zone", acceptedAt: ACCEPTED_AT },
  );
  expect(category.kind).toBe("category");
  expect(category.marks.map((mark) => mark.label)).toEqual(["A", "B"]);

  const histogram = await requestAnalyticsStatistic(
    createWidgetSource(immediateSource([]).source),
    { kind: "histogram", field: "area", bins: 4, min: 0, max: 100 },
    { artifactId: "area-bins", acceptedAt: ACCEPTED_AT },
  );
  expect(histogram.kind).toBe("histogram");
  expect(histogram.marks.reduce((total, mark) => total + (mark.count ?? 0), 0)).toBe(2);

  const series = await requestAnalyticsStatistic(
    createWidgetSource(immediateSource([]).source),
    { kind: "time-series", field: "inspected_at", interval: "month" },
    { artifactId: "inspections", acceptedAt: ACCEPTED_AT },
  );
  expect(series.kind).toBe("time-series");
});

it("requestAnalyticsStatistic: sends the viewport only in in-view mode", async () => {
  const { source, queries } = immediateSource([{ widget_count: 1 }]);
  const widgets = createWidgetSource(source);
  const state = { ...EMPTY_STATE, extent: EXTENT };
  await requestAnalyticsStatistic(widgets, { kind: "aggregate" }, { artifactId: "a", state });
  await requestAnalyticsStatistic(widgets, { kind: "aggregate" }, { artifactId: "a", state, mode: "in-view" });
  expect(queries[0]?.spatialFilter).toBeUndefined();
  expect(queries[1]?.spatialFilter).toBeDefined();
});

it("requestAnalyticsStatistic: rejects an unknown statistic kind", async () => {
  const { source } = immediateSource([]);
  await expect(
    requestAnalyticsStatistic(createWidgetSource(source), { kind: "pie" } as never, { artifactId: "x" }),
  ).rejects.toThrow("Unknown statistic kind.");
});

async function setup(mode: "whole-layer" | "in-view") {
  const { source, queries } = deferredAggregateSource();
  const ctx = createExplorationContext({ datasetId: "parcels", sourceIds: ["parcels"] });
  const view = ctx.connectView({ id: "kpi", role: "chart" });
  const watch = watchAnalyticsStatistic(
    createWidgetSource(source),
    { kind: "aggregate" },
    {
      view,
      mode,
      artifactId: "parcel-count",
      acceptedAt: ACCEPTED_AT,
    },
  );
  const snapshots: AnalyticsStatisticSnapshot[] = [];
  watch.subscribe((snapshot) => snapshots.push(snapshot));
  await flush();
  return { ctx, view, watch, queries, snapshots };
}

it("watchAnalyticsStatistic: loads, then publishes the accepted artifact", async () => {
  const { watch, queries, snapshots } = await setup("whole-layer");
  expect(watch.status).toBe("loading");
  queries[0]?.settle([{ widget_count: 7 }]);
  await flush();
  expect(watch.status).toBe("ready");
  expect(watch.artifact?.marks[0]?.value).toBe(7);
  expect(snapshots.map((snapshot) => snapshot.status)).toEqual(["loading", "ready"]);
});

it("watchAnalyticsStatistic: issues one request per viewport change in in-view mode and drops the superseded answer", async () => {
  const { view, watch, queries } = await setup("in-view");
  queries[0]?.settle([{ widget_count: 100 }]);
  await flush();

  view.setExtent(EXTENT);
  await flush();
  view.setExtent({ ...EXTENT, xmin: -157.9 });
  await flush();
  expect(queries).toHaveLength(3);
  expect(queries[1]?.query.signal?.aborted).toBe(true);

  queries[2]?.settle([{ widget_count: 4 }]);
  queries[1]?.settle([{ widget_count: 50 }]);
  await flush();
  expect(watch.artifact?.marks[0]?.value).toBe(4);
  expect(watch.artifact?.identity.sequence).toBe(2);
});

it("watchAnalyticsStatistic: does not recalculate a whole-layer statistic when only the viewport moves", async () => {
  const { view, queries } = await setup("whole-layer");
  view.setExtent(EXTENT);
  await flush();
  expect(queries).toHaveLength(1);
  view.setFilter("status", { field: "status", operator: "=", value: "OPEN" });
  await flush();
  expect(queries).toHaveLength(2);
});

it("watchAnalyticsStatistic: does not recalculate for its own selection clause", async () => {
  const { view, queries } = await setup("whole-layer");
  view.setFilter(analyticsClauseIds("parcel-count").marks, { field: "zone", operator: "=", value: "A" });
  await flush();
  expect(queries).toHaveLength(1);
});

it("watchAnalyticsStatistic: keeps the last artifact and reports the error when a refresh fails", async () => {
  const { watch, queries } = await setup("whole-layer");
  queries[0]?.settle([{ widget_count: 3 }]);
  await flush();
  const refresh = watch.refresh();
  await flush();
  const failing = queries[1];
  expect(failing).toBeDefined();
  failing?.fail(new Error("service unavailable"));
  await refresh;
  expect(watch.status).toBe("error");
  expect(watch.error).toBeInstanceOf(Error);
  expect(watch.artifact?.marks[0]?.value).toBe(3);
});

it("watchAnalyticsStatistic: keeps refreshing and notifying when a listener throws", async () => {
  const reportError = vi.fn();
  vi.stubGlobal("reportError", reportError);
  const { watch, queries } = await setup("whole-layer");
  const seen: string[] = [];
  let initial = true;
  watch.subscribe((snapshot) => {
    if (!initial && snapshot.status === "loading") throw new Error("listener failed");
    initial = false;
  });
  watch.subscribe((snapshot) => seen.push(snapshot.status));
  const refresh = watch.refresh();
  await flush();
  queries.at(-1)?.settle([{ widget_count: 2 }]);
  await refresh;
  expect(watch.status).toBe("ready");
  expect(seen).toContain("ready");
  expect(reportError).toHaveBeenCalled();
  vi.unstubAllGlobals();
});

it("watchAnalyticsStatistic: aborts the in-flight request and stops listening on dispose", async () => {
  const { view, watch, queries, snapshots } = await setup("in-view");
  watch.dispose();
  watch.dispose();
  expect(queries[0]?.query.signal?.aborted).toBe(true);
  view.setExtent(EXTENT);
  await flush();
  expect(queries).toHaveLength(1);
  expect(snapshots.at(-1)?.status).toBe("disposed");
  await watch.refresh();
  expect(queries).toHaveLength(1);
});

it("watchAnalyticsStatistic: never delivers ready after a listener disposed the watch", async () => {
  const { watch, queries } = await setup("whole-layer");
  const seen: string[] = [];
  watch.subscribe((snapshot) => {
    if (snapshot.status === "ready") watch.dispose();
  });
  watch.subscribe((snapshot) => seen.push(snapshot.status));
  queries[0]?.settle([{ widget_count: 1 }]);
  await flush();
  expect(seen.at(-1)).toBe("disposed");
  expect(seen).not.toContain("ready");
});
