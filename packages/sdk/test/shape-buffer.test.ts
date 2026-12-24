import {
  buffer,
  bufferPoint,
  geodesicAreaSqMeters,
  haversineDistanceMeters,
  pointInPolygon,
} from "@honua/sdk/geometry";
import { createSpatialEngine, loadTurfSpatialEngine } from "@honua/sdk/spatial";
import type { Geometry, LineString, MultiPolygon, Polygon, Position } from "geojson";
import { afterEach, expect, it, vi } from "vitest";
import * as filter from "../src/filter.js";
import { withoutCrossings } from "../src/spatial/self-crossing.js";

const RADIUS = 1000;

const elbow = (west: number, south: number, [long, wide]: readonly [number, number]): Polygon => ({
  type: "Polygon",
  coordinates: [
    [
      [west, south],
      [west + long, south],
      [west + long, south + wide],
      [west + wide, south + wide],
      [west + wide, south + long],
      [west, south + long],
      [west, south],
    ],
  ],
});

const square = (west: number, south: number, size: number): Position[] => [
  [west, south],
  [west + size, south],
  [west + size, south + size],
  [west, south + size],
  [west, south],
];

const ringsOf = (shape: Polygon | MultiPolygon): Position[][] =>
  shape.type === "Polygon" ? shape.coordinates : shape.coordinates.flat();

const toVector = ([longitude, latitude]: Position) => {
  const [lambda, phi] = [longitude, latitude].map((degrees) => (degrees * Math.PI) / 180);
  return [Math.cos(phi) * Math.cos(lambda), Math.cos(phi) * Math.sin(lambda), Math.sin(phi)];
};

/** Places on the shortest line between two positions, at most so many metres apart. */
function placesAlong(from: Position, to: Position, spacing: number): Position[] {
  const [a, b] = [toVector(from), toVector(to)];
  const steps = Math.ceil(haversineDistanceMeters(from, to) / spacing);
  return Array.from({ length: steps + 1 }, (_, step) => {
    const [x, y, z] = a.map((value, axis) => value + ((b[axis] - value) * step) / steps);
    return [(Math.atan2(y, x) * 180) / Math.PI, (Math.atan2(z, Math.hypot(x, y)) * 180) / Math.PI];
  });
}

const placesOn = (line: readonly Position[], spacing: number) =>
  line.slice(1).flatMap((to, index) => placesAlong(line[index], to, spacing));

function expectAtDistance(result: Polygon | MultiPolygon, line: readonly Position[], radius: number): void {
  const inputPlaces = placesOn(line, 40);
  for (const place of ringsOf(result).flatMap((ring) => placesOn(ring, 500))) {
    const distance = Math.min(...inputPlaces.map((input) => haversineDistanceMeters(input, place)));
    expect(distance).toBeLessThan(radius * 1.01);
    expect(distance).toBeGreaterThan(radius * 0.99);
  }
}

/** Numbers between 0 and 1 that are the same in every run. */
function randomNumbers(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2 ** 31;
    return state / 2 ** 31;
  };
}

afterEach(() => {
  vi.doUnmock("@turf/turf");
  vi.resetModules();
  vi.restoreAllMocks();
});

it("keeps the whole edge of the buffer of random elbows at the distance", async () => {
  const random = randomNumbers(1);
  for (let round = 0; round < 25; round += 1) {
    const size = [0.03 + random() * 0.05, 0.002 + random() * 0.02] as const;
    const shape = elbow(random() * 300 - 150, random() * 120 - 60, size);
    const radius = 100 + random() * 1500;
    expectAtDistance(await buffer(shape, radius), shape.coordinates[0], radius);
  }
});

it("keeps the whole edge of the buffer of random bent lines at the distance", async () => {
  const random = randomNumbers(2);
  for (let round = 0; round < 25; round += 1) {
    const [west, south] = [random() * 300 - 150, random() * 120 - 60];
    const coordinates = Array.from({ length: 5 }, () => [west + random() * 0.08, south + random() * 0.08]);
    const radius = 100 + random() * 1500;
    expectAtDistance(await buffer({ type: "LineString", coordinates }, radius), coordinates, radius);
  }
});

