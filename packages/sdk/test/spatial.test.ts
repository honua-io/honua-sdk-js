import { HonuaCapabilityNotSupportedError } from "@honua/sdk";
import { buffer, pointInPolygon } from "@honua/sdk/geometry";
import {
  type TurfModuleLike,
  convexHull,
  createSpatialEngine,
  lineLengthMeters,
  loadTurfSpatialEngine,
  nearestPoint,
  pointsWithinPolygon,
  simplifyGeometry,
  spatialJoinLocal,
} from "@honua/sdk/spatial";
import type { Feature, FeatureCollection, Geometry, LineString, MultiPolygon, Point, Polygon, Position } from "geojson";
import { expect, it, vi } from "vitest";

function squareRing(minX: number, minY: number, size: number): Position[] {
  const maxX = minX + size;
  const maxY = minY + size;
  return [
    [minX, minY],
    [maxX, minY],
    [maxX, maxY],
    [minX, maxY],
    [minX, minY],
  ];
}

const UNIT_SQUARE: Polygon = { type: "Polygon", coordinates: [squareRing(0, 0, 1)] };

function ptFeature<P extends Record<string, unknown>>(lng: number, lat: number, properties: P): Feature<Point, P> {
  return { type: "Feature", geometry: { type: "Point", coordinates: [lng, lat] }, properties };
}

function polyFeature(minX: number, minY: number, size: number): Feature<Polygon> {
  return {
    type: "Feature",
    geometry: { type: "Polygon", coordinates: [squareRing(minX, minY, size)] },
    properties: {},
  };
}

function lineGeom(coords: Position[]): LineString {
  return { type: "LineString", coordinates: coords };
}

const UNIT_LINE = lineGeom([
  [0, 0],
  [1, 0],
]);

function createMockTurfV7(p1: Feature<Polygon>, p2: Feature<Polygon>, merged: Feature<Polygon>) {
  const snapped = ptFeature(0.5, 0, { dist: 0.1 });
  const turf: TurfModuleLike = {
    buffer: vi.fn((feat, radiusKm, opts) => ({ ...merged, properties: { radiusKm, opts, src: feat.type } })),
    union: vi.fn((fc) => ({ ...merged, properties: { count: fc.features.length } })),
    intersect: vi.fn((fc) => ({ ...p1, properties: { v7: fc.type === "FeatureCollection" } })),
    difference: vi.fn((fc) => ({ ...p2, properties: { count: fc.features.length } })),
    dissolve: vi.fn((fc, opts) => ({
      type: "FeatureCollection",
      features: [{ ...merged, properties: { ...opts, n: fc.features.length } }],
    })),
    voronoi: vi.fn((fc, opts) => ({
      type: "FeatureCollection",
      features: [{ ...p1, properties: { n: fc.features.length, bbox: opts?.bbox } }],
    })),
    nearestPointOnLine: vi.fn(() => snapped),
  };
  return { turf, snapped };
}

it("computes geodesic lineLengthMeters across LineString, MultiLineString, Polygon, MultiPolygon, and Point", () => {
  expect(lineLengthMeters(UNIT_LINE)).toBeGreaterThan(110_000);
  expect(lineLengthMeters(UNIT_LINE)).toBeLessThan(112_000);

  const multi = { type: "MultiLineString" as const, coordinates: [UNIT_LINE.coordinates, UNIT_LINE.coordinates] };
  expect(lineLengthMeters(multi)).toBeCloseTo(lineLengthMeters(UNIT_LINE) * 2, 3);

  const polyWithHole: Polygon = { type: "Polygon", coordinates: [squareRing(0, 0, 1), squareRing(0.25, 0.25, 0.5)] };
  const outerOnly = lineLengthMeters(UNIT_SQUARE);
  expect(lineLengthMeters(polyWithHole)).toBeGreaterThan(outerOnly * 1.4);

  const mp: MultiPolygon = { type: "MultiPolygon", coordinates: [UNIT_SQUARE.coordinates, UNIT_SQUARE.coordinates] };
  expect(lineLengthMeters(mp)).toBeCloseTo(outerOnly * 2, 3);
  expect(lineLengthMeters({ type: "Point", coordinates: [0, 0] })).toBe(0);
  expect(lineLengthMeters(null)).toBe(0);
});

