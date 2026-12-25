import { createHonua, evaluateFilter, filter } from "@honua/sdk";
import { buildLegendModel } from "@honua/sdk/cartography";
import { clipFeaturesByLng } from "@honua/sdk/geometry";
import type { Feature, Geometry } from "geojson";
import { describe, expect, it, vi } from "vitest";

const clipped = (geometry: Geometry, side: "left" | "right") =>
  clipFeaturesByLng([{ type: "Feature", geometry, properties: {} }], 0, side).map((f) => f.geometry);

describe("#3232 swipe polygon clipping", () => {
  it("drops a polygon that only touches the divider or collapses to zero area", () => {
    const touchingEdge: Geometry = {
      type: "Polygon",
      coordinates: [
        [
          [0, 0],
          [5, 0],
          [5, 5],
          [0, 5],
          [0, 0],
        ],
      ],
    };
    expect(clipped(touchingEdge, "left")).toEqual([]);

    const sliverOnSplit: Geometry = {
      type: "Polygon",
      coordinates: [
        [
          [1e-14, 0],
          [0, 5],
          [1e-14, 10],
          [1e-14, 0],
        ],
      ],
    };
    expect(clipped(sliverOnSplit, "left")).toEqual([]);

    const spikeTouchingDivider: Geometry = {
      type: "Polygon",
      coordinates: [
        [
          [-1, 0],
          [0, 0],
          [0, 10],
          [0, 5],
          [1, 5],
          [0, 5],
          [-1, 10],
          [-1, 0],
        ],
      ],
    };
    expect(clipped(spikeTouchingDivider, "right")).toEqual([]);
  });
});

describe("#3232 classes and legend normalized breaks and non-numeric no-data", () => {
  it("agrees on a row sitting exactly on a normalized break (0.3 / 0.1 === 3)", () => {
    const features = [
      { type: "Feature" as const, id: 1, geometry: null, properties: { a: 0.3, b: 0.1 } },
      { type: "Feature" as const, id: 2, geometry: null, properties: { a: 0.5, b: 0.1 } },
    ];
    const model = buildLegendModel(
      {
        visualization: { kind: "choropleth", field: "a", normalizeBy: "b", breaks: [3], palette: "blues" },
        basemap: "daylight",
        allFeatures: features,
        colorField: null,
        categoryColors: {},
        layers: [],
      },
      features,
      {},
    );
    const highBin = model.items[1];
    expect(highBin.count).toBe(2);
    expect(evaluateFilter(features[0], highBin.expr)).toBe(true);
  });

  it("selects non-numeric text and empty strings when clicking No data on a choropleth", () => {
    const features = [
      { type: "Feature" as const, id: 1, geometry: null, properties: { risk: "n/a" } },
      { type: "Feature" as const, id: 2, geometry: null, properties: { risk: "" } },
      { type: "Feature" as const, id: 3, geometry: null, properties: { risk: 50 } },
    ];
    const model = buildLegendModel(
      {
        visualization: { kind: "choropleth", field: "risk", breaks: [25, 75], palette: "blues" },
        basemap: "daylight",
        allFeatures: features,
        colorField: null,
        categoryColors: {},
        layers: [],
      },
      features,
      {},
    );
    const noData = model.items.find((item) => item.kind === "nodata");
    expect(noData?.count).toBe(2);
    expect(evaluateFilter(features[0], noData!.expr)).toBe(true);
    expect(evaluateFilter(features[1], noData!.expr)).toBe(true);
    expect(evaluateFilter(features[2], noData!.expr)).toBe(false);
  });
});

describe("#3232 mount events preserve original feature", () => {
  it("emits unclipped geometry and nested object properties on feature.selected", async () => {
    const original: Feature = {
      type: "Feature",
      id: "parcel-1",
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [-10, -10],
            [10, -10],
            [10, 10],
            [-10, 10],
            [-10, -10],
          ],
        ],
      },
      properties: { name: "North", meta: { owner: "County", tags: ["a", "b"] } },
    };

    const handlers = new Map<string, (ev?: any) => void>();
    const sources = new Map<string, any>();
    const layers = new Map<string, any>();
    class FakeMap {
      on(type: string, layersOrFn: any, fn?: any) {
        const handler = fn ?? layersOrFn;
        handlers.set(typeof layersOrFn === "function" ? type : `${type}:layers`, handler);
        if (type === "load" || type === "style.load") queueMicrotask(() => handler());
      }
      once(_type: string, fn: any) {
        queueMicrotask(() => fn());
      }
      off() {}
      getStyle() {
        return { layers: [] };
      }
      getSource(id: string) {
        return sources.get(id);
      }
      addSource(id: string, spec: any) {
        sources.set(id, { ...spec, setData: vi.fn() });
      }
      getLayer(id: string) {
        return layers.get(id);
      }
      addLayer(spec: any) {
        layers.set(spec.id, spec);
      }
      fitBounds() {}
      remove() {}
    }

    const client = createHonua({
      fetch: async () => Response.json({ type: "FeatureCollection", features: [original] }),
    });
    const source = await client.open("https://ogc.example/ogc/features/collections/parcels/items", {
      protocol: "ogc",
    });
    const selected: Feature[] = [];
    client.on("feature.selected", (ev: any) => selected.push(ev.data.feature));

    const mounted = await client.mount({} as HTMLElement, { source, maplibre: { Map: FakeMap } });

    const tileClipped: Feature = {
      type: "Feature",
      id: 0,
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
            [0, 0],
          ],
        ],
      },
      properties: { __honuaId: "parcel-1", name: "North", meta: JSON.stringify({ owner: "County", tags: ["a", "b"] }) },
    };
    handlers.get("click:layers")?.({ features: [tileClipped] });

    expect(selected).toHaveLength(1);
    expect(selected[0].id).toBe("parcel-1");
    expect(selected[0].geometry).toEqual(original.geometry);
    expect(selected[0].properties?.meta).toEqual({ owner: "County", tags: ["a", "b"] });
    mounted.dispose();
  });
});

// Keep unused filter import from failing lint in case we extend tests below.
void filter;