const shapesAt = (latitude: number): Record<string, Geometry> => ({
  elbow: elbow(-157, latitude, [0.1, 0.02]),
  ring: {
    type: "Polygon",
    coordinates: [square(-157, latitude, 0.1), square(-156.98, latitude + 0.02, 0.06)],
  },
  path: {
    type: "LineString",
    coordinates: [
      [-157, latitude],
      [-156.9, latitude],
      [-156.95, latitude + 0.08],
    ],
  },
  islands: {
    type: "MultiPolygon",
    coordinates: [
      [square(-157, latitude, 0.05)],
      [
        [
          [-156.94, latitude],
          [-156.9, latitude],
          [-156.9, latitude + 0.05],
          [-156.94, latitude + 0.05],
          [-156.94, latitude],
        ],
      ],
    ],
  },
});

/** Square metres of `ST_Area(ST_Buffer(shape::geography, 1000))` in PostGIS 3.4. */
const REFERENCE_AREAS = [
  { latitude: 0, elbow: 91_581_286, ring: 148_888_538, path: 45_525_145, islands: 97_849_858 },
  { latitude: 21, elbow: 87_258_460, ring: 141_447_914, path: 43_745_085, islands: 92_419_591 },
  { latitude: 60, elbow: 58_704_512, ring: 92_342_908, path: 32_537_612, islands: 56_463_656 },
];

it.each(REFERENCE_AREAS)("covers the area that the database computes at latitude $latitude", async (row) => {
  const { latitude, ...areas } = row;
  const shapes = shapesAt(latitude);
  for (const [name, expected] of Object.entries(areas)) {
    const area = geodesicAreaSqMeters(await buffer(shapes[name], RADIUS));
    expect(Math.abs(area / expected - 1), name).toBeLessThan(0.01);
  }
});

it("keeps the hole of a ring and the gap between far parts", async () => {
  const { ring } = shapesAt(21);
  const around = await buffer(ring, RADIUS);
  expect(around.type).toBe("Polygon");
  expect(around.coordinates).toHaveLength(2);
  expect(pointInPolygon([-156.95, 21.05], around.coordinates as Position[][])).toBe(false);

  const points: Geometry = {
    type: "MultiPoint",
    coordinates: [
      [-157, 21],
      [-156.9, 21],
    ],
  };
  const circles = await buffer(points, RADIUS);
  expect(circles.type).toBe("MultiPolygon");
  expect(circles.coordinates).toHaveLength(2);
});

it("joins the buffers of the parts of a collection", async () => {
  const line: LineString = {
    type: "LineString",
    coordinates: [
      [-157, 21],
      [-156.99, 21],
    ],
  };
  const collection: Geometry = {
    type: "GeometryCollection",
    geometries: [line, { type: "Point", coordinates: [-156.99, 21] }],
  };
  const engine = await loadTurfSpatialEngine();
  const input = { type: "Feature", geometry: collection, properties: { name: "pier" } } as const;
  const joined = engine.buffer(input, { radiusMeters: RADIUS });
  expect(joined).toMatchObject({ type: "Feature", properties: { name: "pier" }, geometry: { type: "Polygon" } });
  const alone = geodesicAreaSqMeters(await buffer(line, RADIUS));
  expect(geodesicAreaSqMeters(joined.geometry) / alone).toBeCloseTo(1, 2);
});

it("ignores the empty positions of a multipoint", async () => {
  const pair = { type: "MultiPoint", coordinates: [[], [-157, 21]] } as const;
  const alone: Geometry = { type: "MultiPoint", coordinates: [[-157, 21]] };
  expect(await buffer(pair as unknown as Geometry, RADIUS)).toEqual(await buffer(alone, RADIUS));
});

it("ignores the empty members of a collection", async () => {
  const point: Geometry = { type: "Point", coordinates: [-157, 21] };
  const empty: Geometry = { type: "LineString", coordinates: [] };
  const mixed: Geometry = { type: "GeometryCollection", geometries: [empty, point] };
  const area = geodesicAreaSqMeters(await buffer(mixed, RADIUS));
  expect(area / geodesicAreaSqMeters(await buffer(point, RADIUS))).toBeCloseTo(1, 2);
});

it("gives an empty polygon when nothing is left", async () => {
  const inward = await buffer(elbow(-157, 21, [0.01, 0.001]), -RADIUS);
  expect(inward).toEqual({ type: "Polygon", coordinates: [] });
  expect(await buffer({ type: "LineString", coordinates: [] }, RADIUS)).toEqual(inward);
  expect(await buffer({ type: "Point", coordinates: [] }, RADIUS)).toEqual(inward);
  expect(await buffer({ type: "Point", coordinates: [-157, 21] }, -RADIUS)).toEqual(inward);
});