it("computes Andrew monotone-chain convexHull and handles degenerate inputs", () => {
  const pts = [
    ptFeature(0, 0, {}),
    ptFeature(2, 0, {}),
    ptFeature(2, 2, {}),
    ptFeature(0, 2, {}),
    ptFeature(1, 1, {}),
    ptFeature(1, 0.5, {}),
  ];
  const hull = convexHull(pts);
  expect(hull?.type).toBe("Polygon");
  expect(hull?.coordinates[0]).toHaveLength(5);
  expect(hull?.coordinates[0][0]).toEqual(hull?.coordinates[0][4]);

  const fc: FeatureCollection = { type: "FeatureCollection", features: pts };
  expect(convexHull(fc)?.coordinates[0]).toHaveLength(5);
  expect(convexHull(pts.map((f) => f.geometry))?.coordinates[0]).toHaveLength(5);
  expect(convexHull([ptFeature(0, 0, {}), ptFeature(1, 1, {})])).toBeNull();
  expect(convexHull([ptFeature(0, 0, {}), ptFeature(1, 1, {}), ptFeature(2, 2, {})])).toBeNull();
});

it("simplifies lines and polygons with Douglas-Peucker while keeping valid closed rings", () => {
  const pts: Position[] = [0, 0.5, 1, 1.5, 2].map((x, i) => [x, i % 2 === 1 ? 0.001 : 0]);
  const simpLine = simplifyGeometry(lineGeom(pts), 0.01);
  expect(simpLine.coordinates).toEqual([
    [0, 0],
    [2, 0],
  ]);
  expect(simplifyGeometry(lineGeom(pts), 0).coordinates).toHaveLength(5);

  const base = squareRing(0, 0, 1);
  const denseRing = base.flatMap((p, i) =>
    i < base.length - 1 ? [p, [(p[0] + base[i + 1][0]) / 2, (p[1] + base[i + 1][1]) / 2]] : [p],
  );
  const denseSquare: Polygon = { type: "Polygon", coordinates: [denseRing] };
  const simpPoly = simplifyGeometry(denseSquare, 0.01);
  expect(simpPoly.coordinates[0]).toHaveLength(5);
  expect(simpPoly.coordinates[0][0]).toEqual(simpPoly.coordinates[0][4]);

  const hugeTolPoly = simplifyGeometry(denseSquare, 100);
  expect(hugeTolPoly.coordinates[0].length).toBeGreaterThanOrEqual(4);
  expect(hugeTolPoly.coordinates[0][0]).toEqual(hugeTolPoly.coordinates[0].at(-1));
});

it("finds nearestPoint over point and polygon centroid candidates", () => {
  const candidates: Feature[] = [
    ptFeature(-156.5, 20.9, { name: "far" }),
    polyFeature(-156.46, 20.87, 0.02),
    ptFeature(-156.4, 20.8, { name: "mid" }),
  ];
  const hit = nearestPoint([-156.45, 20.88], candidates);
  expect(hit).not.toBeNull();
  expect(hit?.index).toBe(1);
  expect(hit?.distanceMeters).toBeLessThan(500);
  expect(nearestPoint([0, 0], [])).toBeNull();
});

