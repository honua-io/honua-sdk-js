import { createHonua } from "@honua/sdk";
import {
  aggregateMetric,
  extractNumericValue,
  groupCategoriesWithOverflow,
  interpolateFeatureTemplate,
  isCategoricalField,
} from "@honua/sdk/cartography";
import { createTranslator } from "@honua/sdk/i18n";
import type { Feature, Polygon } from "geojson";
import { describe, expect, it, vi } from "vitest";
import { computeGeometryBBox } from "../src/bbox-geometry.js";
import { readRow } from "../src/cloud-native/flatgeobuf-row.js";
import { geometryWithin } from "../src/filter.js";
import { createGeocoder } from "../src/geocoding/index.js";
import { bufferPoint } from "../src/geometry/points.js";
import { parseGeoParquetMetadata } from "../src/geoparquet-meta.js";
import { applyQueryInMemory } from "../src/memory-query.js";
import { createMessageReader } from "../src/stream-messages.js";
import { openZarrStore } from "../src/zarr/index.js";

describe("deep audit PR2 — prototype guards, geometry, codecs, streaming, i18n, and numeric coercion", () => {
  it("guards __proto__ and inherited Object.prototype keys in GeoParquet metadata", () => {
    const raw = JSON.parse(
      '{"version":"1.0.0","primary_column":"__proto__","columns":{"__proto__":{"encoding":"WKB","geometry_types":["Point"]}}}',
    );
    const gp = parseGeoParquetMetadata(raw);
    expect(Object.getPrototypeOf(gp.columns)).toBeNull();
    expect(Object.hasOwn(gp.columns, "__proto__")).toBe(true);
  });

  it("guards __proto__ keys in FlatGeobuf row cell reading", () => {
    const fgbFeature = {
      geometry: () => null,
      propertiesArray: () => new Uint8Array([0, 0, 42, 0, 0, 0]),
    };
    const row = readRow(1, fgbFeature, {
      geometryType: 1,
      columns: [{ name: "__proto__", type: 5 }],
      featuresCount: 1,
      indexNodeSize: 0,
    });
    expect(Object.getPrototypeOf(row.properties)).toBeNull();
    expect(row.properties.__proto__).toBe(42);
  });

  it("guards prototype keys in Zarr metadata arrays and readChunk", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("zarr.json")) {
        return new Response(
          '{"zarr_format":3,"node_type":"group","consolidated_metadata":{"metadata":{"__proto__":{"node_type":"array","shape":[10],"data_type":"float32"}}}}',
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("missing", { status: 404 });
    });
    const client = createHonua({ baseUrl: "https://example.com", fetch: fetchMock });
    const store = await openZarrStore(client, "https://example.com/store.zarr");
    expect(Object.getPrototypeOf(store.arrays)).toBeNull();
    await expect(store.readChunk("toString", [0])).rejects.toMatchObject({ status: 404 });
  });

  it("guards prototype keys in category colorMap, memory projection, and feature templates", () => {
    const colorRow: Feature = {
      type: "Feature",
      id: 1,
      geometry: null,
      properties: { kind: "__proto__" },
    };
    const grouped = groupCategoriesWithOverflow([colorRow], "kind");
    expect(Object.getPrototypeOf(grouped.colorMap)).toBeNull();
    expect(Object.hasOwn(grouped.colorMap, "__proto__")).toBe(true);

    const projected = applyQueryInMemory([{ type: "Feature", id: 1, geometry: null, properties: { name: "ok" } }], {
      fields: ["name", "toString"],
    });
    expect(projected.features[0].properties.toString).toBeUndefined();

    const html = interpolateFeatureTemplate("{name}-{toString}-{constructor}", {
      type: "Feature",
      id: 1,
      geometry: null,
      properties: { name: "park" },
    });
    expect(html).toBe("park--");
  });

  it("ignores non-finite positions in computeGeometryBBox instead of returning Infinity bounds", () => {
    expect(computeGeometryBBox({ type: "Point", coordinates: [Number.NaN, Number.NaN] })).toBeNull();
    expect(
      computeGeometryBBox({
        type: "LineString",
        coordinates: [
          [1, 2],
          [Number.NaN, 5],
          [3, 4],
        ],
      }),
    ).toEqual([1, 2, 3, 4]);
    expect(computeGeometryBBox({ type: "Point", coordinates: [Number.POSITIVE_INFINITY, 0] })).toBeNull();
  });

  it("returns false from geometryWithin when inner polygon lies inside a hole of outer polygon", () => {
    const outerWithHole: Polygon = {
      type: "Polygon",
      coordinates: [
        [
          [0, 0],
          [10, 0],
          [10, 10],
          [0, 10],
          [0, 0],
        ],
        [
          [2, 2],
          [2, 8],
          [8, 8],
          [8, 2],
          [2, 2],
        ],
      ],
    };
    const exactHole: Polygon = {
      type: "Polygon",
      coordinates: [
        [
          [2, 2],
          [8, 2],
          [8, 8],
          [2, 8],
          [2, 2],
        ],
      ],
    };
    const insideSquare: Polygon = {
      type: "Polygon",
      coordinates: [
        [
          [0.5, 0.5],
          [1.5, 0.5],
          [1.5, 1.5],
          [0.5, 1.5],
          [0.5, 0.5],
        ],
      ],
    };
    expect(geometryWithin(exactHole, outerWithHole)).toBe(false);
    expect(geometryWithin(insideSquare, outerWithHole)).toBe(true);
  });

  it("rejects non-finite radiusMeters or steps in bufferPoint instead of throwing TypeError", () => {
    expect(() => bufferPoint([0, 0], Number.NaN)).toThrow();
    expect(() => bufferPoint([0, 0], 100, Number.NaN)).toThrow();
    expect(() => bufferPoint([Number.NaN, 0], 100)).toThrow();
  });

  it("drops geocoding candidates with missing or non-finite coordinates", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            candidates: [
              { address: "Null Coords", location: { x: null, y: null }, score: 90 },
              { address: "NaN Coords", location: { x: "bad", y: 10 }, score: 80 },
              { address: "Valid", location: { x: -122.4, y: 37.8 }, score: 100 },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    );
    const geocoder = createGeocoder(createHonua({ baseUrl: "https://example.com", fetch: fetchMock }));
    const results = await geocoder.forward("main st");
    expect(results).toHaveLength(1);
    expect(results[0].label).toBe("Valid");
  });

  it("resets sequence tracking on stream reset", () => {
    const read = createMessageReader();
    expect(
      read({
        type: "feature-change",
        data: JSON.stringify({ operation: "insert", objectId: 1, sequence: 5, attributes: {} }),
      }),
    ).toBeDefined();
    expect(() =>
      read({
        type: "feature-change",
        data: JSON.stringify({ operation: "update", objectId: 1, sequence: 9, attributes: {} }),
      }),
    ).toThrow(/lost/i);
    expect(read({ type: "reset", data: JSON.stringify({ reason: "compacted", head: "c2" }) })).toBeDefined();
    expect(() =>
      read({
        type: "feature-change",
        data: JSON.stringify({ operation: "insert", objectId: 2, sequence: 100, attributes: {} }),
      }),
    ).not.toThrow();
  });

  it("does not coerce whitespace-only strings or booleans to numbers in cartography helpers", () => {
    const rows: Feature[] = [
      { type: "Feature", id: 1, geometry: null, properties: { cat: "   ", flag: true, val: 10 } },
      { type: "Feature", id: 2, geometry: null, properties: { cat: "park", flag: false, val: "   " } },
    ];
    expect(isCategoricalField(rows, "cat")).toBe(true);
    expect(extractNumericValue(rows[0], "cat")).toBeNull();
    expect(extractNumericValue(rows[0], "flag")).toBeNull();
    expect(aggregateMetric(rows, "avg", "val")).toBe(10);
    expect(aggregateMetric(rows, "sum", "flag")).toBe(0);
    expect(aggregateMetric(rows, "avg", "flag")).toBeNull();
  });

  it("normalizes underscore locale tags before passing them to Intl formatters", () => {
    const tr = createTranslator("en_US");
    expect(() => tr.formatNumber(1234.5)).not.toThrow();
    expect(() => tr.formatDate("2025-01-15T00:00:00Z")).not.toThrow();
  });
});