it("gives a circle of the number of steps with and without the package", async () => {
  const point: Geometry = { type: "Point", coordinates: [-157, 21] };
  const options = { radiusMeters: RADIUS, steps: 24 };
  for (const engine of [createSpatialEngine(), await loadTurfSpatialEngine()]) {
    expect(engine.buffer(point, options).geometry.coordinates[0]).toHaveLength(25);
  }
  const pair: Geometry = { type: "MultiPoint", coordinates: [point.coordinates, [-156, 21]] };
  expect(ringsOf(await buffer(pair, RADIUS, 24)).map((ring) => ring.length)).toEqual([25, 25]);
});

it.each([
  ["reaches the date line", 179.98, 0.015],
  ["crosses the date line", 179.9, 0.2],
  ["reaches the date line from the east", -179.995, 0.015],
])("measures a shape that %s like the same shape elsewhere", async (_what, west, size) => {
  const shapeAt = (longitude: number): Polygon => ({ type: "Polygon", coordinates: [square(longitude, -17, size)] });
  const there = await buffer(shapeAt(west), 2 * RADIUS);
  const here = await buffer(shapeAt(10), 2 * RADIUS);
  expect(geodesicAreaSqMeters(there) / geodesicAreaSqMeters(here)).toBeCloseTo(1, 6);
  expect(pointInPolygon([0, -17 + size / 2], there.coordinates as Position[][])).toBe(false);
});

it.each([
  ["on both sides of the date line", [-179, 86], [179, 86.1]],
  ["next to a pole", [10, 89.99], [11, 89.995]],
])("refuses a shape %s, which has no outline on a flat map", async (_what, from, to) => {
  const line: Geometry = { type: "LineString", coordinates: [from, to] };
  await expect(buffer(line, 2 * RADIUS)).rejects.toMatchObject({ code: "honua.capability.unsupported" });
});

it("ignores the empty parts of a shape", async () => {
  const path = [
    [-157, 21],
    [-156.9, 21],
  ];
  const area = [square(-157, 21, 0.1)];
  const alone = {
    lines: { type: "MultiLineString", coordinates: [path] },
    areas: { type: "MultiPolygon", coordinates: [area] },
  };
  const mixed = {
    lines: { type: "MultiLineString", coordinates: [[], path] },
    areas: { type: "MultiPolygon", coordinates: [[], [[]], area] },
  };
  for (const kind of ["lines", "areas"] as const) {
    expect(await buffer(mixed[kind] as Geometry, RADIUS)).toEqual(await buffer(alone[kind] as Geometry, RADIUS));
  }
});

it("names the package to install when it is missing, and still buffers a point", async () => {
  vi.doMock("@turf/turf", () => Promise.reject(new Error("The optional package is not installed")));
  const shape = elbow(-157, 21, [0.1, 0.02]);
  await expect(buffer(shape, RADIUS)).rejects.toMatchObject({
    code: "honua.capability.unsupported",
    message: expect.stringContaining("npm install @turf/turf"),
  });
  expect(() => createSpatialEngine().buffer(shape, { radiusMeters: RADIUS })).toThrow("@turf/turf");
  expect((await buffer({ type: "Point", coordinates: [-157, 21] }, RADIUS)).type).toBe("Polygon");
});

it("refuses a shape too large to measure in one projection, and a distance that is no number", async () => {
  const acrossTheOcean: Geometry = {
    type: "LineString",
    coordinates: [
      [-157, 21],
      [-118, 34],
    ],
  };
  const acrossTheDateLine: Geometry = {
    type: "LineString",
    coordinates: [
      [179.9, 0],
      [-179.9, 0],
    ],
  };
  for (const shape of [acrossTheOcean, acrossTheDateLine]) {
    await expect(buffer(shape, RADIUS)).rejects.toMatchObject({ code: "honua.capability.unsupported" });
  }
  await expect(buffer(elbow(-160, 0, [40, 30]), -RADIUS * 1000)).rejects.toMatchObject({
    code: "honua.capability.unsupported",
  });
  await expect(buffer({ type: "Point", coordinates: [-157, 21] }, Number.NaN)).rejects.toThrow("radiusMeters");
  await expect(buffer(acrossTheOcean, Number.NaN)).rejects.toThrow("radiusMeters");
});