it("filters pointsWithinPolygon with bbox pruning, holes, and MultiPolygon masks", () => {
  const pts = [
    ptFeature(0.1, 0.1, { id: "in-outer" }),
    ptFeature(0.5, 0.5, { id: "in-hole" }),
    ptFeature(5, 5, { id: "out-bbox" }),
    ptFeature(2.5, 2.5, { id: "in-second" }),
  ];
  const maskWithHole: Polygon = { type: "Polygon", coordinates: [squareRing(0, 0, 1), squareRing(0.3, 0.3, 0.4)] };
  expect(pointsWithinPolygon(pts, maskWithHole).map((f) => f.properties.id)).toEqual(["in-outer"]);

  const multiMask: MultiPolygon = {
    type: "MultiPolygon",
    coordinates: [maskWithHole.coordinates, polyFeature(2, 2, 1).geometry.coordinates],
  };
  expect(pointsWithinPolygon(pts, multiMask).map((f) => f.properties.id)).toEqual(["in-outer", "in-second"]);
});

it("runs spatialJoinLocal with intersects and numeric aggregations", () => {
  const zones = [
    { ...polyFeature(0, 0, 1), properties: { zone: "A" } },
    { ...polyFeature(5, 5, 1), properties: { zone: "B" } },
  ];
  const readings = [
    ptFeature(0.2, 0.2, { val: 10 }),
    ptFeature(0.8, 0.8, { val: 30 }),
    ptFeature(5.5, 5.5, { val: 50 }),
  ];
  const joined = spatialJoinLocal(zones, readings, {
    predicate: "intersects",
    countField: "hits",
    aggregations: [
      { field: "val", stat: "sum" },
      { field: "val", stat: "avg", as: "mean_val" },
      { field: "val", stat: "min" },
      { field: "val", stat: "max" },
    ],
  });
  expect(joined[0].properties).toMatchObject({
    zone: "A",
    hits: 2,
    sum_val: 40,
    mean_val: 20,
    min_val: 10,
    max_val: 30,
  });
  expect(joined[1].properties).toMatchObject({ zone: "B", hits: 1, sum_val: 50, mean_val: 50 });
});

it("runs spatialJoinLocal with within, nearest, and maxDistanceMeters predicates", () => {
  const zones = [{ ...polyFeature(0, 0, 1), properties: { zone: "A" } }];
  const readings = [ptFeature(0.2, 0.2, { val: 10 }), ptFeature(5.5, 5.5, { val: 50 })];
  const withinJoined = spatialJoinLocal([ptFeature(0.5, 0.5, { id: "p1" })], zones, { predicate: "within" });
  expect(withinJoined[0].properties.join_count).toBe(1);

  const nearHit = spatialJoinLocal([ptFeature(0.21, 0.2, { id: "near" })], readings, {
    predicate: "nearest",
    aggregations: [{ field: "val", stat: "avg" }],
  });
  expect(nearHit[0].properties).toMatchObject({ join_count: 1, avg_val: 10 });

  const nearMiss = spatialJoinLocal([ptFeature(10, 10, { id: "far" })], readings, {
    predicate: "nearest",
    maxDistanceMeters: 500,
    aggregations: [{ field: "val", stat: "avg" }],
  });
  expect(nearMiss[0].properties).toMatchObject({ join_count: 0, avg_val: null });
});

it("computes spatialJoinLocal min and max across large match sets without stack overflow", () => {
  const target = [{ ...polyFeature(0, 0, 1), properties: { zone: "bulk" } }];
  const bulkCount = 150_000;
  const points: Feature<Point, { val: number }>[] = new Array(bulkCount);
  for (let i = 0; i < bulkCount; i += 1) {
    points[i] = ptFeature(0.5, 0.5, { val: i - 500 });
  }
  const joined = spatialJoinLocal(target, points, {
    aggregations: [
      { field: "val", stat: "min" },
      { field: "val", stat: "max" },
    ],
  });
  expect(joined[0].properties).toMatchObject({
    join_count: bulkCount,
    min_val: -500,
    max_val: bulkCount - 501,
  });
});

