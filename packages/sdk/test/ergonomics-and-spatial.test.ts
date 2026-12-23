import { createHonua, isHonuaError } from "@honua/sdk";
import type { HonuaFieldFailure } from "@honua/sdk";
import {
  buffer,
  bufferPoint,
  geodesicAreaSqMeters,
  geometryIntersects,
  haversineDistanceMeters,
} from "@honua/sdk/geometry";
import type { Feature, Polygon } from "geojson";
import { describe, expect, it, vi } from "vitest";

describe("SDK Round 1 empirical ergonomics, spatial geometry, and conflict receipts", () => {
  it("infers feature properties P from honua.open({ features }) and accepts readonly tuples in haversineDistanceMeters", async () => {
    interface ParcelProps extends Record<string, unknown> {
      readonly tmk: string;
      readonly acres: number;
    }

    const parcels: readonly Feature<Polygon, ParcelProps>[] = [
      {
        type: "Feature",
        id: "p1",
        geometry: {
          type: "Polygon",
          coordinates: [
            [
              [-156.45, 20.88],
              [-156.44, 20.88],
              [-156.44, 20.89],
              [-156.45, 20.89],
              [-156.45, 20.88],
            ],
          ],
        },
        properties: { tmk: "2-1-001", acres: 1.75 },
      },
    ];

    await using honua = createHonua();
    // Generic P is inferred directly without explicit type argument
    const src = await honua.open({ id: "maui", features: parcels });
    const res = await src.query();
    const tmk: string = res.features[0].properties.tmk;
    const acres: number = res.features[0].properties.acres;
    expect(tmk).toBe("2-1-001");
    expect(acres).toBe(1.75);

    const a = [-156.45, 20.88] as const;
    const b = [-156.44, 20.89] as const;
    const meters = haversineDistanceMeters(a, b);
    expect(meters).toBeGreaterThan(1_400);
    expect(meters).toBeLessThan(1_600);
  });

  it("computes geodesic buffers, polygon areas, and symmetric exact Polygon-Polygon intersections", async () => {
    const largeFloodZone: Polygon = {
      type: "Polygon",
      coordinates: [
        [
          [-156.6, 20.7],
          [-156.2, 20.7],
          [-156.2, 21.0],
          [-156.6, 21.0],
          [-156.6, 20.7],
        ],
      ],
    };

    // 100m buffer well inside largeFloodZone (largeFloodZone centroid is far outside smallBuffer!)
    const smallBuffer = bufferPoint([-156.55, 20.75] as const, 100);
    expect(geometryIntersects(largeFloodZone, smallBuffer)).toBe(true);
    expect(geometryIntersects(smallBuffer, largeFloodZone)).toBe(true);

    // 1000m circle area ≈ pi * 1000^2 ≈ 3.1416e6 m^2
    const kmCircle = await buffer({ type: "Point", coordinates: [-156.45, 20.88] }, 1_000, 64);
    const area = geodesicAreaSqMeters(kmCircle);
    expect(area).toBeGreaterThan(3_050_000);
    expect(area).toBeLessThan(3_200_000);

    // Partially overlapping polygons whose centroids lie outside each other (cross / L-overlap)
    const polyH: Polygon = {
      type: "Polygon",
      coordinates: [
        [
          [0, 1],
          [3, 1],
          [3, 2],
          [0, 2],
          [0, 1],
        ],
      ],
    };
    const polyV: Polygon = {
      type: "Polygon",
      coordinates: [
        [
          [1, 0],
          [2, 0],
          [2, 3],
          [1, 3],
          [1, 0],
        ],
      ],
    };
    const disjoint: Polygon = {
      type: "Polygon",
      coordinates: [
        [
          [4, 4],
          [5, 4],
          [5, 5],
          [4, 5],
          [4, 4],
        ],
      ],
    };
    expect(geometryIntersects(polyH, polyV)).toBe(true);
    expect(geometryIntersects(polyV, polyH)).toBe(true);
    expect(geometryIntersects(polyH, disjoint)).toBe(false);
  });

  it("preserves structured 409 conflict code, requestId, fieldErrors, and details on HonuaFailureReceipt", async () => {
    const mockFetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          message: "Version conflict on parcel 2-1-001",
          code: "honua.edit.version_conflict",
          requestId: "req-409-xyz",
          fieldErrors: [{ field: "assessed_value", code: "stale_version", message: "Updated by another editor" }],
          serverVersion: 8,
          clientVersion: 4,
          serverFeature: { type: "Feature", id: "p1", geometry: null, properties: { version: 8 } },
        }),
        { status: 409, headers: { "Content-Type": "application/json", "X-Request-Id": "req-409-xyz" } },
      );
    });

    await using honua = createHonua({ baseUrl: "https://demo.honua.io", fetch: mockFetch as typeof fetch });
    const layer = honua.layer<{ version: number }>("parcels", 0);

    let caught: unknown;
    try {
      await layer.applyEdits({
        updates: [{ type: "Feature", id: "p1", geometry: null, properties: { version: 4 } }],
      });
    } catch (err) {
      caught = err;
    }

    expect(isHonuaError(caught)).toBe(true);
    if (isHonuaError(caught)) {
      expect(caught.kind).toBe("conflict");
      expect(caught.code).toBe("honua.edit.version_conflict");
      // receipt is non-optional and exposes both requestId and correlationId
      expect(caught.receipt.requestId).toBe("req-409-xyz");
      expect(caught.receipt.correlationId).toBe("req-409-xyz");
      const fieldErrors: readonly HonuaFieldFailure[] = caught.receipt.fieldErrors;
      expect(fieldErrors).toHaveLength(1);
      expect(fieldErrors[0].field).toBe("assessed_value");
      expect(caught.receipt.details?.serverVersion).toBe(8);
      expect(caught.receipt.details?.serverFeature).toBeDefined();
    }
  });

  it("renders choropleth Point circles and switches presets live via mounted.setVisualization()", async () => {
    const layers = new Map<string, Record<string, unknown>>();
    const sources = new Map<string, Record<string, unknown>>();

    class FakeMap {
      private listeners = new Map<string, Set<(...args: any[]) => void>>();
      addSource(id: string, spec: Record<string, unknown>) {
        sources.set(id, spec);
      }
      getSource(id: string) {
        if (!sources.has(id)) return undefined;
        return { setData: () => {} };
      }
      removeSource(id: string) {
        sources.delete(id);
      }
      addLayer(layer: Record<string, unknown>) {
        layers.set(String(layer.id), layer);
      }
      getLayer(id: string) {
        return layers.get(id);
      }
      removeLayer(id: string) {
        layers.delete(id);
      }
      loaded() {
        return true;
      }
      on(ev: string, a: any, b?: any) {
        const key = typeof a === "string" ? `${ev}:${a}` : ev;
        const fn = typeof a === "function" ? a : b;
        if (!this.listeners.has(key)) this.listeners.set(key, new Set());
        if (fn) this.listeners.get(key)!.add(fn);
      }
      off() {}
      once(_ev: string, fn: () => void) {
        fn();
      }
      fitBounds() {}
      remove() {}
    }

    await using honua = createHonua();
    const src = await honua.open({
      id: "incidents",
      features: [
        {
          type: "Feature",
          id: "i1",
          geometry: { type: "Point", coordinates: [-156.45, 20.88] },
          properties: { sev: 3 },
        },
      ],
    });

    await using mounted = await honua.mount({} as unknown as HTMLElement, {
      source: src,
      maplibre: { Map: FakeMap },
      visualization: { kind: "choropleth", field: "sev", breaks: [1, 2, 3] },
    });

    expect(layers.has("incidents-choropleth-circle")).toBe(true);
    expect(sources.get("incidents")?.cluster).toBeUndefined();

    // Switch live from choropleth -> cluster without tearing down the map
    mounted.setVisualization({ kind: "cluster", radius: 40 });
    expect(layers.has("incidents-choropleth-circle")).toBe(false);
    expect(layers.has("incidents-clusters")).toBe(true);
    expect(sources.get("incidents")?.cluster).toBe(true);
  });
});
