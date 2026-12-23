import type { Geometry, Position } from "geojson";
import { cellValue, instantText } from "../cell-value.js";
import { HonuaCapabilityNotSupportedError, HonuaValidationError } from "../errors.js";
import type { QueryFeature } from "../types.js";
import type { FlatGeobufColumn, FlatGeobufHeader } from "./types.js";

/** The parts of a feature that the library gives access to. */
export interface StoredGeometry {
  type(): number;
  xy(index: number): number;
  xyLength(): number;
  z(index: number): number;
  zLength(): number;
  ends(index: number): number;
  endsLength(): number;
  parts(index: number): StoredGeometry | null;
  partsLength(): number;
}
export interface StoredFeature {
  geometry(): StoredGeometry | null;
  propertiesArray(): Uint8Array | null;
}

/** The names of the shapes, by their number in the format. */
const SHAPES = [
  "Unknown",
  "Point",
  "LineString",
  "Polygon",
  "MultiPoint",
  "MultiLineString",
  "MultiPolygon",
  "GeometryCollection",
];

const times = <T>(count: number, read: (index: number) => T): T[] => Array.from({ length: count }, (_, i) => read(i));

const positionsOf = (shape: StoredGeometry): Position[] =>
  times(shape.xyLength() / 2, (i) => {
    const position = [shape.xy(2 * i), shape.xy(2 * i + 1)];
    return shape.zLength() ? [...position, shape.z(i)] : position;
  });

/** The positions of a shape, cut where each of its lines or rings ends. */
function linesOf(shape: StoredGeometry): Position[][] {
  const positions = positionsOf(shape);
  const ends = times(shape.endsLength(), (i) => shape.ends(i));
  return ends.length ? ends.map((end, i) => positions.slice(i ? ends[i - 1] : 0, end)) : [positions];
}

const partsOf = (shape: StoredGeometry): StoredGeometry[] =>
  times(shape.partsLength(), (i) => shape.parts(i)).filter((part) => part !== null);

function readShape(shape: StoredGeometry, declaredType: number): Geometry | null {
  const type = SHAPES[declaredType || shape.type()];
  if (type === "GeometryCollection") {
    const geometries = partsOf(shape).map((part) => readShape(part, 0));
    return { type, geometries: geometries.filter((geometry) => geometry !== null) };
  }
  if (type === "MultiPolygon") return { type, coordinates: partsOf(shape).map(linesOf) };
  if (!type || type === "Unknown") {
    throw new HonuaCapabilityNotSupportedError(`geometry type ${declaredType || shape.type()}`, "flatgeobuf");
  }
  const positions = positionsOf(shape);
  if (!positions.length || !positions[0].every(Number.isFinite)) return null;
  if (type === "Point") return { type, coordinates: positions[0] };
  const isLines = type === "Polygon" || type === "MultiLineString";
  return { type, coordinates: isLines ? linesOf(shape) : positions } as Geometry;
}

const utf8 = new TextDecoder();
const HAS_ZONE = /(?:Z|[+-]\d\d:?\d\d)$/;

function readInstant(text: string): string {
  const instant = HAS_ZONE.test(text) ? Date.parse(text) : Number.NaN;
  return Number.isNaN(instant) ? text : instantText(instant);
}

/** The size of a value and how to read it, by the number of the column type in the format. */
const FIXED_CELLS: readonly (readonly [number, (view: DataView, at: number) => unknown])[] = [
  [1, (view, at) => view.getInt8(at)],
  [1, (view, at) => view.getUint8(at)],
  [1, (view, at) => view.getUint8(at) !== 0],
  [2, (view, at) => view.getInt16(at, true)],
  [2, (view, at) => view.getUint16(at, true)],
  [4, (view, at) => view.getInt32(at, true)],
  [4, (view, at) => view.getUint32(at, true)],
  [8, (view, at) => cellValue(view.getBigInt64(at, true))],
  [8, (view, at) => cellValue(view.getBigUint64(at, true))],
  [4, (view, at) => view.getFloat32(at, true)],
  [8, (view, at) => view.getFloat64(at, true)],
];
const SIZED_CELLS: Readonly<Record<number, (bytes: Uint8Array) => unknown>> = {
  11: (bytes) => utf8.decode(bytes),
  12: (bytes) => JSON.parse(utf8.decode(bytes)),
  13: (bytes) => readInstant(utf8.decode(bytes)),
  14: (bytes) => bytes.slice(),
};

function readCells(bytes: Uint8Array, columns: readonly FlatGeobufColumn[]): Record<string, unknown> {
  const cells: Record<string, unknown> = Object.fromEntries(columns.map(({ name }) => [name, null]));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = 0; at < bytes.length; ) {
    const column = columns[view.getUint16(at, true)];
    at += 2;
    const fixed = FIXED_CELLS[column?.type];
    const sized = SIZED_CELLS[column?.type];
    if (fixed) {
      cells[column.name] = fixed[1](view, at);
      at += fixed[0];
    } else if (sized) {
      const start = at + 4;
      at = start + view.getUint32(at, true);
      cells[column.name] = sized(bytes.subarray(start, at));
    } else throw new HonuaValidationError(`Cannot read a value of the column "${column?.name}"`);
  }
  return cells;
}

export function readRow(row: number, feature: StoredFeature, header: FlatGeobufHeader): QueryFeature {
  const bytes = feature.propertiesArray();
  const properties = readCells(bytes ?? new Uint8Array(), header.columns ?? []);
  const shape = feature.geometry();
  return {
    type: "Feature",
    id: typeof properties.id === "number" || typeof properties.id === "string" ? properties.id : row,
    geometry: shape && readShape(shape, header.geometryType),
    properties,
  };
}