it.each([
  ["the north pole", [10, 89.99]],
  ["the south pole", [-179, -89.99]],
  ["the north pole itself", [0, 90]],
])("refuses the circle of a point when it goes around %s", async (_what, coordinates) => {
  const refused = { code: "honua.capability.unsupported", message: expect.stringContaining("around a pole") };
  await expect(buffer({ type: "Point", coordinates }, 2 * RADIUS)).rejects.toMatchObject(refused);
  expect(() => bufferPoint(coordinates, 2 * RADIUS)).toThrow(expect.objectContaining(refused));
  await expect(buffer({ type: "MultiPoint", coordinates: [coordinates] }, 2 * RADIUS)).rejects.toMatchObject(refused);
});

it("refuses a collection of which one member goes around a pole", async () => {
  const geometries: Geometry[] = [0, 20].map((longitude) => ({
    type: "Point",
    coordinates: [longitude, longitude ? 89 : 87],
  }));
  await expect(buffer({ type: "GeometryCollection", geometries }, 250 * RADIUS)).rejects.toMatchObject({
    code: "honua.capability.unsupported",
    message: expect.stringContaining("around a pole"),
  });
});

it("keeps the circle of a point close to a pole at the distance", async () => {
  for (const latitude of [89.98, -89.98]) {
    const center = [170, latitude];
    const circle = await buffer({ type: "Point", coordinates: center }, RADIUS);
    for (const place of ringsOf(circle).flat())
      expect(haversineDistanceMeters(center, place) / RADIUS).toBeCloseTo(1, 6);
  }
});

const corner = [-157, 21];
const side = [-156.9, 21];
const top = [-156.9, 21.1];

it.each<[string, unknown, string]>([
  ["a line with one position", { type: "LineString", coordinates: [corner] }, "one position"],
  ["such a line among others", { type: "MultiLineString", coordinates: [[corner, side], [side]] }, "one position"],
  ["an open ring", { type: "Polygon", coordinates: [[corner, side, top, [-157, 21.1]]] }, "ring"],
  ["a ring without an inside", { type: "Polygon", coordinates: [[corner, side, corner]] }, "ring"],
  ["an open hole", { type: "MultiPolygon", coordinates: [[square(-157, 21, 0.1), [corner, side]]] }, "ring"],
  ["a longitude that is no number", { type: "LineString", coordinates: [corner, [Number.NaN, 21]] }, "[NaN,21]"],
  ["positions as text", { type: "LineString", coordinates: [corner, ["-156.9", "21"]] }, "position"],
  ["a latitude past the pole", { type: "Point", coordinates: [-157, 95] }, "[-157,95]"],
  ["a point without a number", { type: "Point", coordinates: [Number.NaN, 21] }, "[NaN,21]"],
  ["a point without coordinates", { type: "Point" }, "undefined is not a position"],
  ["positions that are nested too little", { type: "Polygon", coordinates: [corner, side, top, corner] }, "-157"],
  ["a missing position", { type: "MultiPoint", coordinates: [corner, null] }, "null"],
  ["an empty position in a line", { type: "LineString", coordinates: [[], corner] }, "[] is not a position"],
  ["empty ends of a ring", { type: "Polygon", coordinates: [[[], corner, side, []]] }, "[] is not a position"],
  ["a hole without a ring", { type: "Polygon", coordinates: [[], square(-157, 21, 0.1)] }, "hole"],
  ["an unknown type", { type: "Circle", coordinates: corner }, "Circle"],
  ["no shape", null, "null"],
  ["a collection with an invalid member", { type: "GeometryCollection", geometries: [null] }, "null"],
  ["a collection without members", { type: "GeometryCollection" }, "geometries"],
])("names what is wrong with %s", async (_what, shape, problem) => {
  await expect(buffer(shape as Geometry, RADIUS)).rejects.toMatchObject({
    code: "honua.validation",
    message: expect.stringContaining(problem),
  });
});

const crossing = (...ring: Position[]): Polygon => ({ type: "Polygon", coordinates: [[...ring, ring[0]]] });
const [west, middle, east] = [-157, -156.95, -156.9];
const lobe = (...ring: Position[]) => crossing([middle, 21.05], ...ring);
const LOBES = [lobe([west, 21], [west, 21.1]), lobe([east, 21], [east, 21.1])];

