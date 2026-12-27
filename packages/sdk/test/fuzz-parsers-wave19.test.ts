import { HonuaCapabilityNotSupportedError, HonuaValidationError } from "@honua/sdk";
import type { BBox, Feature, Geometry, Position } from "geojson";
import { describe, expect, it } from "vitest";
import { cellValue } from "../src/cell-value.js";
import { decimalValue, joinParts } from "../src/decimal-value.js";
import { fesFilter } from "../src/fes-filter.js";
import { clipGeometry } from "../src/geometry/clip.js";
import { requireValidShape } from "../src/geometry/valid-shape.js";
import { circleWithinDistance } from "../src/query/filter-helpers.js";
import { lineLengthMeters, nearestPoint, simplifyGeometry } from "../src/spatial/ops.js";
import { withoutCrossings } from "../src/spatial/self-crossing.js";
import { compileWherePredicate } from "../src/where-clause.js";
import { decodeWkb } from "../src/wkb.js";
import { toWkt } from "../src/wkt.js";

function makeRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function deepCollection(depth: number): Geometry {
  let current: Geometry = { type: "Point", coordinates: [1, 2] };
  for (let i = 0; i < depth; i += 1) {
    current = { type: "GeometryCollection", geometries: [current] };
  }
  return current;
}

function encodePointWkb(x: number, y: number, byteOrder = 1): Uint8Array {
  const bytes = new Uint8Array(21);
  const view = new DataView(bytes.buffer);
  const littleEndian = byteOrder === 1;
  view.setUint8(0, byteOrder);
  view.setUint32(1, 1, littleEndian);
  view.setFloat64(5, x, littleEndian);
  view.setFloat64(13, y, littleEndian);
  return bytes;
}

function hasNonFiniteNumber(geometry: Geometry): boolean {
  let found = false;
  JSON.stringify(geometry, (_key, value: unknown) => {
    if (typeof value === "number" && !Number.isFinite(value)) found = true;
    return value;
  });
  return found;
}

describe("wkt adversarial boundaries", () => {
  it("rejects deeply nested GeometryCollection in toWkt without overflowing the stack", () => {
    expect(() => toWkt(deepCollection(100))).toThrow(HonuaValidationError);
  });

  it("rejects non-finite and incomplete inner coordinates in toWkt", () => {
    expect(() => toWkt({ type: "Point", coordinates: [Number.NaN, 1] })).toThrow(HonuaValidationError);
    expect(() => toWkt({ type: "Point", coordinates: [Number.POSITIVE_INFINITY, 0] })).toThrow(HonuaValidationError);
    expect(() => toWkt({ type: "Point", coordinates: [1] })).toThrow(HonuaValidationError);
    expect(() => toWkt({ type: "MultiPoint", coordinates: [[]] })).toThrow(HonuaValidationError);
    expect(() =>
      toWkt({
        type: "LineString",
        coordinates: [
          [0, 0],
          [Number.NaN, 1],
        ],
      }),
    ).toThrow(HonuaValidationError);
  });
});

