import { computeGeometryCentroid } from "@honua/sdk/geometry";
import { nearestPoint } from "@honua/sdk/spatial";
import type { Geometry, Position } from "geojson";
import { expect, it } from "vitest";

const SQUARE: Position[] = [
  [0, 0],
  [10, 0],
  [10, 10],
  [0, 10],
  [0, 0],
];
/** The same square with many corners on its left side. */
const DENSE_SQUARE: Position[] = [
  [0, 0],
  [10, 0],
  [10, 10],
  ...Array.from({ length: 50 }, (_, index): Position => [0, 10 - index * 0.2]),
  [0, 0],
];
const HOLE: Position[] = [
  [6, 2],
  [6, 8],
  [9, 8],
  [9, 2],
  [6, 2],
];
/** A ring that crosses itself, so its two halves cancel each other out. */
const BOW_TIE: Position[] = [
  [20, 0],
  [30, 10],
  [30, 0],
  [20, 10],
  [20, 0],
];
const FAR_SQUARE = SQUARE.map(([x, y]) => [x / 10 + 100, y / 10]);

it.each<[string, Geometry, Position]>([
  ["a square", { type: "Polygon", coordinates: [SQUARE] }, [5, 5]],
  [
    "a square that starts elsewhere",
    { type: "Polygon", coordinates: [[...SQUARE.slice(2), ...SQUARE.slice(1, 3)]] },
    [5, 5],
  ],
  ["a square with many corners on one side", { type: "Polygon", coordinates: [DENSE_SQUARE] }, [5, 5]],
  ["a square with a hole", { type: "Polygon", coordinates: [SQUARE, HOLE] }, [(500 - 7.5 * 18) / 82, 5]],
  [
    "a large and a small square",
    { type: "MultiPolygon", coordinates: [[SQUARE], [FAR_SQUARE]] },
    [(100 * 5 + 100.5) / 101, (100 * 5 + 0.5) / 101],
  ],
  ["a square beside a ring without area", { type: "MultiPolygon", coordinates: [[SQUARE], [BOW_TIE]] }, [5, 5]],
  [
    "a line with many corners at its start",
    {
      type: "LineString",
      coordinates: [
        [0, 0],
        [0.1, 0],
        [0.2, 0],
        [10, 0],
      ],
    },
    [5, 0],
  ],
  [
    "points",
    {
      type: "MultiPoint",
      coordinates: [
        [0, 0],
        [4, 2],
      ],
    },
    [2, 1],
  ],
  [
    "a square and a point",
    {
      type: "GeometryCollection",
      geometries: [
        { type: "Point", coordinates: [90, 0] },
        { type: "Polygon", coordinates: [SQUARE] },
      ],
    },
    [5, 5],
  ],
  [
    "a polygon without an area",
    {
      type: "Polygon",
      coordinates: [
        [
          [0, 0],
          [4, 0],
          [0, 0],
        ],
      ],
    },
    [2, 0],
  ],
])("the centroid of %s is its middle", (_name, geometry, middle) => {
  const [x, y] = computeGeometryCentroid(geometry)!;
  expect(x).toBeCloseTo(middle[0], 9);
  expect(y).toBeCloseTo(middle[1], 9);
});

it("the centroid decides which feature is nearest", () => {
  const shape = { type: "Feature" as const, geometry: { type: "Polygon" as const, coordinates: [DENSE_SQUARE] } };
  const point = { type: "Feature" as const, geometry: { type: "Point" as const, coordinates: [7, 5] } };
  const candidates = [
    { ...point, properties: { name: "point" } },
    { ...shape, properties: { name: "square" } },
  ];
  expect(nearestPoint([5, 5], candidates)?.feature.properties.name).toBe("square");
});

it("the centroid of nothing is null", () => {
  expect(computeGeometryCentroid(null)).toBeNull();
  expect(computeGeometryCentroid({ type: "MultiPoint", coordinates: [] })).toBeNull();
});

it("the centroid keeps its digits for a small area at long coordinates", () => {
  const small = SQUARE.map(([x, y]) => [150 + x * 1e-6, -33 + y * 1e-6]);
  const [x, y] = computeGeometryCentroid({ type: "Polygon", coordinates: [small] })!;
  expect(x).toBeCloseTo(150.000005, 9);
  expect(y).toBeCloseTo(-32.999995, 9);
});
