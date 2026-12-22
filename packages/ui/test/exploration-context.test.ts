import { createHonua, filter } from "@honua/sdk";
import { DEFAULT_CAPTURE_CACHE_CAPACITY, createExplorationContext, parseDeclarativeActionString } from "@honua/ui";
import type { Feature } from "geojson";
import { describe, expect, it, vi } from "vitest";

const PARCELS: Feature[] = [
  {
    type: "Feature",
    id: "p-1",
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [-156.5, 20.8],
          [-156.45, 20.8],
          [-156.45, 20.85],
          [-156.5, 20.85],
          [-156.5, 20.8],
        ],
      ],
    },
    properties: { tmk: "2-1-001", zone: "R-1", assessed_value: 720_000, acres: 0.42 },
  },
  {
    type: "Feature",
    id: "p-2",
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [-156.44, 20.8],
          [-156.39, 20.8],
          [-156.39, 20.85],
          [-156.44, 20.85],
          [-156.44, 20.8],
        ],
      ],
    },
    properties: { tmk: "2-1-002", zone: "AG", assessed_value: 1_450_000, acres: 4.8 },
  },
  {
    type: "Feature",
    id: "p-3",
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [-156.38, 20.8],
          [-156.33, 20.8],
          [-156.33, 20.85],
          [-156.38, 20.85],
          [-156.38, 20.8],
        ],
      ],
    },
    properties: { tmk: "2-1-003", zone: "R-1", assessed_value: 980_000, acres: 0.65 },
  },
  {
    type: "Feature",
    id: "p-4",
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [-156.32, 20.8],
          [-156.27, 20.8],
          [-156.27, 20.85],
          [-156.32, 20.85],
          [-156.32, 20.8],
        ],
      ],
    },
    properties: { tmk: "2-1-004", zone: "B-2", assessed_value: 2_100_000, acres: 1.2 },
  },
];