// The buffer of a line or an area is its convex hull.
it.fails.each<Geometry>([
  {
    type: "LineString",
    coordinates: [
      [0, 1],
      [0, 0],
      [1, 0],
    ],
  },
  {
    type: "Polygon",
    coordinates: [
      [
        [0, 0],
        [1, 0],
        [1, 0.1],
        [0.1, 0.1],
        [0.1, 1],
        [0, 1],
        [0, 0],
      ],
    ],
  },
])("leaves the corner of a bent $type out of its 1 km buffer (#3092)", (geometry) => {
  const isTooWide = () => pointInPolygon([0.45, 0.45], buffer(geometry, 1_000).coordinates);
  try {
    expect(isTooWide()).toBe(false);
  } catch (error) {
    // Without the geometry package there is no buffer, which is right as well.
    expect(error).toBeInstanceOf(HonuaCapabilityNotSupportedError);
  }
});

it("falls back to pure-TS ops without Turf and throws HonuaCapabilityNotSupportedError for Turf-only ops", async () => {
  vi.doMock("@turf/turf", () => Promise.reject(new Error("The optional package is not installed")));
  const engine = createSpatialEngine();
  const buffered = engine.buffer({ type: "Point", coordinates: [-156.45, 20.88] }, { radiusMeters: 500, steps: 24 });
  expect(buffered.geometry.type).toBe("Polygon");
  expect(engine.simplify(UNIT_SQUARE, { tolerance: 0.01 }).coordinates[0].length).toBeGreaterThanOrEqual(4);
  expect(engine.convexHull([ptFeature(0, 0, {}), ptFeature(1, 0, {}), ptFeature(0, 1, {})])?.type).toBe("Polygon");

  const [p1, p2] = [polyFeature(0, 0, 1), polyFeature(0.5, 0, 1)];
  expect(() => engine.union([p1, p2])).toThrow(HonuaCapabilityNotSupportedError);
  expect(() => engine.intersection(p1, p2)).toThrow(HonuaCapabilityNotSupportedError);
  expect(() => engine.difference(p1, p2)).toThrow(HonuaCapabilityNotSupportedError);
  expect(() => engine.dissolve([p1])).toThrow(HonuaCapabilityNotSupportedError);
  expect(() => engine.voronoi([ptFeature(0, 0, {})])).toThrow(HonuaCapabilityNotSupportedError);
  expect(() => engine.nearestPointOnLine(UNIT_LINE, [0.5, 0.1])).toThrow(HonuaCapabilityNotSupportedError);

  const fallbackEngine = await loadTurfSpatialEngine({ fallback: true });
  expect(fallbackEngine.lineLengthMeters(UNIT_LINE)).toBeGreaterThan(100_000);
  await expect(loadTurfSpatialEngine()).rejects.toBeInstanceOf(HonuaCapabilityNotSupportedError);
  vi.doUnmock("@turf/turf");
});

it("delegates Turf v7 FeatureCollection signatures plus buffer, dissolve, voronoi, and nearestPointOnLine", async () => {
  const [p1, p2, merged] = [polyFeature(0, 0, 1), polyFeature(0.5, 0, 1), polyFeature(0, 0, 1.5)];
  const { turf, snapped } = createMockTurfV7(p1, p2, merged);
  const engine = await loadTurfSpatialEngine({ turf });
  expect(engine.buffer(p1, { radiusMeters: 250, steps: 16 }).properties).toMatchObject({
    radiusKm: 0.25,
    opts: { units: "kilometers", steps: 4 },
  });
  expect(engine.union([p1, p2])?.properties).toEqual({ count: 2 });
  expect(engine.intersection(p1, p2)?.properties).toEqual({ v7: true });
  expect(engine.difference(p1, p2)?.properties).toEqual({ count: 2 });
  expect(engine.dissolve([p1, p2], { propertyName: "zone" }).features[0].properties).toEqual({
    propertyName: "zone",
    n: 2,
  });
  expect(engine.voronoi([ptFeature(0, 0, {})], { bbox: [0, 0, 1, 1] }).features[0].properties).toEqual({
    n: 1,
    bbox: [0, 0, 1, 1],
  });
  expect(engine.nearestPointOnLine(UNIT_LINE, [0.5, 0.1])).toEqual(snapped);
});