it.each<[string, Polygon]>([
  ["crosses itself", crossing([west, 21], [east, 21.1], [east, 21], [west, 21.1])],
  ["passes one of its corners twice", lobe([west, 21], [west, 21.1], [middle, 21.05], [east, 21], [east, 21.1])],
])("keeps both sides of a polygon that %s", async (_what, bowTie) => {
  const sides: MultiPolygon = { type: "MultiPolygon", coordinates: LOBES.map(({ coordinates }) => coordinates) };
  const collection: Geometry = { type: "GeometryCollection", geometries: [bowTie] };
  const parts: Geometry = { type: "MultiPolygon", coordinates: [bowTie.coordinates] };
  for (const radius of [RADIUS, -RADIUS / 4]) {
    const expected = geodesicAreaSqMeters(await buffer(sides, radius));
    for (const shape of [bowTie, parts, collection])
      expect(geodesicAreaSqMeters(await buffer(shape, radius)) / expected).toBeCloseTo(1, 2);
  }
  for (const [longitude] of [[west + 0.01], [east - 0.01]])
    expect(pointInPolygon([longitude, 21.05], [ringsOf(await buffer(bowTie, RADIUS))[0]])).toBe(true);
});

it("keeps the middle of a star, which its line goes around twice", async () => {
  const tips = [0, 2, 4, 1, 3].map((tip) => (tip * 2 * Math.PI) / 5);
  const star = crossing(...tips.map((turn) => [middle + 0.05 * Math.sin(turn), 21 + 0.05 * Math.cos(turn)]));
  expect((await buffer(star, RADIUS)).coordinates).toHaveLength(1);
});

it("refuses a polygon that crosses itself when the package cannot take it apart", async () => {
  const { buffer: turfBuffer } = await import("@turf/turf");
  const engine = createSpatialEngine({ turf: { buffer: turfBuffer } });
  const bowTie = crossing([west, 21], [east, 21.1], [east, 21], [west, 21.1]);
  expect(() => engine.buffer(bowTie, { radiusMeters: RADIUS })).toThrow("a polygon that crosses itself");
  expect(engine.buffer(elbow(-157, 21, [0.1, 0.02]), { radiusMeters: RADIUS }).geometry.type).toBe("Polygon");
});

it("buffers a side that a polygon follows out and back", async () => {
  const outline = square(5, 5, 0.1);
  const spur = [
    [5, 5.1],
    [5, 5.15],
    [5, 5.1],
  ];
  const withSpur: Polygon = { type: "Polygon", coordinates: [[...outline.slice(0, 3), ...spur, outline[0]]] };
  const areaOf = async (shape: Geometry) => geodesicAreaSqMeters(await buffer(shape, 100));
  const spurMeters = haversineDistanceMeters(spur[0], spur[1]);
  const added = (await areaOf(withSpur)) - (await areaOf({ type: "Polygon", coordinates: [outline] }));
  expect(added / (spurMeters * 200)).toBeCloseTo(1, 1);
});

/** Teeth from one side of a square almost to the other, which never cross. */
function comb(teeth: number, at: (long: number, across: number) => Position): Polygon {
  const step = 0.2 / teeth;
  const ring = Array.from({ length: teeth }, (_, n) => [
    at(0.01, n * step),
    at(0.2, n * step),
    at(0.2, (n + 0.5) * step),
    at(0.01, (n + 0.5) * step),
  ]).flat();
  return { type: "Polygon", coordinates: [[at(0, 0), ...ring, at(0, 0.2), at(0, 0)]] };
}

it.each<[string, (long: number, across: number) => Position]>([
  ["east", (long, across) => [long, across]],
  ["north", (long, across) => [across, long]],
])("compares few sides of a valid polygon with long teeth to the %s", (_direction, at) => {
  const compared = vi.spyOn(filter, "segmentsIntersect");
  const shape = comb(1000, at);
  expect(withoutCrossings(shape, () => null)).toBe(shape);
  expect(compared.mock.calls.length).toBeLessThan(20 * shape.coordinates[0].length);
});

it("shrinks a polygon that crosses itself, and nothing is left of its sides", async () => {
  const bow: Polygon = {
    type: "Polygon",
    coordinates: [
      [
        [5, 5],
        [5.1, 5.1],
        [5.1, 5],
        [5, 5.1],
        [5, 5],
      ],
    ],
  };
  const [shrunk, whole] = [await buffer(bow, -100), await buffer(bow, 100)].map(geodesicAreaSqMeters);
  const area = (haversineDistanceMeters([5, 5], [5.1, 5]) * haversineDistanceMeters([5, 5], [5, 5.1])) / 2;
  expect(shrunk).toBeGreaterThan(area * 0.8);
  expect(shrunk).toBeLessThan(area);
  expect(whole).toBeGreaterThan(area);
});
