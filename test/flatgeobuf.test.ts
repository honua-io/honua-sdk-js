import { expect, it } from "vitest";
import { readFlatGeobufFeatures, readFlatGeobufHeader, streamFlatGeobufFeatures } from "../src/cloud-native/index.js";

const FGB_MAGIC = new Uint8Array([0x66, 0x67, 0x62, 0x03, 0x66, 0x67, 0x62, 0x01]);
const ENCODER = new TextEncoder();

/** Minimal bottom-up FlatBuffer builder matching standard FlatBuffers forward uoffsets. */
class MiniFbBuilder {
  private buf = new Uint8Array(2048);
  private head = this.buf.byteLength;

  public offset(): number {
    return this.buf.byteLength - this.head;
  }

  public prep(alignment: number, extraBytes = 0): void {
    const targetLen = this.offset() + extraBytes;
    const pad = (alignment - (targetLen % alignment)) % alignment;
    this.head -= pad;
  }

  public prependBytes(bytes: Uint8Array): number {
    this.head -= bytes.byteLength;
    this.buf.set(bytes, this.head);
    return this.offset();
  }

  public createString(value: string): number {
    const utf8 = ENCODER.encode(value);
    this.prep(4, utf8.byteLength + 5);
    this.head -= 1; // null terminator
    this.prependBytes(utf8);
    return this.prependUint32(utf8.byteLength);
  }

  public createFloat64Vec(values: readonly number[]): number {
    this.prep(8, 4 + values.length * 8);
    const bytes = new Uint8Array(values.length * 8);
    const view = new DataView(bytes.buffer);
    for (let i = 0; i < values.length; i++) view.setFloat64(i * 8, values[i], true);
    this.prependBytes(bytes);
    return this.prependUint32(values.length);
  }

  public createByteVec(bytes: Uint8Array): number {
    this.prep(4, 4 + bytes.byteLength);
    this.prependBytes(bytes);
    return this.prependUint32(bytes.byteLength);
  }

  public createOffsetVec(offsets: readonly number[]): number {
    this.prep(4, 4 + offsets.length * 4);
    for (let i = offsets.length - 1; i >= 0; i--) {
      this.prependOffset(offsets[i]);
    }
    return this.prependUint32(offsets.length);
  }

  public prependUint32(val: number): number {
    this.head -= 4;
    new DataView(this.buf.buffer).setUint32(this.head, val, true);
    return this.offset();
  }

  public prependOffset(targetOff: number): number {
    this.prep(4, 4);
    const rel = this.offset() - targetOff + 4;
    return this.prependUint32(rel);
  }

  public writeTable(slotCount: number, fields: readonly TableField[]): number {
    const sorted = [...fields].sort((a, b) => b.align - a.align);
    const tableEnd = this.offset();
    const slotOffsets = new Map<number, number>();
    for (const field of sorted) {
      this.prep(field.align, field.size);
      field.write(this);
      slotOffsets.set(field.slot, this.offset());
    }
    this.prep(4, 4);
    this.head -= 4; // reserve soffset
    const tableStart = this.offset();
    const tableLen = tableStart - tableEnd;
    const vtableLen = 4 + slotCount * 2;
    const vtable = new Uint8Array(vtableLen);
    const vtView = new DataView(vtable.buffer);
    vtView.setUint16(0, vtableLen, true);
    vtView.setUint16(2, tableLen, true);
    for (const [slot, off] of slotOffsets) vtView.setUint16(4 + slot * 2, tableStart - off, true);
    const vtableStart = this.prependBytes(vtable);
    new DataView(this.buf.buffer).setInt32(this.buf.byteLength - tableStart, vtableStart - tableStart, true);
    return tableStart;
  }

  public finishSizePrefixed(rootOff: number): Uint8Array {
    this.prependOffset(rootOff);
    const bodyLen = this.offset();
    this.prependUint32(bodyLen);
    return this.buf.slice(this.head);
  }

