import type { Geometry, Position } from "geojson";
import { HonuaValidationError } from "./errors.js";

/** Minimal zero-dependency WKB (ISO/OGC & EWKB) decoder for Point/LineString/Polygon/Multi* geometries. */
export function decodeWkb(bytes: Uint8Array): Geometry {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;

  function readGeometry(): Geometry {
    const littleEndian = view.getUint8(offset) === 1;
    offset += 1;
    let rawType = view.getUint32(offset, littleEndian);
    offset += 4;

    let hasZ = false;
    let hasM = false;
    if ((rawType & 0x80000000) !== 0) hasZ = true;
    if ((rawType & 0x40000000) !== 0) hasM = true;
    const hasSrid = (rawType & 0x20000000) !== 0;
    rawType &= 0x0fffffff;
    if (hasSrid) offset += 4;

    const geomType = rawType % 1000;
    const dimTag = Math.floor(rawType / 1000);
    if (dimTag === 1 || dimTag === 3) hasZ = true;
    if (dimTag === 2 || dimTag === 3) hasM = true;

    const u32 = (): number => {
      const v = view.getUint32(offset, littleEndian);
      offset += 4;
      return v;
    };
    const f64 = (): number => {
      const v = view.getFloat64(offset, littleEndian);
      offset += 8;
      return v;
    };
    const readPoint = (): Position => {
      const x = f64();
      const y = f64();
      const z = hasZ ? f64() : undefined;
      if (hasM) offset += 8;
      return z !== undefined ? [x, y, z] : [x, y];
    };
    const readMany = <T>(fn: () => T): T[] => {
      const n = u32();
      const out: T[] = [];
      for (let i = 0; i < n; i += 1) out.push(fn());
      return out;
    };
    const readRing = (): Position[] => readMany(readPoint);

    switch (geomType) {
      case 1:
        return { type: "Point", coordinates: readPoint() };
      case 2:
        return { type: "LineString", coordinates: readRing() };
      case 3:
        return { type: "Polygon", coordinates: readMany(readRing) };
      case 4:
        return {
          type: "MultiPoint",
          coordinates: readMany(readGeometry).flatMap((g) => (g.type === "Point" ? [g.coordinates] : [])),
        };
      case 5:
        return {
          type: "MultiLineString",
          coordinates: readMany(readGeometry).flatMap((g) => (g.type === "LineString" ? [g.coordinates] : [])),
        };
      case 6:
        return {
          type: "MultiPolygon",
          coordinates: readMany(readGeometry).flatMap((g) => (g.type === "Polygon" ? [g.coordinates] : [])),
        };
      case 7:
        return { type: "GeometryCollection", geometries: readMany(readGeometry) };
      default:
        throw new HonuaValidationError(`Unsupported WKB geometry type: ${geomType}`);
    }
  }

  return readGeometry();
}
