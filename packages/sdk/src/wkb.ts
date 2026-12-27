import type { Geometry, LineString, Point, Polygon, Position } from "geojson";
import { HonuaValidationError } from "./errors.js";
import { requireGeometryDepth } from "./geometry-depth.js";

export { requireGeometryDepth };

const EWKB_Z = 0x80000000;
const EWKB_M = 0x40000000;
const EWKB_SRID = 0x20000000;
const EWKB_TYPE_MASK = 0x0fffffff;
const ISO_DIMENSION_STEP = 1000;

type SingleGeometry = Point | LineString | Polygon;

/** Reads on through nested geometries; each may have a byte order and dimensions of its own. */
class WkbReader {
  #depth = 0;
  #offset = 0;
  #littleEndian = true;
  #hasZ = false;
  #hasM = false;

  constructor(private readonly view: DataView) {}

  geometry = (): Geometry => {
    this.#depth += 1;
    requireGeometryDepth(this.#depth);
    const geometry = this.#shape();
    this.#depth -= 1;
    return geometry;
  };

  #shape(): Geometry {
    const type = this.#header();
    switch (type) {
      case 1:
        return { type: "Point", coordinates: this.#place() };
      case 2:
        return { type: "LineString", coordinates: this.#line() };
      case 3:
        return { type: "Polygon", coordinates: this.#many(this.#line) };
      case 4:
        return { type: "MultiPoint", coordinates: this.#members<Point>("Point") };
      case 5:
        return { type: "MultiLineString", coordinates: this.#members<LineString>("LineString") };
      case 6:
        return { type: "MultiPolygon", coordinates: this.#members<Polygon>("Polygon") };
      case 7:
        return { type: "GeometryCollection", geometries: this.#many(this.geometry) };
      default:
        throw new HonuaValidationError(`Unsupported WKB geometry type: ${type}`);
    }
  }

  /** The geometry type, after noting byte order and dimensions from ISO thousands or EWKB flags. */
  #header(): number {
    const byteOrder = this.view.getUint8(this.#advance(1));
    if (byteOrder !== 0 && byteOrder !== 1) {
      throw new HonuaValidationError(`Invalid WKB byte order: ${byteOrder}`);
    }
    this.#littleEndian = byteOrder === 1;
    const flagged = this.#uint32();
    const type = flagged & EWKB_TYPE_MASK;
    const dimensions = Math.floor(type / ISO_DIMENSION_STEP);
    this.#hasZ = (flagged & EWKB_Z) !== 0 || dimensions === 1 || dimensions === 3;
    this.#hasM = (flagged & EWKB_M) !== 0 || dimensions === 2 || dimensions === 3;
    if (flagged & EWKB_SRID) this.#advance(4);
    return type % ISO_DIMENSION_STEP;
  }

  #advance(size: number): number {
    if (size < 0 || this.#offset + size > this.view.byteLength) {
      throw new HonuaValidationError("Truncated WKB payload");
    }
    const start = this.#offset;
    this.#offset += size;
    return start;
  }

  #uint32 = (): number => this.view.getUint32(this.#advance(4), this.#littleEndian);
  #float64 = (): number => this.view.getFloat64(this.#advance(8), this.#littleEndian);

  #pointSize = (): number => 16 + (this.#hasZ ? 8 : 0) + (this.#hasM ? 8 : 0);

  #point = (): Position => {
    const position = [this.#float64(), this.#float64()];
    if (this.#hasZ) position.push(this.#float64());
    if (this.#hasM) this.#advance(8);
    return position;
  };

  #requireFinite(position: Position): Position {
    if (position.every(Number.isFinite)) return position;
    throw new HonuaValidationError("WKB contains non-finite coordinates");
  }

  /** A point without a place is written with NaN for its x and y. */
  #place(): Position {
    const position = this.#point();
    return position.slice(0, 2).every(Number.isNaN) ? [] : this.#requireFinite(position);
  }

  #line = (): Position[] => this.#many(() => this.#requireFinite(this.#point()), this.#pointSize());

  #many<T>(read: () => T, minBytes = 4): T[] {
    const count = this.#uint32();
    const remaining = this.view.byteLength - this.#offset;
    if (count > Math.floor(remaining / minBytes)) {
      throw new HonuaValidationError("WKB element count exceeds remaining bytes");
    }
    const items: T[] = [];
    for (let left = count; left > 0; left -= 1) items.push(read());
    return items;
  }

  #members<G extends SingleGeometry>(type: G["type"]): G["coordinates"][] {
    return this.#many(this.geometry).flatMap((item) =>
      item.type === type && (type !== "Point" || (item as G).coordinates.length) ? [(item as G).coordinates] : [],
    );
  }
}

/** Minimal zero-dependency WKB (ISO/OGC & EWKB) decoder for Point/LineString/Polygon/Multi* geometries. */
export function decodeWkb(bytes: Uint8Array): Geometry {
  return new WkbReader(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)).geometry();
}