  public writeScalar(size: number, writeFn: (view: DataView, pos: number) => void): void {
    this.head -= size;
    writeFn(new DataView(this.buf.buffer), this.head);
  }
}

interface TableField {
  readonly slot: number;
  readonly size: number;
  readonly align: number;
  readonly write: (fb: MiniFbBuilder) => void;
}

function offsetField(slot: number, target: number): TableField {
  return { slot, size: 4, align: 4, write: (fb) => fb.prependOffset(target) };
}

function buildHeaderFrame(indexNodeSize: number, featuresCount: number): Uint8Array {
  const fb = new MiniFbBuilder();
  const c0Name = fb.createString("name");
  const c0 = fb.writeTable(2, [
    offsetField(0, c0Name),
    { slot: 1, size: 1, align: 1, write: (b) => b.writeScalar(1, (v, p) => v.setUint8(p, 11)) },
  ]);
  const c1Name = fb.createString("score");
  const c1 = fb.writeTable(2, [
    offsetField(0, c1Name),
    { slot: 1, size: 1, align: 1, write: (b) => b.writeScalar(1, (v, p) => v.setUint8(p, 10)) },
  ]);
  const colsVec = fb.createOffsetVec([c0, c1]);
  const nameOff = fb.createString("stations");
  const envOff = fb.createFloat64Vec([-122.5, 37.7, -122.3, 37.8]);
  const crsOrg = fb.createString("EPSG");
  const crsOff = fb.writeTable(2, [
    offsetField(0, crsOrg),
    { slot: 1, size: 4, align: 4, write: (b) => b.writeScalar(4, (v, p) => v.setInt32(p, 4326, true)) },
  ]);
  const root = fb.writeTable(11, [
    offsetField(0, nameOff),
    offsetField(1, envOff),
    { slot: 2, size: 1, align: 1, write: (b) => b.writeScalar(1, (v, p) => v.setUint8(p, 1)) },
    offsetField(7, colsVec),
    {
      slot: 8,
      size: 8,
      align: 8,
      write: (b) => b.writeScalar(8, (v, p) => v.setBigUint64(p, BigInt(featuresCount), true)),
    },
    { slot: 9, size: 2, align: 2, write: (b) => b.writeScalar(2, (v, p) => v.setUint16(p, indexNodeSize, true)) },
    offsetField(10, crsOff),
  ]);
  return fb.finishSizePrefixed(root);
}

