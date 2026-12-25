import { createHonua, evaluateFilter } from "@honua/sdk";
import { buildLegendModel } from "@honua/sdk/cartography";
import { clipFeaturesByLng } from "@honua/sdk/geometry";
import type { Feature, Geometry } from "geojson";
import { expect, it, vi } from "vitest";

const clipped = (geometry: Geometry, side: "left" | "right") =>
  clipFeaturesByLng([{ type: "Feature", geometry, properties: {} }], 0, side).map((f) => f.geometry);

const poly = (ring: [number, number][]): Geometry => ({ type: "Polygon", coordinates: [ring] });

const legendFor = (features: Feature[], visualization: Parameters<typeof buildLegendModel>[0]["visualization"]) =>
  buildLegendModel(
    { visualization, basemap: "daylight", allFeatures: features, colorField: null, categoryColors: {}, layers: [] },
    features,
    {},
  );

it("drops a polygon that only touches the divider or collapses to zero area", () => {
  expect(
    clipped(
      poly([
        [0, 0],
        [5, 0],
        [5, 5],
        [0, 5],
        [0, 0],
      ]),
      "left",
    ),
  ).toEqual([]);
  expect(
    clipped(
      poly([
        [1e-14, 0],
        [0, 5],
        [1e-14, 10],
        [1e-14, 0],
      ]),
      "left",
    ),
  ).toEqual([]);
  expect(
    clipped(
      poly([
        [-1, 0],
        [0, 0],
        [0, 10],
        [0, 5],
        [1, 5],
        [0, 5],
        [-1, 10],
        [-1, 0],
      ]),
      "right",
    ),
  ).toEqual([]);
});

it("agrees on a row sitting exactly on a normalized break (0.3 / 0.1 === 3)", () => {
  const features: Feature[] = [
    { type: "Feature", id: 1, geometry: null, properties: { a: 0.3, b: 0.1 } },
    { type: "Feature", id: 2, geometry: null, properties: { a: 0.5, b: 0.1 } },
  ];
  const highBin = legendFor(features, {
    kind: "choropleth",
    field: "a",
    normalizeBy: "b",
    breaks: [3],
    palette: "blues",
  }).items[1];
  expect(highBin.count).toBe(2);
  expect(evaluateFilter(features[0], highBin.expr)).toBe(true);
});

it("selects non-numeric text and empty strings when clicking No data on a choropleth", () => {
  const features: Feature[] = [
    { type: "Feature", id: 1, geometry: null, properties: { risk: "n/a" } },
    { type: "Feature", id: 2, geometry: null, properties: { risk: "" } },
    { type: "Feature", id: 3, geometry: null, properties: { risk: 50 } },
  ];
  const noData = legendFor(features, {
    kind: "choropleth",
    field: "risk",
    breaks: [25, 75],
    palette: "blues",
  }).items.find((item) => item.kind === "nodata")!;
  expect(noData.count).toBe(2);
  expect(evaluateFilter(features[0], noData.expr)).toBe(true);
  expect(evaluateFilter(features[1], noData.expr)).toBe(true);
  expect(evaluateFilter(features[2], noData.expr)).toBe(false);
});

function fakeMountMap(handlers: Map<string, (ev?: any) => void>) {
  const sources = new Map<string, any>();
  const layers = new Map<string, any>();
  return class FakeMap {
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
  };
}

const ORIGINAL_PARCEL: Feature = {
  type: "Feature",
  id: "parcel-1",
  geometry: poly([
    [-10, -10],
    [10, -10],
    [10, 10],
    [-10, 10],
    [-10, -10],
  ]),
  properties: { name: "North", meta: { owner: "County", tags: ["a", "b"] } },
};

const clippedParcelClick = () => ({
  features: [
    {
      type: "Feature",
      id: 0,
      geometry: poly([
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
        [0, 0],
      ]),
      properties: { __honuaId: "parcel-1", name: "North", meta: JSON.stringify(ORIGINAL_PARCEL.properties!.meta) },
    },
  ],
});

it("emits unclipped geometry and nested object properties on feature.selected", async () => {
  const handlers = new Map<string, (ev?: any) => void>();
  const client = createHonua({
    fetch: async () => Response.json({ type: "FeatureCollection", features: [ORIGINAL_PARCEL] }),
  });
  const source = await client.open("https://ogc.example/ogc/features/collections/parcels/items", { protocol: "ogc" });
  const selected: Feature[] = [];
  client.on("feature.selected", (ev: any) => selected.push(ev.data.feature));
  const mounted = await client.mount({} as HTMLElement, { source, maplibre: { Map: fakeMountMap(handlers) } });
  handlers.get("click:layers")?.(clippedParcelClick());
  expect(selected).toHaveLength(1);
  expect(selected[0].id).toBe("parcel-1");
  expect(selected[0].geometry).toEqual(ORIGINAL_PARCEL.geometry);
  expect(selected[0].properties?.meta).toEqual({ owner: "County", tags: ["a", "b"] });
  mounted.dispose();
});
