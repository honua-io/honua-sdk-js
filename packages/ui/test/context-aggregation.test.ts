import { filter } from "@honua/sdk";
import type { Feature } from "geojson";
import { expect, it, vi } from "vitest";
import {
  type RasterBandStats,
  type WidgetAggregationProvider,
  type WidgetAggregationRequest,
  createExplorationContext,
} from "../src/context.js";

const FEATURES: Feature[] = [
  {
    type: "Feature",
    id: "f-1",
    geometry: { type: "Point", coordinates: [-156.5, 20.8] },
    properties: { zone: "R-1", value: 100 },
  },
  {
    type: "Feature",
    id: "f-2",
    geometry: { type: "Point", coordinates: [-156.4, 20.85] },
    properties: { zone: "AG", value: 300 },
  },
];

const SAMPLE_POLY = {
  type: "Polygon" as const,
  coordinates: [
    [
      [-156.6, 20.7],
      [-156.3, 20.7],
      [-156.3, 20.9],
      [-156.6, 20.9],
      [-156.6, 20.7],
    ],
  ],
};

function createSyncProvider(calls: WidgetAggregationRequest[]): WidgetAggregationProvider {
  return {
    aggregate(req) {
      calls.push(req);
      if (req.kind === "sum") {
        return { value: 9_500_000, baseline: 10_000_000, count: 450_000, totalCount: 500_000 };
      }
      if (req.kind === "groupBy") {
        return {
          groups: [
            { category: "Residential", storedValues: ["R"], value: 300_000, count: 300_000 },
            { category: "Agriculture", storedValues: ["A"], value: 150_000, count: 150_000 },
          ],
        };
      }
      return null;
    },
  };
}

it("consumes synchronous pushed-down stats from WidgetAggregationProvider and falls back when removed", () => {
  const calls: WidgetAggregationRequest[] = [];
  const ctx = createExplorationContext({
    sourceId: "big-parcels",
    features: FEATURES,
    aggregationProvider: createSyncProvider(calls),
  });
  ctx.setFilter("zone", filter.eq("zone", "R-1"));
  ctx.setExtent([-157, 20, -156, 21]);
  ctx.setViewportFilter(true);

  const metric = ctx.computeMetric("sum", "value");
  expect(metric).toMatchObject({ value: 9_500_000, baseline: 10_000_000, delta: -500_000, count: 450_000 });
  expect(metric.deltaPct).toBeCloseTo(-5);
  expect(calls[0].filter).toEqual(filter.eq("zone", "R-1"));
  expect(calls[0].extent).toEqual([-157, 20, -156, 21]);

  ctx.computeMetric("sum", "value");
  expect(calls).toHaveLength(1);

  const groups = ctx.computeGroups("zone", "count", undefined, "chart:zone");
  expect(groups.map((g) => g.category)).toEqual(["Residential", "Agriculture"]);
  expect(groups[0].share).toBeCloseTo(2 / 3);

  ctx.setAggregationProvider(null);
  expect(ctx.computeMetric("sum", "value")).toMatchObject({ value: 100, count: 1 });
  ctx.dispose();
});

it("resolves async WidgetAggregationProvider, caches per version, and discards stale responses", async () => {
  let resolveFirst!: (val: { value: number; count: number; totalCount: number }) => void;
  const aggregate = vi
    .fn<NonNullable<WidgetAggregationProvider["aggregate"]>>()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve;
        }),
    )
    .mockResolvedValueOnce({ value: 2_500_000, baseline: 5_000_000, count: 50_000, totalCount: 100_000 });

  const ctx = createExplorationContext({ sourceId: "duckdb-source", aggregationProvider: { aggregate } });
  const listener = vi.fn();
  ctx.subscribe(listener);

  expect(ctx.computeMetric("sum", "amount")).toMatchObject({ value: Number.NaN, status: "loading" });
  ctx.setFilter("status", filter.eq("status", "open"));
  await Promise.resolve();
  listener.mockClear();

  resolveFirst({ value: 999, count: 1, totalCount: 1 });
  await Promise.resolve();

  expect(ctx.computeMetric("sum", "amount")).toMatchObject({ value: Number.NaN, status: "loading" });
  await new Promise((r) => setTimeout(r, 10));
  expect(listener).toHaveBeenCalled();

  const resolved = ctx.computeMetric("sum", "amount");
  expect(resolved).toMatchObject({ value: 2_500_000, count: 50_000 });
  expect(aggregate).toHaveBeenCalledTimes(2);
  ctx.dispose();
});

