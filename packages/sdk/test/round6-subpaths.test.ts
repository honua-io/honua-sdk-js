import { createHonua, parseGeoParquetMetadata } from "@honua/sdk";
import type { VisualizationPreset } from "@honua/sdk";
import { haversineDistanceMeters, pointInPolygon } from "@honua/sdk/geometry";
import { createOfflineQueue } from "@honua/sdk/offline";
import type { OfflineStorageLike } from "@honua/sdk/offline";
import { isochrone, route } from "@honua/sdk/routing";
import type { Feature, Point } from "geojson";
import { describe, expect, it, vi } from "vitest";
import { buildVisualizationPreset, classifyBreaks } from "../src/style.js";

describe("Round 6A SDK subpaths, STAC discovery & diverging breaks", () => {
  it("generates deterministic, strictly nested isochrone polygons across walk/bike/drive modes", () => {
    const origin = [-156.45, 20.88] as const;
    const driveA = isochrone({ origin, minutes: [5, 10, 15], mode: "drive", steps: 48 });
    const driveB = isochrone({ origin, minutes: [15, 5, 10, 10, -2], mode: "drive", steps: 48 });

    expect(driveA.type).toBe("FeatureCollection");
    expect(driveA.features).toHaveLength(3);
    // Ordered largest-to-smallest minutes so outer catchments render beneath inner ones
    expect(driveA.features.map((f) => f.properties.minutes)).toEqual([15, 10, 5]);
    // Deterministic across invocations & duplicate/invalid minutes filtered out
    expect(driveB).toEqual(driveA);

    const [p15, p10, p5] = driveA.features;
    expect(p15.properties.areaSqKm).toBeGreaterThan(p10.properties.areaSqKm);
    expect(p10.properties.areaSqKm).toBeGreaterThan(p5.properties.areaSqKm);
    expect(p15.properties.radiusMeters).toBeGreaterThan(p10.properties.radiusMeters);

    // Every ring is closed and contains origin, and inner ring vertices lie inside outer ring
    for (const feat of driveA.features) {
      const ring = feat.geometry.coordinates[0];
      expect(ring.length).toBe(49);
      expect(ring[0]).toEqual(ring[ring.length - 1]);
      expect(pointInPolygon(origin, feat.geometry.coordinates)).toBe(true);
    }
    for (const pt of p5.geometry.coordinates[0].slice(0, -1)) {
      expect(pointInPolygon(pt, p10.geometry.coordinates)).toBe(true);
      expect(pointInPolygon(pt, p15.geometry.coordinates)).toBe(true);
    }

    // Realistic speed ordering: drive > bike > walk
    const walk = isochrone({ origin, minutes: [10], mode: "walk" });
    const bike = isochrone({ origin, minutes: [10], mode: "bike" });
    expect(p10.properties.areaSqKm).toBeGreaterThan(bike.features[0].properties.areaSqKm);
    expect(bike.features[0].properties.areaSqKm).toBeGreaterThan(walk.features[0].properties.areaSqKm);
    expect(walk.features[0].properties.mode).toBe("walk");
  });

  it("computes deterministic offline routes and delegates to remote /api/v1/route when baseUrl is provided", async () => {
    const a = [-156.45, 20.88] as const;
    const b = [-156.38, 20.92] as const;
    const straight = haversineDistanceMeters(a, b);

    const drive = await route([a, b], { mode: "drive" });
    const walk = await route([a, b], { mode: "walk" });
    expect(drive.geometry.type).toBe("LineString");
    expect(drive.geometry.coordinates.length).toBeGreaterThan(2);
    expect(drive.distanceMeters).toBeGreaterThan(straight);
    expect(walk.durationSeconds).toBeGreaterThan(drive.durationSeconds);

    const mockFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "application/json" }),
      json: async () => ({
        distanceMeters: 9420,
        durationSeconds: 780,
        geometry: {
          type: "LineString",
          coordinates: [
            [-156.45, 20.88],
            [-156.38, 20.92],
          ],
        },
      }),
    }));

    const remote = await route([a, b], {
      baseUrl: "https://routing.honua.io",
      mode: "bike",
      fetch: mockFetch as unknown as typeof globalThis.fetch,
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(remote.distanceMeters).toBe(9420);
    expect(remote.durationSeconds).toBe(780);
  });

  it("persists browser-safe offline edit queues in storage and falls back gracefully to memory", async () => {
    const backing = new Map<string, string>();
    const storage: OfflineStorageLike = {
      getItem: (k) => backing.get(k) ?? null,
      setItem: (k, v) => {
        backing.set(k, v);
      },
      removeItem: (k) => {
        backing.delete(k);
      },
    };

    const draft: Feature<Point, { siteId: string; status: string }> = {
      type: "Feature",
      id: "obs-1",
      geometry: { type: "Point", coordinates: [-156.45, 20.88] },
      properties: { siteId: "site-1", status: "queued" },
    };

    const q1 = createOfflineQueue({ storageKey: "test:field-edits", storage });
    const b1 = q1.enqueue("inspections", { adds: [draft] });
    const b2 = q1.enqueue("other", { updates: [draft] });
    expect(q1.size()).toBe(2);
    expect(q1.pending("inspections")).toHaveLength(1);
    expect(q1.remove(b2.id)).toBe(true);
    expect(q1.size()).toBe(1);

    // Re-hydrates from storage cleanly
    const q2 = createOfflineQueue({ storageKey: "test:field-edits", storage });
    expect(q2.pending()).toHaveLength(1);
    expect(q2.pending()[0].id).toBe(b1.id);

    // Flushes into a real Honua in-memory source and clears persisted key
    const honua = createHonua();
    const target = await honua.open({ id: "inspections", features: [] });
    const results = await q2.flush(target);
    expect(results).toHaveLength(1);
    expect(results[0].batchId).toBe(b1.id);
    expect(q2.pending()).toHaveLength(0);
    expect(backing.has("test:field-edits")).toBe(false);
    expect((await target.query()).features).toHaveLength(1);
    await honua.dispose();

    // Throwing storage falls back silently to in-memory mode
    const brokenStorage: OfflineStorageLike = {
      getItem: () => {
        throw new Error("QuotaExceededError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      removeItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    const memQueue = createOfflineQueue({ storageKey: "broken", storage: brokenStorage });
    memQueue.enqueue("inspections", { adds: [draft] });
    expect(memQueue.size()).toBe(1);
    memQueue.clear();
    expect(memQueue.size()).toBe(0);
  });

  it("auto-detects STAC v1.1 catalog.json URLs via honua.open()", async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/catalog.json")) {
        return {
          ok: true,
          status: 200,
          headers: new Headers({ "content-type": "application/json" }),
          json: async () => ({
            type: "Catalog",
            stac_version: "1.1.0",
            id: "maui-stac",
            title: "Maui Earth Observation Catalog",
            links: [
              { rel: "item", href: "./items/scene-1.json" },
              { rel: "self", href: url },
            ],
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "application/geo+json" }),
        json: async () => ({
          type: "Feature",
          stac_version: "1.1.0",
          id: "scene-1",
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [-156.7, 20.6],
                [-156.0, 20.6],
                [-156.0, 21.05],
                [-156.7, 21.05],
                [-156.7, 20.6],
              ],
            ],
          },
          properties: { datetime: "2026-01-15T00:00:00Z", cloud_cover: 8.4 },
        }),
      };
    });

    const honua = createHonua({ fetch: mockFetch as unknown as typeof globalThis.fetch });
    try {
      const source = await honua.open("https://cdn.honua.io/earth/catalog.json");
      expect(source.protocol).toBe("stac");
      const meta = await source.inspect();
      expect(meta.name).toBe("Maui Earth Observation Catalog");
      const res = await source.query();
      expect(res.features).toHaveLength(1);
      expect(res.features[0].id).toBe("scene-1");
    } finally {
      await honua.dispose();
    }
  });

  it("centers diverging blue-neutral-rust breaks symmetrically around 0", () => {
    const values = [-12, -4, -1, 2, 18, 42];
    // 5 classes -> 4 symmetric thresholds straddling 0 (middle neutral bin centered on 0)
    const breaks = classifyBreaks(values, "quantile", 5, "blue-neutral-rust");
    expect(breaks).toHaveLength(4);
    expect(breaks[0]).toBe(-breaks[3]);
    expect(breaks[1]).toBe(-breaks[2]);
    expect(breaks[1]).toBeLessThan(0);
    expect(breaks[2]).toBeGreaterThan(0);

    // 4 classes -> 3 symmetric thresholds with 0 as the exact center break
    const odd = classifyBreaks(values, "equal-interval", 4, "blue-neutral-rust");
    expect(odd).toHaveLength(3);
    expect(odd[1]).toBe(0);
    expect(odd[0]).toBe(-odd[2]);

    const layers = buildVisualizationPreset("anom", {
      kind: "choropleth",
      field: "anomaly",
      palette: "blue-neutral-rust",
      values,
    });
    const fillPaint = layers[0]?.paint?.["fill-color"] as unknown[];
    const stepExpr = fillPaint[2] as unknown[];
    // ["step", valueExpr, c0, b0, c1, b1, c2, b2, c3, b3, c4]
    const stepBreaks = [stepExpr[3], stepExpr[5], stepExpr[7], stepExpr[9]] as number[];
    expect(stepBreaks[0]).toBe(-stepBreaks[3]);
    expect(stepBreaks[1]).toBe(-stepBreaks[2]);
  });

  it("supports optional palette on proportional-symbol and plain TS interfaces in parseGeoParquetMetadata", () => {
    const preset: VisualizationPreset = {
      kind: "proportional-symbol",
      field: "mag",
      minValue: 2,
      maxValue: 8,
      minRadius: 5,
      maxRadius: 22,
      palette: "plasma",
    };
    const layers = buildVisualizationPreset("quakes", preset);
    const circleLayer = layers.find((l) => l.id === "quakes-prop-circle");
    const circleColor = circleLayer?.paint?.["circle-color"] as unknown[];
    expect(circleColor[0]).toBe("case");
    // When palette is supplied, active color expression is an interpolate ramp across the palette
    const rampExpr = circleColor[2] as unknown[];
    expect(rampExpr[0]).toBe("interpolate");
    expect(rampExpr).toContain("#3b0f70");
    expect(rampExpr).toContain("#fcfdbf");

    // Plain custom palette array & okabe-ito also compile and interpolate
    const customLayers = buildVisualizationPreset("sites", {
      kind: "proportional-symbol",
      field: "mag",
      palette: ["#112233", "#aabbcc"],
    });
    const customColor = (
      customLayers.find((l) => l.id === "sites-prop-circle")?.paint?.["circle-color"] as unknown[]
    )[2] as unknown[];
    expect(customColor[0]).toBe("interpolate");
    expect(customColor).toContain("#112233");
    expect(customColor).toContain("#aabbcc");

    // Plain TS interface without `[key: string]: unknown` index signature
    interface PlainGeoParquet {
      version: string;
      primary_column: string;
      columns: Record<string, { crs?: string; geometry_types?: string[] }>;
    }
    const raw: PlainGeoParquet = {
      version: "2.0.0",
      primary_column: "geom",
      columns: { geom: { crs: "OGC:CRS84", geometry_types: ["Polygon"] } },
    };
    const parsed = parseGeoParquetMetadata(raw);
    expect(parsed.majorVersion).toBe(2);
    expect(parsed.primaryColumn).toBe("geom");
    expect(parsed.crs).toBe("OGC:CRS84");
  });
});
