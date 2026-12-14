import { filter } from "@honua/sdk";
import type { Feature } from "geojson";
import { describe, expect, it, vi } from "vitest";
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

describe("ExplorationContext WidgetAggregationProvider & rasterStats", () => {
  it("consumes synchronous pushed-down stats from WidgetAggregationProvider and falls back when removed", () => {
    const calls: WidgetAggregationRequest[] = [];
    const provider: WidgetAggregationProvider = {
      aggregate(req) {
        calls.push(req);
        if (req.kind === "sum") {
          return { value: 9_500_000, baseline: 10_000_000, count: 450_000, totalCount: 500_000 };
        }
        if (req.kind === "groupBy") {
          return {
            groups: [
              { category: "Residential", value: 300_000, count: 300_000 },
              { category: "Agriculture", value: 150_000, count: 150_000 },
            ],
          };
        }
        return null;
      },
    };

    const ctx = createExplorationContext({
      sourceId: "big-parcels",
      features: FEATURES,
      aggregationProvider: provider,
    });

    ctx.setFilter("zone", filter.eq("zone", "R-1"));
    ctx.setExtent([-157, 20, -156, 21]);
    ctx.setViewportFilter(true);

    const metric = ctx.computeMetric("sum", "value");
    expect(metric.value).toBe(9_500_000);
    expect(metric.baseline).toBe(10_000_000);
    expect(metric.delta).toBe(-500_000);
    expect(metric.deltaPct).toBeCloseTo(-5);
    expect(metric.count).toBe(450_000);
    expect(metric.totalCount).toBe(500_000);

    // Passes active filter and extent to the provider
    expect(calls[0].filter).toEqual(filter.eq("zone", "R-1"));
    expect(calls[0].extent).toEqual([-157, 20, -156, 21]);

    // Caches per context version (no duplicate provider call for identical request)
    ctx.computeMetric("sum", "value");
    expect(calls).toHaveLength(1);

    const groups = ctx.computeGroups("zone", "count", undefined, "chart:zone");
    expect(groups.map((g) => g.category)).toEqual(["Residential", "Agriculture"]);
    expect(groups[0].value).toBe(300_000);
    expect(groups[0].share).toBeCloseTo(2 / 3);

    // Clearing provider seamlessly falls back to in-memory filteredFeatures
    ctx.setAggregationProvider(null);
    const fallback = ctx.computeMetric("sum", "value");
    expect(fallback.value).toBe(100);
    expect(fallback.count).toBe(1);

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

    const ctx = createExplorationContext({ sourceId: "duckdb-source" });
    ctx.setAggregationProvider({ aggregate });
    const listener = vi.fn();
    ctx.subscribe(listener);
    await Promise.resolve();
    listener.mockClear();

    // First call triggers async provider and returns fallback (0) while pending
    expect(ctx.computeMetric("sum", "amount").value).toBe(0);
    expect(aggregate).toHaveBeenCalledTimes(1);

    // Mutate filter before first promise resolves — invalidates version
    ctx.setFilter("status", filter.eq("status", "open"));
    await Promise.resolve();
    listener.mockClear();

    // Resolve stale promise from previous version — must NOT poison cache
    resolveFirst({ value: 999, count: 1, totalCount: 1 });
    await Promise.resolve();

    // Second call triggers fresh query for new version
    expect(ctx.computeMetric("sum", "amount").value).toBe(0);
    expect(aggregate).toHaveBeenCalledTimes(2);

    // Flush promise + microtask notification
    await new Promise((r) => setTimeout(r, 10));
    expect(listener).toHaveBeenCalled();

    // Now cached synchronously for current version
    const resolved = ctx.computeMetric("sum", "amount");
    expect(resolved.value).toBe(2_500_000);
    expect(resolved.count).toBe(50_000);
    expect(aggregate).toHaveBeenCalledTimes(2);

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

  it("passes active spatialFilters, holds last resolved result while async query is in flight, and warns on provider errors without retry loops", async () => {
    const poly = {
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
      })
      .mockRejectedValueOnce(new Error("DuckDB query timed out"))
      .mockImplementationOnce(() => {
        throw new Error("Sync provider failure");
      });

    const ctx = createExplorationContext({ sourceId: "spatial-agg", aggregationProvider: { aggregate } });
    ctx.setSpatialFilter("draw", poly);

    // First query resolves with 500 and receives the active spatial filter polygon
    expect(ctx.computeMetric("sum", "value").value).toBe(0);
    await new Promise((r) => setTimeout(r, 10));
    expect(seen[0].spatialFilters).toEqual([poly]);
    expect(ctx.computeMetric("sum", "value").value).toBe(500);

    // Mutate filter -> second query is in flight; must keep last resolved 500 instead of flashing 0
    ctx.setFilter("zone", filter.eq("zone", "R-1"));
    expect(ctx.computeMetric("sum", "value").value).toBe(500);
    expect(aggregate).toHaveBeenCalledTimes(2);
    expect(seen[1].spatialFilters).toEqual([poly]);

    // Resolve second query -> updates to 320
    resolveSecond({ value: 320, count: 6, totalCount: 20 });
    await new Promise((r) => setTimeout(r, 10));
    expect(ctx.computeMetric("sum", "value").value).toBe(320);

    // Async rejection surfaces warning alert and does NOT trigger infinite retries when subscribers re-read
    const onSnap = vi.fn(() => {
      ctx.computeMetric("sum", "value");
    });
    ctx.subscribe(onSnap);
    ctx.setFilter("zone", filter.eq("zone", "AG"));
    ctx.computeMetric("sum", "value");
    await new Promise((r) => setTimeout(r, 20));
    expect(aggregate).toHaveBeenCalledTimes(3);
    expect(ctx.getSnapshot().alerts[0]).toMatchObject({
      severity: "warning",
      title: "Aggregation provider error",
      detail: "DuckDB query timed out",
    });

    // Synchronous throw also surfaces warning alert cleanly without throwing
    ctx.setFilter("zone", filter.eq("zone", "C-1"));
    expect(ctx.computeMetric("sum", "value").value).toBe(320);
    expect(ctx.getSnapshot().alerts[0]).toMatchObject({
      severity: "warning",
      title: "Aggregation provider error",
      detail: "Sync provider failure",
    });

    ctx.dispose();
  });
});