it("publishes a new snapshot with incremented version when an async provider resolves without invalidating cache", async () => {
  let resolveAgg!: (val: { value: number; baseline: number; count: number; totalCount: number }) => void;
  const aggregate = vi.fn<NonNullable<WidgetAggregationProvider["aggregate"]>>().mockImplementation(
    () =>
      new Promise((resolve) => {
        resolveAgg = resolve;
      }),
  );
  const ctx = createExplorationContext({ sourceId: "async-snap", aggregationProvider: { aggregate } });
  const seenSnaps: ReturnType<typeof ctx.getSnapshot>[] = [];
  ctx.subscribe((snap) => seenSnaps.push(snap));

  const prevSnap = ctx.getSnapshot();
  expect(ctx.computeMetric("sum", "revenue")).toMatchObject({ value: Number.NaN, status: "loading" });
  expect(aggregate).toHaveBeenCalledTimes(1);

  resolveAgg({ value: 42_000, baseline: 50_000, count: 120, totalCount: 200 });
  await new Promise((r) => setTimeout(r, 10));

  const nextSnap = ctx.getSnapshot();
  expect(nextSnap).not.toBe(prevSnap);
  expect(nextSnap.version).toBe(prevSnap.version + 1);
  expect(seenSnaps.at(-1)).toBe(nextSnap);
  expect(ctx.computeMetric("sum", "revenue").value).toBe(42_000);
  expect(aggregate).toHaveBeenCalledTimes(1);
  ctx.dispose();
});

it("stores and notifies rasterStats updates", async () => {
  const ctx = createExplorationContext({ sourceId: "dem-cog" });
  expect(ctx.rasterStats).toBeNull();
  expect(ctx.getSnapshot().rasterStats).toBeNull();

  const listener = vi.fn();
  ctx.subscribe(listener);
  const stats: RasterBandStats = {
    min: 0,
    max: 3055,
    mean: 642.5,
    stdDev: 412.1,
    count: 1_048_576,
    histogram: [
      { min: 0, max: 1000, count: 700_000 },
      { min: 1000, max: 2000, count: 250_000 },
      { min: 2000, max: 3055, count: 98_576 },
    ],
  };

  ctx.setRasterStats(stats);
  expect(ctx.rasterStats).toEqual(stats);
  expect(ctx.getSnapshot().rasterStats).toEqual(stats);
  await Promise.resolve();
  expect(listener).toHaveBeenCalledTimes(1);

  ctx.setRasterStats(null);
  expect(ctx.rasterStats).toBeNull();
  ctx.dispose();
});

it("passes active spatialFilters and holds last resolved result while async query is in flight", async () => {
  const seen: WidgetAggregationRequest[] = [];
  let resolveSecond!: (val: { value: number; count: number; totalCount: number }) => void;
  const aggregate = vi
    .fn<NonNullable<WidgetAggregationProvider["aggregate"]>>()
    .mockImplementationOnce((req) => {
      seen.push(req);
      return Promise.resolve({ value: 500, baseline: 1000, count: 10, totalCount: 20 });
    })
    .mockImplementationOnce((req) => {
      seen.push(req);
      return new Promise((resolve) => {
        resolveSecond = resolve;
      });
    });

  const ctx = createExplorationContext({ sourceId: "spatial-agg", aggregationProvider: { aggregate } });
  ctx.setSpatialFilter("draw", SAMPLE_POLY);

  expect(ctx.computeMetric("sum", "value")).toMatchObject({ value: Number.NaN, status: "loading" });
  await new Promise((r) => setTimeout(r, 10));
  expect(seen[0].spatialFilters).toEqual([SAMPLE_POLY]);
  expect(ctx.computeMetric("sum", "value").value).toBe(500);

  ctx.setFilter("zone", filter.eq("zone", "R-1"));
  expect(ctx.computeMetric("sum", "value").value).toBe(500);
  expect(seen[1].spatialFilters).toEqual([SAMPLE_POLY]);

  resolveSecond({ value: 320, count: 6, totalCount: 20 });
  await new Promise((r) => setTimeout(r, 10));
  expect(ctx.computeMetric("sum", "value").value).toBe(320);
  ctx.dispose();
});

