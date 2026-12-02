import {
  FLATGEOBUF_COLUMN_TYPES,
  FLATGEOBUF_DEFAULT_INDEX_NODE_SIZE,
  FLATGEOBUF_GEOMETRY_TYPES,
  FLATGEOBUF_MAGIC_LENGTH,
  FLATGEOBUF_RTREE_NODE_BYTES,
  type FlatGeobufColumn,
  type FlatGeobufColumnType,
  type FlatGeobufCrs,
  type FlatGeobufGeoJsonFeature,
  type FlatGeobufGeoJsonGeometry,
  type FlatGeobufGeometryType,
  type FlatGeobufHeader,
  type FlatGeobufPosition,
} from "./flatgeobuf-types.js";

export * from "./flatgeobuf-types.js";

const TEXT_DECODER = new TextDecoder("utf-8");

/** Validate the 8-byte FlatGeobuf v3 magic prefix (`fgb\x03fgb\x01`). */
export function assertFlatGeobufMagic(bytes: Uint8Array): void {
  if (bytes.byteLength < FLATGEOBUF_MAGIC_LENGTH) {
    throw new RangeError("FlatGeobuf payload is shorter than the 8-byte magic header.");
  }
  const validPrefix =
    bytes[0] === 0x66 &&
    bytes[1] === 0x67 &&
    bytes[2] === 0x62 &&
    bytes[3] === 0x03 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x67 &&
    bytes[6] === 0x62;
  if (!validPrefix) {
    throw new RangeError("Input does not start with a valid FlatGeobuf v3 magic signature.");
  }
}

/** Compute the exact byte length of a FlatGeobuf Packed Hilbert R-Tree index. */
export function calcFlatGeobufIndexSize(featuresCount: number, indexNodeSize: number): number {
  if (indexNodeSize === 0 || featuresCount === 0) return 0;
  const nodeSize = Math.min(Math.max(indexNodeSize, 2), 65_535);
  let n = featuresCount;
  let numNodes = n;
  do {
    n = Math.ceil(n / nodeSize);
    numNodes += n;
  } while (n > 1);
  return numNodes * FLATGEOBUF_RTREE_NODE_BYTES;
}

class FbTableView {
  private readonly view: DataView;