function buildPointFeatureFrame(spec: {
  readonly lon: number;
  readonly lat: number;
  readonly name: string;
  readonly score: number;
}): Uint8Array {
  const fb = new MiniFbBuilder();
  const xyOff = fb.createFloat64Vec([spec.lon, spec.lat]);
  const geomOff = fb.writeTable(7, [
    offsetField(1, xyOff),
    { slot: 6, size: 1, align: 1, write: (b) => b.writeScalar(1, (v, p) => v.setUint8(p, 1)) },
  ]);
  const nameBytes = ENCODER.encode(spec.name);
  const propsBuf = new Uint8Array(2 + 4 + nameBytes.byteLength + 2 + 8);
  const pv = new DataView(propsBuf.buffer);
  pv.setUint16(0, 0, true);
  pv.setUint32(2, nameBytes.byteLength, true);
  propsBuf.set(nameBytes, 6);
  const p2 = 6 + nameBytes.byteLength;
  pv.setUint16(p2, 1, true);
  pv.setFloat64(p2 + 2, spec.score, true);
  const propsOff = fb.createByteVec(propsBuf);
  const root = fb.writeTable(2, [offsetField(0, geomOff), offsetField(1, propsOff)]);
  return fb.finishSizePrefixed(root);
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

it("reads FlatGeobuf v3 header, skips spatial index, and decodes features", () => {
  const indexBytes = new Uint8Array(3 * 40);
  const payload = concatBytes([
    FGB_MAGIC,
    buildHeaderFrame(16, 2),
    indexBytes,
    buildPointFeatureFrame({ lon: -122.42, lat: 37.77, name: "Civic", score: 9.5 }),
    buildPointFeatureFrame({ lon: -122.39, lat: 37.79, name: "Embarcadero", score: 8.25 }),
  ]);
  const header = readFlatGeobufHeader(payload);
  expect(header.name).toBe("stations");
  expect(header.geometryType).toBe("Point");
  expect(header.crs?.code).toBe(4326);
  expect(header.columns.map((c) => c.name)).toEqual(["name", "score"]);

  const collection = readFlatGeobufFeatures(payload);
  expect(collection.type).toBe("FeatureCollection");
  expect(collection.features).toHaveLength(2);
  expect(collection.features[0]?.geometry).toEqual({ type: "Point", coordinates: [-122.42, 37.77] });
  expect(collection.features[0]?.properties).toEqual({ name: "Civic", score: 9.5 });
  expect(collection.features[1]?.properties).toEqual({ name: "Embarcadero", score: 8.25 });
});

it("streams FlatGeobuf v3 features incrementally from small ReadableStream chunks", async () => {
  const payload = concatBytes([
    FGB_MAGIC,
    buildHeaderFrame(0, 2),
    buildPointFeatureFrame({ lon: -122.42, lat: 37.77, name: "A", score: 1 }),
    buildPointFeatureFrame({ lon: -122.39, lat: 37.79, name: "B", score: 2 }),
  ]);
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < payload.byteLength; i += 7) {
        controller.enqueue(payload.subarray(i, Math.min(i + 7, payload.byteLength)));
      }
      controller.close();
    },
  });
  const streamed = [];
  for await (const feature of streamFlatGeobufFeatures(stream)) streamed.push(feature);
  expect(streamed).toHaveLength(2);
  expect(streamed[1]?.properties.name).toBe("B");
});

it("reads a 1-feature indexed FlatGeobuf v3 file with 80-byte R-Tree and unlocks stream on early exit", async () => {
  const singleIndexBytes = new Uint8Array(2 * 40);
  const singlePayload = concatBytes([
    FGB_MAGIC,
    buildHeaderFrame(16, 1),
    singleIndexBytes,
    buildPointFeatureFrame({ lon: -157.85, lat: 21.3, name: "Solo", score: 42 }),
  ]);
  const single = readFlatGeobufFeatures(singlePayload);
  expect(single.features).toHaveLength(1);
  expect(single.features[0]?.properties).toEqual({ name: "Solo", score: 42 });

  const multiPayload = concatBytes([
    FGB_MAGIC,
    buildHeaderFrame(0, 2),
    buildPointFeatureFrame({ lon: 1, lat: 2, name: "First", score: 10 }),
    buildPointFeatureFrame({ lon: 3, lat: 4, name: "Second", score: 20 }),
  ]);
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(multiPayload);
      controller.close();
    },
  });
  const streamed = [];
  for await (const feature of streamFlatGeobufFeatures(stream, { maxFeatures: 1 })) streamed.push(feature);
  expect(streamed).toHaveLength(1);
  expect(stream.locked).toBe(false);
});

it("rejects non-FlatGeobuf magic bytes and honors maxFeatures", () => {
  expect(() => readFlatGeobufHeader(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]))).toThrow(RangeError);
  const payload = concatBytes([
    FGB_MAGIC,
    buildHeaderFrame(0, 2),
    buildPointFeatureFrame({ lon: 1, lat: 2, name: "First", score: 10 }),
    buildPointFeatureFrame({ lon: 3, lat: 4, name: "Second", score: 20 }),
  ]);
  const limited = readFlatGeobufFeatures(payload, { maxFeatures: 1 });
  expect(limited.features).toHaveLength(1);
  expect(limited.features[0]?.properties.name).toBe("First");
});