it("warns on async rejection and sync throw without retry loops", async () => {
  const aggregate = vi
    .fn<NonNullable<WidgetAggregationProvider["aggregate"]>>()
    .mockResolvedValueOnce({ value: 320, count: 6, totalCount: 20 })
    .mockRejectedValueOnce(new Error("DuckDB query timed out"))
    .mockImplementationOnce(() => {
      throw new Error("Sync provider failure");
    });

  const ctx = createExplorationContext({ sourceId: "err-agg", aggregationProvider: { aggregate } });
  ctx.computeMetric("sum", "value");
  await new Promise((r) => setTimeout(r, 10));
  expect(ctx.computeMetric("sum", "value").value).toBe(320);

  ctx.subscribe(() => {
    ctx.computeMetric("sum", "value");
  });
  ctx.setFilter("zone", filter.eq("zone", "AG"));
  ctx.computeMetric("sum", "value");
  await new Promise((r) => setTimeout(r, 20));
  expect(aggregate).toHaveBeenCalledTimes(2);
  expect(ctx.getSnapshot().alerts[0]).toMatchObject({
    severity: "warning",
    title: "Aggregation provider error",
    detail: "DuckDB query timed out",
  });

  ctx.setFilter("zone", filter.eq("zone", "C-1"));
  expect(ctx.computeMetric("sum", "value").value).toBe(320);
  expect(ctx.getSnapshot().alerts[0]).toMatchObject({
    severity: "warning",
    title: "Aggregation provider error",
    detail: "Sync provider failure",
  });
  ctx.dispose();
});

it("keeps aggregation cache valid across presentation mutations like hoverFeature and selectFeature", () => {
  const aggregate = vi
    .fn<NonNullable<WidgetAggregationProvider["aggregate"]>>()
    .mockReturnValue({ value: 400, baseline: 400, count: 2, totalCount: 2 });
  const ctx = createExplorationContext({
    sourceId: "ui-cache",
    features: FEATURES,
    layers: [{ id: "parcels", label: "Parcels", visible: true }],
    aggregationProvider: { aggregate },
  });

  expect(ctx.computeMetric("sum", "value").value).toBe(400);
  expect(aggregate).toHaveBeenCalledTimes(1);

  ctx.hoverFeature(FEATURES[0]);
  ctx.selectFeature(FEATURES[1], { openDrawer: true });
  ctx.closeDrawer();
  ctx.setBasemap("night");
  ctx.toggleLayer("parcels", false);
  ctx.setSwipe({ active: true, beforeLayerId: "a", afterLayerId: "b", position: 40 });
  ctx.setCamera({ center: [-156.5, 20.8], zoom: 12 });

  expect(ctx.computeMetric("sum", "value").value).toBe(400);
  expect(aggregate).toHaveBeenCalledTimes(1);

  ctx.setFilter("zone", filter.eq("zone", "R-1"));
  ctx.computeMetric("sum", "value");
  expect(aggregate).toHaveBeenCalledTimes(2);
  ctx.dispose();
});

it("cancels a statistics request that a newer question, a new provider or disposal replaces", () => {
  const signals: (AbortSignal | undefined)[] = [];
  const provider: WidgetAggregationProvider = {
    aggregate({ signal }) {
      signals.push(signal);
      return new Promise(() => {});
    },
  };
  const ctx = createExplorationContext({ sourceId: "parcels", features: FEATURES, aggregationProvider: provider });
  const cancelled = () => signals.map((signal) => signal?.aborted);

  ctx.computeMetric("sum", "value");
  expect(cancelled()).toEqual([false]);
  ctx.setFilter("zone", filter.eq("zone", "R-1"));
  ctx.computeMetric("sum", "value");
  expect(cancelled()).toEqual([true, false]);
  ctx.setAggregationProvider({ ...provider });
  ctx.computeMetric("sum", "value");
  expect(cancelled()).toEqual([true, true, false]);
  ctx.dispose();
  expect(cancelled()).toEqual([true, true, true]);
});

it("cancels a statistics request with the caller's own signal", () => {
  const aggregate = vi.fn((_request: WidgetAggregationRequest) => new Promise<null>(() => {}));
  const ctx = createExplorationContext({ sourceId: "parcels", aggregationProvider: { aggregate } });
  const controller = new AbortController();
  ctx.aggregateWidget({ kind: "count", signal: controller.signal });
  controller.abort();
  expect(aggregate.mock.calls[0][0].signal?.aborted).toBe(true);
  ctx.dispose();
});
