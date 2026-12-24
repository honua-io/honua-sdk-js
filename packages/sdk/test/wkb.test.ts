import { HonuaValidationError } from "@honua/sdk";
import { decodeWkb } from "@honua/sdk/geometry";
import type { Geometry, Position } from "geojson";
import { describe, expect, it } from "vitest";

const TYPES = ["Point", "LineString", "Polygon", "MultiPoint", "MultiLineString", "MultiPolygon", "GeometryCollection"];
const EWKB_Z = 0x80000000;
const EWKB_M = 0x40000000;
const EWKB_SRID = 0x20000000;
const UNKNOWN_TYPE = 17;

interface Layout {
  readonly littleEndian: boolean;
  /** Added to the type number, as ISO thousands or as EWKB flags. */
  readonly typeOffset: number;
  readonly ordinates: (position: Position) => readonly number[];
}

function writeWkb(geometry: Geometry, { littleEndian, typeOffset, ordinates }: Layout): Uint8Array {
  const bytes: number[] = [];
  const append = (size: number, set: (view: DataView) => void) => {
    const view = new DataView(new ArrayBuffer(size));
    set(view);
    bytes.push(...new Uint8Array(view.buffer));
  };
  const u32 = (value: number) => append(4, (view) => view.setUint32(0, value, littleEndian));
  const point = (position: Position) => {
    for (const value of ordinates(position)) append(8, (view) => view.setFloat64(0, value, littleEndian));
  };
  const many = <T>(items: readonly T[], write: (item: T) => void) => {
    u32(items.length);
    items.forEach(write);
  };
  const line = (positions: readonly Position[]) => many(positions, point);
  const write = (item: Geometry): void => {
    bytes.push(littleEndian ? 1 : 0);
    u32(TYPES.indexOf(item.type) + 1 + typeOffset);
    if (typeOffset & EWKB_SRID) u32(4326);
    if (item.type === "Point") point(item.coordinates);
    else if (item.type === "LineString") line(item.coordinates);
    else if (item.type === "Polygon") many(item.coordinates, line);
    else if (item.type === "GeometryCollection") many(item.geometries, write);
    else {
      const type = item.type.slice("Multi".length);
      many(item.coordinates as unknown[], (coordinates) => write({ type, coordinates } as Geometry));
    }
  };
  write(geometry);
  return new Uint8Array(bytes);
}

const flat = ([x, y]: Position) => [x, y];
const measured = ([x, y]: Position) => [x, y, 99];
const raised = ([x, y]: Position) => [x, y, 7];
const raisedAndMeasured = ([x, y]: Position) => [x, y, 7, 99];

const inPlane = (x: number, y: number): Position => [x, y];
const inSpace = (x: number, y: number): Position => [x, y, 7];

const LAYOUTS: Readonly<
  Record<string, Omit<Layout, "littleEndian"> & { readonly decoded: (x: number, y: number) => Position }>
> = {
  "two dimensions": { typeOffset: 0, ordinates: flat, decoded: inPlane },
  "ISO Z": { typeOffset: 1000, ordinates: raised, decoded: inSpace },
  "ISO M": { typeOffset: 2000, ordinates: measured, decoded: inPlane },
  "ISO ZM": { typeOffset: 3000, ordinates: raisedAndMeasured, decoded: inSpace },
  "EWKB Z": { typeOffset: EWKB_Z, ordinates: raised, decoded: inSpace },
  "EWKB M": { typeOffset: EWKB_M, ordinates: measured, decoded: inPlane },
  "EWKB ZM with SRID": { typeOffset: EWKB_Z + EWKB_M + EWKB_SRID, ordinates: raisedAndMeasured, decoded: inSpace },
};

function geometries(at: (x: number, y: number) => Position): Geometry[] {
  const line = [at(1, 2), at(3, 4.5)];
  const ring = [at(0, 0), at(4, 0), at(4, 4), at(0, 0)];
  const single: Geometry[] = [
    { type: "Point", coordinates: at(-156.33, 20.8) },
    { type: "LineString", coordinates: line },
    { type: "Polygon", coordinates: [ring, line] },
    { type: "MultiPoint", coordinates: line },
    { type: "MultiLineString", coordinates: [line, ring] },
    { type: "MultiPolygon", coordinates: [[ring], [ring, line]] },
  ];
  return [...single, { type: "GeometryCollection", geometries: single }];
}

describe.each(Object.entries(LAYOUTS))("WKB with %s", (_name, layout) => {
  it.each(geometries(layout.decoded))("decodes $type in both byte orders", (geometry) => {
    for (const littleEndian of [true, false]) {
      expect(decodeWkb(writeWkb(geometry, { ...layout, littleEndian }))).toEqual(geometry);
    }
  });
});

it("decodes a geometry inside a larger buffer", () => {
  const point: Geometry = { type: "Point", coordinates: [1, 2] };
  const wkb = writeWkb(point, { littleEndian: true, typeOffset: 0, ordinates: flat });
  const padded = new Uint8Array(wkb.length + 8);
  padded.set(wkb, 4);
  expect(decodeWkb(padded.subarray(4))).toEqual(point);
});

it("decodes an empty point without coordinates", () => {
  const empty: Geometry = { type: "Point", coordinates: [Number.NaN, Number.NaN] };
  const bytes = (geometry: Geometry) => writeWkb(geometry, { ...LAYOUTS["two dimensions"], littleEndian: true });
  expect(decodeWkb(bytes(empty))).toEqual({ type: "Point", coordinates: [] });
  const many: Geometry = { type: "MultiPoint", coordinates: [empty.coordinates, [1, 2]] };
  expect(decodeWkb(bytes(many))).toEqual({ type: "MultiPoint", coordinates: [[1, 2]] });
});

it("refuses a geometry type it does not know", () => {
  expect(() => decodeWkb(new Uint8Array([1, UNKNOWN_TYPE, 0, 0, 0]))).toThrow(HonuaValidationError);
});
