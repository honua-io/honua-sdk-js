import { expect, it } from "vitest";
import { formatWktGeometry, parseWktGeometry, readCsvFeatures, writeCsvFeatures } from "../src/cloud-native/index.js";

it("reads lat/lon CSV with BOM, quoted commas, and type inference", () => {
  const csv = [
    "\uFEFFid,name,active,latitude,longitude",
    '1,"Port, North",true,37.8044,-122.2712',
    '2,"Station ""B""",false,37.7749,-122.4194',
  ].join("\r\n");
  const collection = readCsvFeatures(csv);
  expect(collection.type).toBe("FeatureCollection");
  expect(collection.warnings).toEqual([]);
  expect(collection.features).toHaveLength(2);
  expect(collection.features[0]?.geometry).toEqual({ type: "Point", coordinates: [-122.2712, 37.8044] });
  expect(collection.features[0]?.properties).toEqual({ id: 1, name: "Port, North", active: true });
  expect(collection.features[1]?.properties.name).toBe('Station "B"');
});

it("reads and round-trips WKT and EWKT geometries in CSV", () => {
  const csv = [
    "label,ewkt",
    'ZoneA,"SRID=4326;POLYGON ((0 0, 10 0, 10 10, 0 10, 0 0), (2 2, 4 2, 4 4, 2 4, 2 2))"',
    'PathB,"LINESTRING Z (1 2 3, 4 5 6)"',
  ].join("\n");
  const parsed = readCsvFeatures(csv);
  expect(parsed.srid).toBe(4326);
  expect(parsed.features[0]?.geometry).toEqual({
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
        [4, 2],
        [4, 4],
        [2, 4],
        [2, 2],
      ],
    ],
  });
  expect(parsed.features[1]?.geometry).toEqual({
    type: "LineString",
    coordinates: [
      [1, 2, 3],
      [4, 5, 6],
    ],
  });

  const serialized = writeCsvFeatures(parsed, { srid: 4326 });
  const roundTripped = readCsvFeatures(serialized);
  expect(roundTripped.srid).toBe(4326);
  expect(roundTripped.features).toEqual(parsed.features);
});

it("writes point collections as lat/lon CSV in auto mode and records warnings on bad rows", () => {
  const csv = writeCsvFeatures([
    { type: "Feature", geometry: { type: "Point", coordinates: [-157.85, 21.3] }, properties: { city: "Honolulu" } },
  ]);
  expect(csv).toBe("city,lat,lon\nHonolulu,21.3,-157.85");

  const withWarning = readCsvFeatures("name,lat,lon\nGood,10,20\nBad,not-a-num,20\nHalf,,12");
  expect(withWarning.features).toHaveLength(3);
  expect(withWarning.features[1]?.geometry).toBeNull();
  expect(withWarning.features[2]?.geometry).toBeNull();
  expect(withWarning.warnings).toHaveLength(2);
});

it("preserves M vs Z dimensional semantics when parsing measured WKT", () => {
  expect(parseWktGeometry("POINT M (1 2 99)").geometry).toEqual({ type: "Point", coordinates: [1, 2] });
  expect(parseWktGeometry("POINT ZM (1 2 3 99)").geometry).toEqual({ type: "Point", coordinates: [1, 2, 3] });
});

it("parses and formats MultiPolygon and GeometryCollection WKT", () => {
  const wkt = "GEOMETRYCOLLECTION (POINT (1 2), MULTIPOLYGON (((0 0, 1 0, 1 1, 0 0))))";
  const { geometry } = parseWktGeometry(wkt);
  expect(geometry?.type).toBe("GeometryCollection");
  expect(formatWktGeometry(geometry)).toBe(wkt);
});
