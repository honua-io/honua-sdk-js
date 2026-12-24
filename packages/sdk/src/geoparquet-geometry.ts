import type { Geometry, Position } from "geojson";
import { HonuaCapabilityNotSupportedError, HonuaValidationError } from "./errors.js";
import { decodeWkb } from "./wkb.js";

const NATIVE_TYPES = {
  point: "Point",
  linestring: "LineString",
  polygon: "Polygon",
  multipoint: "MultiPoint",
  multilinestring: "MultiLineString",
  multipolygon: "MultiPolygon",
} as const;
type NativeEncoding = keyof typeof NATIVE_TYPES;

/** WKB in a geometry column, or in a column of a Parquet geometry type. */
const WKB_ENCODINGS = new Set(["wkb", "geometry", "geography"]);

export interface GeometryColumn {
  readonly name: string;
  /** Whether the file says that the column holds shapes. */
  readonly isDeclared: boolean;
  readonly encoding?: string;
  /** Columns with the box of each shape, which serve spatial filters and are no values of the row. */
  readonly boxColumns: readonly string[];
}

const isNative = (encoding = ""): encoding is NativeEncoding => Object.hasOwn(NATIVE_TYPES, encoding);

export function requireReadableEncoding({ encoding }: GeometryColumn, sourceId: string): void {
  if (encoding === undefined || isNative(encoding) || WKB_ENCODINGS.has(encoding.toLowerCase())) return;
  throw new HonuaCapabilityNotSupportedError(`geometry encoding "${encoding}"`, "geoparquet", sourceId);
}

interface NativePosition {
  readonly x: number | null;
  readonly y: number | null;
  readonly z?: number | null;
}
type NativeShape = NativePosition | readonly NativeShape[];
type Coordinates = Position | Coordinates[];

const hasPlace = (position: NativePosition | null): position is { x: number; y: number; z?: number | null } =>
  Number.isFinite(position?.x) && Number.isFinite(position?.y);

function nativeCoordinates(shape: NativeShape): Coordinates {
  if (Array.isArray(shape)) return shape.map(nativeCoordinates);
  const position = shape as NativePosition | null;
  if (!hasPlace(position)) throw new HonuaValidationError("Cannot read a shape with a position that is missing");
  const { x, y, z } = position;
  return Number.isFinite(z) ? [x, y, z as number] : [x, y];
}

function nativeGeometry(shape: NativeShape, encoding: NativeEncoding): Geometry | null {
  const isEmpty = encoding === "point" ? !hasPlace(shape as NativePosition) : !(shape as readonly unknown[]).length;
  return isEmpty ? null : ({ type: NATIVE_TYPES[encoding], coordinates: nativeCoordinates(shape) } as Geometry);
}

function bytesOf(value: unknown): Uint8Array | undefined {
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  return ArrayBuffer.isView(value) ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength) : undefined;
}

const isGeometry = (value: unknown): value is Geometry =>
  typeof value === "object" && value !== null && typeof (value as { type?: unknown }).type === "string";

/** The shape in a cell: null when the row has none, undefined when an undeclared column holds something else. */
export function readGeometry(
  value: unknown,
  { name, encoding, isDeclared }: GeometryColumn,
): Geometry | null | undefined {
  if (value == null) return null;
  if (isNative(encoding)) return nativeGeometry(value as NativeShape, encoding);
  const bytes = bytesOf(value);
  if (bytes) {
    const geometry = decodeWkb(bytes);
    return geometry.type === "Point" && !geometry.coordinates.length ? null : geometry;
  }
  if (isGeometry(value)) return value;
  if (!isDeclared) return undefined;
  throw new HonuaValidationError(`Cannot read the shape of a row in the geometry column "${name}"`);
}