describe("@honua/ui ExplorationContext", () => {
  it("retains rows without geometry for selection, filtering and metrics until a spatial constraint is applied", async () => {
    await using honua = createHonua();
    const source = await honua.open({
      id: "parcels",
      features: [{ type: "Feature", id: "pending", geometry: null, properties: { zone: "R-1" } }, PARCELS[0]],
    });
    const ctx = createExplorationContext();
    await ctx.attachSource(source);
    ctx.setFilter("zoning", filter.eq("zone", "R-1"));
    expect(ctx.computeMetric("count").value).toBe(2);
    const [row] = ctx.getVisibleFeatures();
    ctx.selectFeature(row);
    ctx.flyToFeature(row);
    expect(ctx.getSnapshot()).toMatchObject({ selectedFeature: { id: "pending", geometry: null }, camera: null });
    ctx.setExtent([-157, 20, -155, 22]);
    expect(ctx.getVisibleFeatures({ followExtent: true }).map((f) => f.id)).toEqual(["p-1"]);
    expect(ctx.getSnapshot().features).toHaveLength(2);
    ctx.dispose();
  });

  it("coalesces burst updates into a single microtask notification and suppresses self-echo", async () => {
    const ctx = createExplorationContext({ features: PARCELS, sourceId: "maui" });
    const chartListener = vi.fn();
    const mapListener = vi.fn();
    const globalListener = vi.fn();

    ctx.subscribe(chartListener, { actorId: "chart-1" });
    ctx.subscribe(mapListener, { actorId: "map-1" });
    ctx.subscribe(globalListener);

    // Burst mutations all from chart-1
    ctx.setFilter("chart-1", filter.eq("zone", "R-1"), { actorId: "chart-1" });
    ctx.setSearch("2-1", { actorId: "chart-1" });

    // Synchronous snapshot is immediately up-to-date
    expect(ctx.getSnapshot().features).toHaveLength(2);
    expect(chartListener).toHaveBeenCalledTimes(0);
    expect(mapListener).toHaveBeenCalledTimes(0);

    await Promise.resolve();

    // Coalesced into 1 notification; chart-1 is suppressed via self-echo suppression
    expect(chartListener).toHaveBeenCalledTimes(0);
    expect(mapListener).toHaveBeenCalledTimes(1);
    expect(globalListener).toHaveBeenCalledTimes(1);

    ctx.dispose();
  });

  it("composes keyed ownerId filter clauses non-destructively via AND", () => {
    const ctx = createExplorationContext({
      features: PARCELS,
      sourceId: "maui",
      baseFilter: filter.gte("assessed_value", 500_000),
    });

    ctx.setFilter("zone-chart", filter.eq("zone", "R-1"));
    expect(ctx.getSnapshot().features.map((f) => f.id)).toEqual(["p-1", "p-3"]);

    ctx.setFilter("value-slider", filter.gte("assessed_value", 900_000));
    expect(ctx.getSnapshot().features.map((f) => f.id)).toEqual(["p-3"]);

    // Clearing zone-chart NEVER clobbers value-slider or base!
    ctx.setFilter("zone-chart", null);
    expect(ctx.getSnapshot().features.map((f) => f.id)).toEqual(["p-2", "p-3", "p-4"]);

    // Clearing all user filters preserves base filter
    ctx.clearFilters({ keepBase: true });
    expect(Object.keys(ctx.getSnapshot().filterClauses)).toEqual(["base"]);
    expect(ctx.getSnapshot().features).toHaveLength(4);
    ctx.dispose();
  });

  it("bounds captureLayerProperties with a 256-entry LRU cache", () => {
    const ctx = createExplorationContext({ sourceId: "lru-test" });
    expect(DEFAULT_CAPTURE_CACHE_CAPACITY).toBe(256);

    for (let i = 0; i < 300; i += 1) {
      ctx.hoverFeature({
        type: "Feature",
        id: `feat-${i}`,
        geometry: { type: "Point", coordinates: [-156.4, 20.8] },
        properties: { idx: i },
      });
    }

    expect(ctx.capturedPropertyCacheSize).toBe(256);
    expect(ctx.getCapturedProperties("feat-0")).toBeUndefined();
    expect(ctx.getCapturedProperties("feat-43")).toBeUndefined();
    expect(ctx.getCapturedProperties("feat-44")).toEqual({ idx: 44 });
    expect(ctx.getCapturedProperties("feat-299")).toEqual({ idx: 299 });
    ctx.dispose();
  });

  it("resolves $event.properties.* rules and executes setFilter, openDrawer, and notify verbs", () => {
    const rules = [
      ...parseDeclarativeActionString("feature.selected", "filter:zone=$event.properties.zone; open:drawer", "map-1"),
      {
        on: "feature.selected",
        action: "notify" as const,
        severity: "info" as const,
        title: "Selected $event.properties.tmk",
        detail: "Zone $event.properties.zone",
      },
    ];
    const ctx = createExplorationContext({ features: PARCELS, sourceId: "maui", rules });

    ctx.selectFeature(PARCELS[0], { actorId: "map-1" });

    const snap = ctx.getSnapshot();
    expect(snap.drawerOpen).toBe(true);
    expect(snap.selectedFeature?.properties?.tmk).toBe("2-1-001");
    expect(snap.features.map((f) => f.id)).toEqual(["p-1", "p-3"]);
    expect(snap.alerts[0]?.title).toBe("Selected 2-1-001");
    expect(snap.alerts[0]?.detail).toBe("Zone R-1");
    ctx.dispose();
  });

  it("computes metrics, grouped chart bars, CSV export, and live upserts cleanly", () => {
    const ctx = createExplorationContext({ features: PARCELS, sourceId: "maui", colorField: "zone" });
    ctx.setFilter("chart:zone", filter.eq("zone", "R-1"));

    const sum = ctx.computeMetric("sum", "assessed_value");
    expect(sum.value).toBe(1_700_000);
    expect(sum.baseline).toBe(5_250_000);
    expect(sum.count).toBe(2);
    expect(sum.totalCount).toBe(4);

    // Chart groups exclude own ownerId so sibling categories remain visible
    const groups = ctx.computeGroups("zone", "count", undefined, "chart:zone");
    expect(groups.map((g) => g.category)).toEqual(["R-1", "AG", "B-2"]);
    expect(groups.find((g) => g.category === "R-1")?.active).toBe(true);

    const csv = ctx.exportCsv(["tmk", "zone", "assessed_value"]);
    expect(csv.split("\n")).toHaveLength(3);
    expect(csv).toContain("2-1-001,R-1,720000");

    // Live upsert
    ctx.upsertFeature({
      ...PARCELS[0],
      properties: { ...PARCELS[0].properties, assessed_value: 800_000 },
    });
    expect(ctx.computeMetric("sum", "assessed_value").value).toBe(1_780_000);
    ctx.dispose();
  });

  it("preserves pinned filter clauses on clearFilters and supports critical + acknowledged alerts", () => {
    const ctx = createExplorationContext({ features: PARCELS, sourceId: "maui" });
    ctx.setFilter("time-window", filter.gte("assessed_value", 500_000), { label: "High value", pinned: true });
    ctx.setFilter("chart:zone", filter.eq("zone", "R-1"), { label: "Zone = R-1" });

    ctx.clearFilters({ keepBase: true });
    const afterClear = ctx.getSnapshot();
    expect(Object.keys(afterClear.filterClauses)).toEqual(["time-window"]);
    expect(afterClear.filterClauses["time-window"]?.pinned).toBe(true);

    const alertId = ctx.notify({
      severity: "critical",
      title: "Perimeter Breach",
      detail: "UNIT-04 entered Airport Perimeter",
    });
    expect(ctx.getSnapshot().alerts[0]?.severity).toBe("critical");
    expect(ctx.getSnapshot().alerts[0]?.acknowledged).toBeUndefined();

    ctx.acknowledgeAlert(alertId);
    const acked = ctx.getSnapshot().alerts[0];
    expect(acked?.acknowledged).toBe(true);
    expect(acked?.acknowledgedAt).toBeDefined();
    ctx.dispose();
  });
});