describe("wkb adversarial boundaries", () => {
  it("rejects truncated WKB, invalid byte orders, single-axis NaN, and oversized counts with HonuaValidationError", () => {
    expect(() => decodeWkb(new Uint8Array(0))).toThrow(HonuaValidationError);
    expect(() => decodeWkb(new Uint8Array([1, 1, 0, 0]))).toThrow(HonuaValidationError);
    expect(() => decodeWkb(new Uint8Array([1, 0x01, 0x00, 0x00, 0x20, 0x01, 0x02]))).toThrow(HonuaValidationError);
    expect(() => decodeWkb(encodePointWkb(1, 2, 0x53))).toThrow(HonuaValidationError);
    expect(() => decodeWkb(encodePointWkb(Number.NaN, 1))).toThrow(HonuaValidationError);
    expect(() => decodeWkb(encodePointWkb(Number.POSITIVE_INFINITY, 0))).toThrow(HonuaValidationError);
    expect(() => decodeWkb(new Uint8Array([1, 2, 0, 0, 0, 0xff, 0xff, 0xff, 0xff]))).toThrow(HonuaValidationError);
    expect(() => decodeWkb(new Uint8Array([1, 3, 0, 0, 0, 0xff, 0xff, 0xff, 0xff]))).toThrow(HonuaValidationError);
    expect(() => decodeWkb(new Uint8Array([1, 7, 0, 0, 0, 0xff, 0xff, 0xff, 0xff]))).toThrow(HonuaValidationError);
  });

  it("handles 2,000 seeded mutated WKB payloads without raw RangeError or non-finite leaks", () => {
    const rng = makeRng(0x5eed0001);
    for (let i = 0; i < 2000; i += 1) {
      const len = Math.floor(rng() * 48);
      const bytes = new Uint8Array(len);
      for (let j = 0; j < len; j += 1) bytes[j] = Math.floor(rng() * 256);
      try {
        const geometry = decodeWkb(bytes);
        expect(hasNonFiniteNumber(geometry)).toBe(false);
      } catch (err) {
        expect(err).toBeInstanceOf(HonuaValidationError);
      }
    }
  });
});

describe("filter parser depth and control boundaries", () => {
  it("rejects deeply nested where clauses instead of overflowing the stack", () => {
    expect(() => compileWherePredicate(`${"(".repeat(200)}a = 1${")".repeat(200)}`)).toThrow(HonuaValidationError);
    expect(() => compileWherePredicate(`${"NOT ".repeat(200)}a = 1`)).toThrow(HonuaValidationError);
  });

  it("rejects deeply nested FES filters, non-finite bboxes, and illegal XML 1.0 control chars", () => {
    let deep: { op: "eq"; field: string; value: number } | { op: "not"; expr: unknown } = {
      op: "eq",
      field: "a",
      value: 1,
    };
    for (let i = 0; i < 100; i += 1) deep = { op: "not", expr: deep };
    expect(() => fesFilter(deep as never, undefined)).toThrow(HonuaValidationError);
    expect(() => fesFilter({ op: "eq", field: "a", value: 1 }, [Number.NaN, 0, 1, 1] as BBox)).toThrow(
      HonuaValidationError,
    );
    expect(() => fesFilter({ op: "eq", field: "a", value: 1 }, [Number.POSITIVE_INFINITY, 0, 1, 1] as BBox)).toThrow(
      HonuaValidationError,
    );
    expect(() => fesFilter({ op: "eq", field: "a", value: "bad\u0000value" }, undefined)).toThrow(HonuaValidationError);
    expect(() => fesFilter({ op: "eq", field: "a\u000b", value: "ok" }, undefined)).toThrow(HonuaValidationError);
  });
});

describe("where clause fuzzing", () => {
  it("handles 2,000 seeded where clauses with only expected errors", () => {
    const rng = makeRng(0x5eed0002);
    const tokens = ["a", "=", "<>", "!=", "<", ">", "(", ")", ",", "AND", "OR", "NOT", "IS", "NULL", "IN", "1", "'x'"];
    const row = { a: 1 };
    for (let i = 0; i < 2000; i += 1) {
      const length = Math.floor(rng() * 14);
      const clause = Array.from({ length }, () => tokens[Math.floor(rng() * tokens.length)]).join(" ");
      try {
        expect(typeof compileWherePredicate(clause)(row)).toBe("boolean");
      } catch (err) {
        expect(err instanceof HonuaValidationError || err instanceof HonuaCapabilityNotSupportedError).toBe(true);
      }
    }
  });
});

