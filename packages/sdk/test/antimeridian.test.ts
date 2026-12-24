import { createHonua } from "@honua/sdk";
import { clipFeaturesByLng } from "@honua/sdk/geometry";
import type { Feature, Geometry, Position } from "geojson";
import { describe, expect, it } from "vitest";

const placeAt = (id: string, coordinates: Position): Feature => ({
  type: "Feature",
  id,
  geometry: { type: "Point", coordinates },
  properties: {},
});
const PLACES = [placeAt("Suva", [178.4, -18.1]), placeAt("Apia", [-171.8, -13.8]), placeAt("Lima", [-77, -12])];

describe("a box over the antimeridian", () => {
  it.each([
    ["with its west side east of its east side", [170, -20, -170, -10]],
    ["that passes 180 degrees", [170, -20, 190, -10]],
    ["that passes -180 degrees", [-190, -20, -170, -10]],
  ] as const)("%s selects the rows on both sides", async (_name, [west, south, east, north]) => {
    const source = await createHonua().open({ id: "places", features: PLACES });
    const { features } = await source.query({ bbox: [west, south, east, north] });
    expect(features.map(({ id }) => id).sort()).toEqual(["Apia", "Suva"]);
  });
});

const clipped = (geometry: Geometry, side: "left" | "right") =>
  clipFeaturesByLng([{ type: "Feature", geometry, properties: {} }], 0, side).map((feature) => feature.geometry);

const zigzag: Geometry = {
  type: "LineString",
  coordinates: [
    [-2, 0],
    [2, 4],
    [2, 6],
    [-2, 10],
  ],
};

it("a swipe split cuts a line where it crosses the divider", () => {
  expect(clipped(zigzag, "left")).toEqual([
    {
      type: "MultiLineString",
      coordinates: [
        [
          [-2, 0],
          [0, 2],
        ],
        [
          [0, 8],
          [-2, 10],
        ],
      ],
    },
  ]);
  expect(clipped(zigzag, "right")).toEqual([
    {
      type: "LineString",
      coordinates: [
        [0, 2],
        [2, 4],
        [2, 6],
        [0, 8],
      ],
    },
  ]);
});

it("a swipe split keeps the part of a line with one corner on each side", () => {
  const coordinates = [
    [-1, 0],
    [1, 0],
  ];
  expect(clipped({ type: "LineString", coordinates }, "left")).toEqual([
    {
      type: "LineString",
      coordinates: [
        [-1, 0],
        [0, 0],
      ],
    },
  ]);
});

it("a swipe split cuts shapes with many parts, and shows each point on one side", () => {
  const coordinates = [
    [-1, 0],
    [0, 0],
    [1, 0],
  ];
  const points: Geometry = { type: "MultiPoint", coordinates };
  const lines: Geometry = {
    type: "MultiLineString",
    coordinates: [coordinates.slice(0, 2), [...coordinates.slice(2), [2, 0]]],
  };
  const collection: Geometry = { type: "GeometryCollection", geometries: [points, lines] };
  const left = [
    { type: "MultiPoint", coordinates: coordinates.slice(0, 2) },
    { type: "LineString", coordinates: coordinates.slice(0, 2) },
  ];
  const right = [
    { type: "MultiPoint", coordinates: coordinates.slice(2) },
    {
      type: "LineString",
      coordinates: [
        [1, 0],
        [2, 0],
      ],
    },
  ];
  expect([points, lines].flatMap((geometry) => clipped(geometry, "left"))).toEqual(left);
  expect([points, lines].flatMap((geometry) => clipped(geometry, "right"))).toEqual(right);
  expect(clipped(collection, "right")).toEqual([{ type: "GeometryCollection", geometries: right }]);
});