  public constructor(private readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  public rootTable(): number {
    return this.view.getUint32(0, true);
  }

  public fieldPos(tablePos: number, slot: number): number {
    const vtablePos = tablePos - this.view.getInt32(tablePos, true);
    const vtableLen = this.view.getUint16(vtablePos, true);
    const offsetPos = 4 + slot * 2;
    if (offsetPos >= vtableLen) return 0;
    const fieldOffset = this.view.getUint16(vtablePos + offsetPos, true);
    return fieldOffset === 0 ? 0 : tablePos + fieldOffset;
  }

  public readString(tablePos: number, slot: number): string | undefined {
    const pos = this.fieldPos(tablePos, slot);
    if (pos === 0) return undefined;
    const strPos = pos + this.view.getUint32(pos, true);
    const len = this.view.getUint32(strPos, true);
    return TEXT_DECODER.decode(this.bytes.subarray(strPos + 4, strPos + 4 + len));
  }

  public readBoolOrFalse(tablePos: number, slot: number): boolean {
    const pos = this.fieldPos(tablePos, slot);
    return pos !== 0 && this.view.getUint8(pos) !== 0;
  }

  public readBoolOrTrue(tablePos: number, slot: number): boolean {
    const pos = this.fieldPos(tablePos, slot);
    return pos === 0 || this.view.getUint8(pos) !== 0;
  }

  public readUint8(tablePos: number, slot: number, fallback: number): number {
    const pos = this.fieldPos(tablePos, slot);
    return pos === 0 ? fallback : this.view.getUint8(pos);
  }

  public readUint16(tablePos: number, slot: number, fallback: number): number {
    const pos = this.fieldPos(tablePos, slot);
    return pos === 0 ? fallback : this.view.getUint16(pos, true);
  }

  public readInt32(tablePos: number, slot: number, fallback: number): number {
    const pos = this.fieldPos(tablePos, slot);
    return pos === 0 ? fallback : this.view.getInt32(pos, true);
  }

  public readUint64(tablePos: number, slot: number, fallback: number): number {
    const pos = this.fieldPos(tablePos, slot);
    return pos === 0 ? fallback : Number(this.view.getBigUint64(pos, true));
  }

  public readTable(tablePos: number, slot: number): number {
    const pos = this.fieldPos(tablePos, slot);
    return pos === 0 ? 0 : pos + this.view.getUint32(pos, true);
  }

  public readVectorHeader(tablePos: number, slot: number): { readonly start: number; readonly length: number } | null {
    const pos = this.fieldPos(tablePos, slot);
    if (pos === 0) return null;
    const vecPos = pos + this.view.getUint32(pos, true);
    return { start: vecPos + 4, length: this.view.getUint32(vecPos, true) };
  }

  public readFloat64Vector(tablePos: number, slot: number): number[] {
    const vec = this.readVectorHeader(tablePos, slot);
    if (!vec) return [];
    const out: number[] = new Array(vec.length);
    for (let i = 0; i < vec.length; i++) out[i] = this.view.getFloat64(vec.start + i * 8, true);
    return out;
  }

  public readUint32Vector(tablePos: number, slot: number): number[] {
    const vec = this.readVectorHeader(tablePos, slot);
    if (!vec) return [];
    const out: number[] = new Array(vec.length);
    for (let i = 0; i < vec.length; i++) out[i] = this.view.getUint32(vec.start + i * 4, true);
    return out;
  }

  public readByteVector(tablePos: number, slot: number): Uint8Array | undefined {
    const vec = this.readVectorHeader(tablePos, slot);
    if (!vec) return undefined;
    return this.bytes.subarray(vec.start, vec.start + vec.length);
  }

  public readTableVector(tablePos: number, slot: number): number[] {
    const vec = this.readVectorHeader(tablePos, slot);
    if (!vec) return [];
    const out: number[] = new Array(vec.length);
    for (let i = 0; i < vec.length; i++) {
      const elemPos = vec.start + i * 4;
      out[i] = elemPos + this.view.getUint32(elemPos, true);
    }
    return out;
  }
}

/** Decode a FlatGeobuf `Header` FlatBuffer (excluding the 4-byte size prefix). */
export function parseFlatGeobufHeaderBuffer(buffer: Uint8Array): FlatGeobufHeader {
  const fb = new FbTableView(buffer);
  const root = fb.rootTable();
  const envelopeValues = fb.readFloat64Vector(root, 1);
  const envelope =
    envelopeValues.length >= 4
      ? ([envelopeValues[0], envelopeValues[1], envelopeValues[2], envelopeValues[3]] as const)
      : undefined;
  const crsTable = fb.readTable(root, 10);
  const columns = fb.readTableVector(root, 7).map((pos) => readColumnTable(fb, pos));
  const geomIndex = fb.readUint8(root, 2, 0);
  return {
    ...(fb.readString(root, 0) !== undefined ? { name: fb.readString(root, 0) } : {}),
    ...(envelope ? { envelope } : {}),
    geometryType: FLATGEOBUF_GEOMETRY_TYPES[geomIndex] ?? "Unknown",
    hasZ: fb.readBoolOrFalse(root, 3),
    hasM: fb.readBoolOrFalse(root, 4),
    hasT: fb.readBoolOrFalse(root, 5),
    hasTm: fb.readBoolOrFalse(root, 6),
    columns: Object.freeze(columns),
    featuresCount: fb.readUint64(root, 8, 0),
    indexNodeSize: fb.readUint16(root, 9, FLATGEOBUF_DEFAULT_INDEX_NODE_SIZE),
    ...(crsTable > 0 ? { crs: readCrsTable(fb, crsTable) } : {}),
    ...(fb.readString(root, 11) !== undefined ? { title: fb.readString(root, 11) } : {}),
    ...(fb.readString(root, 12) !== undefined ? { description: fb.readString(root, 12) } : {}),
    ...(fb.readString(root, 13) !== undefined ? { metadata: fb.readString(root, 13) } : {}),
  };
}

/** Decode a FlatGeobuf `Feature` FlatBuffer (excluding the 4-byte size prefix). */
export function parseFlatGeobufFeatureBuffer(buffer: Uint8Array, header: FlatGeobufHeader): FlatGeobufGeoJsonFeature {
  const fb = new FbTableView(buffer);
  const root = fb.rootTable();
  const featureColumns = fb.readTableVector(root, 2).map((pos) => readColumnTable(fb, pos));
  const columns = featureColumns.length > 0 ? featureColumns : header.columns;
  const geometryTable = fb.readTable(root, 0);
  const geometry = geometryTable > 0 ? readGeometryTable(fb, geometryTable, header.geometryType) : null;
  const propBytes = fb.readByteVector(root, 1);
  const properties = propBytes ? decodeFeatureProperties(propBytes, columns) : {};
  return { type: "Feature", geometry, properties };
}

function readColumnTable(fb: FbTableView, pos: number): FlatGeobufColumn {
  const typeIndex = fb.readUint8(pos, 1, 0);
  const title = fb.readString(pos, 2);
  const description = fb.readString(pos, 3);
  const metadata = fb.readString(pos, 10);
  return {
    name: fb.readString(pos, 0) ?? "",
    type: FLATGEOBUF_COLUMN_TYPES[typeIndex] ?? "String",
    ...(title !== undefined ? { title } : {}),
    ...(description !== undefined ? { description } : {}),
    width: fb.readInt32(pos, 4, -1),
    precision: fb.readInt32(pos, 5, -1),
    scale: fb.readInt32(pos, 6, -1),
    nullable: fb.readBoolOrTrue(pos, 7),
    unique: fb.readBoolOrFalse(pos, 8),
    primaryKey: fb.readBoolOrFalse(pos, 9),
    ...(metadata !== undefined ? { metadata } : {}),
  };
}

function readCrsTable(fb: FbTableView, pos: number): FlatGeobufCrs {
  const org = fb.readString(pos, 0);
  const name = fb.readString(pos, 2);
  const description = fb.readString(pos, 3);
  const wkt = fb.readString(pos, 4);
  const codeString = fb.readString(pos, 5);
  return {
    ...(org !== undefined ? { org } : {}),
    code: fb.readInt32(pos, 1, 0),
    ...(name !== undefined ? { name } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(wkt !== undefined ? { wkt } : {}),
    ...(codeString !== undefined ? { codeString } : {}),
  };
}

function readGeometryTable(
  fb: FbTableView,
  pos: number,
  fallbackType: FlatGeobufGeometryType,
): FlatGeobufGeoJsonGeometry | null {
  const typeCode = fb.readUint8(pos, 6, 0);
  const type = typeCode > 0 ? (FLATGEOBUF_GEOMETRY_TYPES[typeCode] ?? fallbackType) : fallbackType;
  const parts = fb.readTableVector(pos, 7);
  if (type === "GeometryCollection") {
    const geometries = parts
      .map((partPos) => readGeometryTable(fb, partPos, "Unknown"))
      .filter((geom): geom is FlatGeobufGeoJsonGeometry => geom !== null);
    return { type: "GeometryCollection", geometries };
  }
  if (type === "MultiPolygon" && parts.length > 0) {
    return readMultiPolygonParts(fb, parts);
  }
  const coords = extractPositions(fb.readFloat64Vector(pos, 1), fb.readFloat64Vector(pos, 2));
  const ends = fb.readUint32Vector(pos, 0);
  return buildSimpleGeometry(type, coords, ends);
}

function readMultiPolygonParts(fb: FbTableView, parts: readonly number[]): FlatGeobufGeoJsonGeometry {
  const polygons: (readonly FlatGeobufPosition[])[][] = [];
  for (const partPos of parts) {
    const coords = extractPositions(fb.readFloat64Vector(partPos, 1), fb.readFloat64Vector(partPos, 2));
    const ends = fb.readUint32Vector(partPos, 0);
    polygons.push(sliceRings(coords, ends));
  }
  return { type: "MultiPolygon", coordinates: polygons };
}

function buildSimpleGeometry(
  type: FlatGeobufGeometryType,
  coords: readonly FlatGeobufPosition[],
  ends: readonly number[],
): FlatGeobufGeoJsonGeometry | null {
  if (type === "Point") return coords.length > 0 ? { type: "Point", coordinates: coords[0] } : null;
  if (type === "MultiPoint") return { type: "MultiPoint", coordinates: coords };
  if (type === "LineString") return { type: "LineString", coordinates: coords };
  if (type === "MultiLineString") return { type: "MultiLineString", coordinates: sliceRings(coords, ends) };
  if (type === "Polygon") return { type: "Polygon", coordinates: sliceRings(coords, ends) };
  if (type === "MultiPolygon") return { type: "MultiPolygon", coordinates: [sliceRings(coords, ends)] };
  return null;
}

function extractPositions(xy: readonly number[], z: readonly number[]): FlatGeobufPosition[] {
  const count = Math.floor(xy.length / 2);
  const hasZ = z.length >= count && count > 0;
  const positions: FlatGeobufPosition[] = new Array(count);
  for (let i = 0; i < count; i++) {
    positions[i] = hasZ ? [xy[i * 2], xy[i * 2 + 1], z[i]] : [xy[i * 2], xy[i * 2 + 1]];
  }
  return positions;
}

function sliceRings(coords: readonly FlatGeobufPosition[], ends: readonly number[]): (readonly FlatGeobufPosition[])[] {
  if (ends.length === 0) return coords.length > 0 ? [coords] : [];
  const rings: (readonly FlatGeobufPosition[])[] = [];
  let start = 0;
  for (const end of ends) {
    rings.push(coords.slice(start, end));
    start = end;
  }
  return rings;
}

function decodeFeatureProperties(bytes: Uint8Array, columns: readonly FlatGeobufColumn[]): Record<string, unknown> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const properties: Record<string, unknown> = {};
  let offset = 0;
  while (offset + 2 <= bytes.byteLength) {
    const colIndex = view.getUint16(offset, true);
    offset += 2;
    const column = columns[colIndex];
    if (!column) throw new RangeError(`FlatGeobuf property references unknown column index ${colIndex}.`);
    const decoded = readPropertyValue({ bytes, view }, offset, column.type);
    properties[column.name] = decoded.value;
    offset = decoded.nextOffset;
  }
  return properties;
}

function readPropertyValue(
  source: { readonly bytes: Uint8Array; readonly view: DataView },
  offset: number,
  type: FlatGeobufColumnType,
): { readonly value: unknown; readonly nextOffset: number } {
  const fixed = readFixedPropertyValue(source.view, offset, type);
  if (fixed) return fixed;
  const length = source.view.getUint32(offset, true);
  const start = offset + 4;
  const end = start + length;
  if (type === "Binary") return { value: source.bytes.slice(start, end), nextOffset: end };
  const text = TEXT_DECODER.decode(source.bytes.subarray(start, end));
  return { value: type === "Json" ? JSON.parse(text) : text, nextOffset: end };
}

function readFixedPropertyValue(
  view: DataView,
  offset: number,
  type: FlatGeobufColumnType,
): { readonly value: unknown; readonly nextOffset: number } | undefined {
  switch (type) {
    case "Byte":
      return { value: view.getInt8(offset), nextOffset: offset + 1 };
    case "UByte":
      return { value: view.getUint8(offset), nextOffset: offset + 1 };
    case "Bool":
      return { value: view.getUint8(offset) !== 0, nextOffset: offset + 1 };
    case "Short":
      return { value: view.getInt16(offset, true), nextOffset: offset + 2 };
    case "UShort":
      return { value: view.getUint16(offset, true), nextOffset: offset + 2 };
    case "Int":
      return { value: view.getInt32(offset, true), nextOffset: offset + 4 };
    case "UInt":
      return { value: view.getUint32(offset, true), nextOffset: offset + 4 };
    case "Long":
      return { value: safeBigIntToJsonValue(view.getBigInt64(offset, true)), nextOffset: offset + 8 };
    case "ULong":
      return { value: safeBigIntToJsonValue(view.getBigUint64(offset, true)), nextOffset: offset + 8 };
    case "Float":
      return { value: view.getFloat32(offset, true), nextOffset: offset + 4 };
    case "Double":
      return { value: view.getFloat64(offset, true), nextOffset: offset + 8 };
    default:
      return undefined;
  }
}

function safeBigIntToJsonValue(value: bigint): number | string {
  const num = Number(value);
  return Number.isSafeInteger(num) ? num : value.toString();
}