describe("geometry clipping adversarial boundaries", () => {
  it("enforces nesting depth across clipGeometry, requireValidShape, spatial ops, and withoutCrossings", () => {
    const deep = deepCollection(100);
    expect(() => clipGeometry(deep, 0, "left")).toThrow(HonuaValidationError);
    expect(() => requireValidShape(deep)).toThrow(HonuaValidationError);
    expect(() => lineLengthMeters(deep)).toThrow(HonuaValidationError);
    expect(() => simplifyGeometry(deep, 0.1)).toThrow(HonuaValidationError);
    expect(() => withoutCrossings(deep, () => null)).toThrow(HonuaValidationError);
  });

  it("never introduces NaN when clipping lines or rings containing empty or non-finite positions", () => {
    const badLine: Geometry = {
      type: "LineString",
      coordinates: [
        [0, 0],
        [Number.NaN, 1],
        [10, 10],
      ],
    };
    const clippedLine = clipGeometry(badLine, 5, "left");
    expect(clippedLine === null || !hasNonFiniteNumber(clippedLine)).toBe(true);

    const badPoly: Geometry = {
      type: "Polygon",
      coordinates: [[[], [-10, 0], [10, 0], [10, 10], [-10, 10], []] as Position[]],
    };
    const clippedPoly = clipGeometry(badPoly, 0, "right");
    expect(clippedPoly === null || !hasNonFiniteNumber(clippedPoly)).toBe(true);
    expect(clipGeometry({ type: "Point", coordinates: [0, 0] }, Number.NaN, "left")).toBeNull();
  });
});

describe("spatial distance and circle adversarial boundaries", () => {
  it("skips NaN candidates in nearestPoint so a valid neighbor wins", () => {
    const candidates: Feature[] = [
      { type: "Feature", geometry: { type: "Point", coordinates: [Number.NaN, 0] }, properties: { id: "bad" } },
      { type: "Feature", geometry: { type: "Point", coordinates: [0.001, 0.001] }, properties: { id: "good" } },
    ];
    const hit = nearestPoint([0, 0], candidates);
    expect(hit?.feature.properties?.id).toBe("good");
    expect(Number.isFinite(hit?.distanceMeters)).toBe(true);
    expect(nearestPoint([Number.NaN, 0], candidates)).toBeNull();
  });

  it("validates segments and clamps pole math in circleWithinDistance", () => {
    expect(() => circleWithinDistance([0, 0], 1000, 0)).toThrow(HonuaValidationError);
    expect(() => circleWithinDistance([0, 0], 1000, -5)).toThrow(HonuaValidationError);
    expect(() => circleWithinDistance([0, 0], 1000, 2)).toThrow(HonuaValidationError);
    expect(() => circleWithinDistance([0, 0], 1000, 1.5)).toThrow(HonuaValidationError);
    expect(() => circleWithinDistance([0, 0], 1000, Number.POSITIVE_INFINITY)).toThrow(HonuaValidationError);
    expect(() => circleWithinDistance([0, 0], 1000, 1_000_000)).toThrow(HonuaValidationError);
    const poleCircle = circleWithinDistance([0, 90], 20_015_086.796, 16);
    expect(hasNonFiniteNumber(poleCircle)).toBe(false);
    if (poleCircle.type === "Polygon") {
      expect(poleCircle.coordinates[0][0]).toEqual(poleCircle.coordinates[0].at(-1));
    }
  });
});

describe("cellValue and decimalValue adversarial boundaries", () => {
  it("rejects cyclic objects and excessive nesting in cellValue", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(() => cellValue(cyclic)).toThrow(HonuaValidationError);
    let deep: unknown = 1;
    for (let i = 0; i < 100; i += 1) deep = { child: deep };
    expect(() => cellValue(deep)).toThrow(HonuaValidationError);
  });

  it("validates scale and bit width bounds in decimalValue and joinParts", () => {
    expect(() => decimalValue(12n, 1.5)).toThrow(HonuaValidationError);
    expect(() => decimalValue(12n, Number.NaN)).toThrow(HonuaValidationError);
    expect(() => decimalValue(12n, -100_000)).toThrow(HonuaValidationError);
    expect(() => decimalValue(12n, 100_000)).toThrow(HonuaValidationError);
    expect(() => joinParts([1, 2], 0)).toThrow(HonuaValidationError);
    expect(() => joinParts([1, 2], -8)).toThrow(HonuaValidationError);
    expect(() => joinParts([1, 2], 1.5)).toThrow(HonuaValidationError);
    expect(() => joinParts([1, 2], 512)).toThrow(HonuaValidationError);
  });
});