it("supports Turf v6 two-argument signatures and folds union across multiple polygons", () => {
  const [p1, p2, p3] = [polyFeature(0, 0, 1), polyFeature(0.5, 0, 1), polyFeature(1, 0, 1)];
  const unionV6 = vi.fn((a: Feature<Polygon>, b: Feature<Polygon>) => ({
    ...a,
    properties: { folds: Number(a.properties?.folds ?? 0) + 1, lastB: b.geometry.type },
  }));
  const intersectV6 = vi.fn((a: Feature<Polygon>, b: Feature<Polygon>) => ({
    ...a,
    properties: { v6: a.type === "Feature" && b.type === "Feature" },
  }));
  const differenceV6 = vi.fn((a: Feature<Polygon>, b: Feature<Polygon>) => ({
    ...a,
    properties: { diffV6: Boolean(a && b) },
  }));

  const engine = createSpatialEngine({ turf: { union: unionV6, intersect: intersectV6, difference: differenceV6 } });
  expect(engine.union([p1, p2, p3])?.properties).toEqual({ folds: 2, lastB: "Polygon" });
  expect(unionV6).toHaveBeenCalledTimes(2);
  expect(engine.intersection(p1, p2)?.properties).toEqual({ v6: true });
  expect(engine.difference(p1, p2)?.properties).toEqual({ diffV6: true });
});

it("delegates simplify, convexHull, and pointsWithinPolygon to Turf and handles variadic Turf wrappers", () => {
  const [p1, p2] = [polyFeature(0, 0, 1), polyFeature(0.5, 0, 1)];
  const simplified = lineGeom([
    [0, 0],
    [1, 1],
  ]);
  const variadicIntersect = (...args: unknown[]) => {
    if (args.length < 2) throw new Error("poly2 required");
    return { ...p1, properties: { viaFallbackV6: true } };
  };
  const engine = createSpatialEngine({
    turf: {
      simplify: vi.fn(() => ({ type: "Feature", geometry: simplified, properties: {} })),
      convex: vi.fn(() => polyFeature(0, 0, 2)),
      pointsWithinPolygon: vi.fn((pts) => ({ type: "FeatureCollection", features: pts.features.slice(0, 1) })),
      intersect: variadicIntersect,
    },
  });
  expect(
    engine.simplify(
      lineGeom([
        [0, 0],
        [0.5, 0.5],
        [1, 1],
      ]),
      { tolerance: 0.1 },
    ),
  ).toEqual(simplified);
  expect(engine.convexHull([p1])?.coordinates[0][2]).toEqual([2, 2]);
  expect(
    engine.pointsWithinPolygon([ptFeature(0.2, 0.2, { id: "a" }), ptFeature(0.8, 0.8, { id: "b" })], p1),
  ).toHaveLength(1);
  expect(engine.intersection(p1, p2)?.properties).toEqual({ viaFallbackV6: true });
});

it("joins whole numbers above 2^53 without rounding them", () => {
  const at = (visitors: unknown): Feature => ({
    type: "Feature",
    geometry: { type: "Point", coordinates: [0, 0] },
    properties: { visitors },
  });
  const statistics = (["sum", "min", "max", "avg"] as const).map((stat) => ({ field: "visitors", stat, as: stat }));
  const [joined] = spatialJoinLocal([at(null)], [at("9007199254740993"), at("9007199254740995"), at(2n)], {
    aggregations: statistics,
  });
  expect(joined.properties).toMatchObject({
    sum: "18014398509481990",
    min: 2,
    max: "9007199254740995",
    avg: 18014398509481990 / 3,
  });
  const [atTheLimit] = spatialJoinLocal([at(null)], [at(2 ** 53), at(1)], { aggregations: statistics });
  expect(atTheLimit.properties).toMatchObject({ sum: "9007199254740993" });
  const [lowest] = spatialJoinLocal([at(null)], [at(-(2 ** 63)), at(1)], { aggregations: statistics });
  expect(lowest.properties).toMatchObject({ sum: "-9223372036854775807" });
});
