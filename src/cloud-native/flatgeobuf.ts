import { HonuaAbortError } from "../core/errors.js";
import {
  FLATGEOBUF_MAGIC_LENGTH,
  type FlatGeobufGeoJsonFeature,
  type FlatGeobufHeader,
  assertFlatGeobufMagic,
  calcFlatGeobufIndexSize,
  parseFlatGeobufFeatureBuffer,
  parseFlatGeobufHeaderBuffer,
} from "./flatgeobuf-binary.js";

export type {
  FlatGeobufColumn,
  FlatGeobufColumnType,
  FlatGeobufCrs,
  FlatGeobufGeoJsonFeature,
  FlatGeobufGeoJsonGeometry,
  FlatGeobufGeometryType,
  FlatGeobufHeader,
  FlatGeobufPosition,
} from "./flatgeobuf-binary.js";
export { FLATGEOBUF_COLUMN_TYPES, FLATGEOBUF_GEOMETRY_TYPES } from "./flatgeobuf-binary.js";

export type FlatGeobufStreamInput = Uint8Array | ArrayBuffer | ReadableStream<Uint8Array> | AsyncIterable<Uint8Array>;

export interface ReadFlatGeobufOptions {
  /** Maximum number of features to decode before stopping. */
  readonly maxFeatures?: number;
  /** Optional cancellation signal for streaming reads. */
  readonly signal?: AbortSignal;
}

export interface FlatGeobufFeatureCollection {
  readonly type: "FeatureCollection";
  readonly header: FlatGeobufHeader;
  readonly features: readonly FlatGeobufGeoJsonFeature[];
}

/** Read the FlatGeobuf v3 header metadata from an in-memory buffer. */
export function readFlatGeobufHeader(input: Uint8Array | ArrayBuffer): FlatGeobufHeader {
  const bytes = toUint8Array(input);
  assertFlatGeobufMagic(bytes);
  const { header } = readHeaderFrame(bytes);
  return header;
}

/** Decode a FlatGeobuf v3 buffer into a GeoJSON `FeatureCollection` with parsed header metadata. */
export function readFlatGeobufFeatures(
  input: Uint8Array | ArrayBuffer,
  options: ReadFlatGeobufOptions = {},
): FlatGeobufFeatureCollection {
  const bytes = toUint8Array(input);
  assertFlatGeobufMagic(bytes);
  const { header, nextOffset } = readHeaderFrame(bytes);
  const indexBytes = calcFlatGeobufIndexSize(header.featuresCount, header.indexNodeSize);
  let cursor = nextOffset + indexBytes;
  if (cursor > bytes.byteLength) {
    throw new RangeError("FlatGeobuf spatial index extends past the end of the buffer.");
  }
  const limit = resolveMaxFeatures(options.maxFeatures);
  const features: FlatGeobufGeoJsonFeature[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  while (cursor + 4 <= bytes.byteLength && features.length < limit) {
    if (options.signal?.aborted) throw new HonuaAbortError();
    const featureSize = view.getUint32(cursor, true);
    cursor += 4;
    if (cursor + featureSize > bytes.byteLength) {
      throw new RangeError("FlatGeobuf feature frame is truncated.");
    }
    features.push(parseFlatGeobufFeatureBuffer(bytes.subarray(cursor, cursor + featureSize), header));
    cursor += featureSize;
  }
  return { type: "FeatureCollection", header, features };
}

/** Stream GeoJSON features from a FlatGeobuf v3 buffer, `ReadableStream`, or `AsyncIterable`. */
export async function* streamFlatGeobufFeatures(
  input: FlatGeobufStreamInput,
  options: ReadFlatGeobufOptions = {},
): AsyncGenerator<FlatGeobufGeoJsonFeature, void, undefined> {
  const limit = resolveMaxFeatures(options.maxFeatures);
  if (input instanceof Uint8Array || input instanceof ArrayBuffer) {
    const collection = readFlatGeobufFeatures(input, options);
    for (const feature of collection.features) yield feature;
    return;
  }
  const reader = new ChunkedByteQueue(toAsyncChunks(input));
  try {
    yield* streamFramesFromQueue(reader, limit, options.signal);
  } finally {
    await reader.close();
  }
}

async function* streamFramesFromQueue(
  reader: ChunkedByteQueue,
  limit: number,
  signal?: AbortSignal,
): AsyncGenerator<FlatGeobufGeoJsonFeature, void, undefined> {
  const magic = await reader.readExact(FLATGEOBUF_MAGIC_LENGTH, signal);
  if (!magic) throw new RangeError("FlatGeobuf stream ended before the 8-byte magic header.");
  assertFlatGeobufMagic(magic);
  const header = await readStreamHeader(reader, signal);
  const indexBytes = calcFlatGeobufIndexSize(header.featuresCount, header.indexNodeSize);
  await reader.skipExact(indexBytes, signal);
  let count = 0;
  while (count < limit) {
    const sizeBytes = await reader.readExact(4, signal);
    if (!sizeBytes) break;
    const size = new DataView(sizeBytes.buffer, sizeBytes.byteOffset, 4).getUint32(0, true);
    const frame = await reader.readExact(size, signal);
    if (!frame) throw new RangeError("FlatGeobuf feature frame ended unexpectedly.");
    yield parseFlatGeobufFeatureBuffer(frame, header);
    count++;
  }
}

async function readStreamHeader(reader: ChunkedByteQueue, signal?: AbortSignal): Promise<FlatGeobufHeader> {
  const sizeBytes = await reader.readExact(4, signal);
  if (!sizeBytes) throw new RangeError("FlatGeobuf stream ended before the header size prefix.");
  const headerSize = new DataView(sizeBytes.buffer, sizeBytes.byteOffset, 4).getUint32(0, true);
  const headerBytes = await reader.readExact(headerSize, signal);
  if (!headerBytes) throw new RangeError("FlatGeobuf stream ended before the complete header frame.");
  return parseFlatGeobufHeaderBuffer(headerBytes);
}

function readHeaderFrame(bytes: Uint8Array): { readonly header: FlatGeobufHeader; readonly nextOffset: number } {
  if (bytes.byteLength < FLATGEOBUF_MAGIC_LENGTH + 4) {
    throw new RangeError("FlatGeobuf payload is missing the 4-byte header size prefix.");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerSize = view.getUint32(FLATGEOBUF_MAGIC_LENGTH, true);
  const start = FLATGEOBUF_MAGIC_LENGTH + 4;
  const end = start + headerSize;
  if (end > bytes.byteLength) {
    throw new RangeError("FlatGeobuf header frame extends past the end of the buffer.");
  }
  return { header: parseFlatGeobufHeaderBuffer(bytes.subarray(start, end)), nextOffset: end };
}

class ChunkedByteQueue {
  private buffer = new Uint8Array(0);
  private done = false;

  public constructor(private readonly iterator: AsyncIterator<Uint8Array>) {}

  public async readExact(length: number, signal?: AbortSignal): Promise<Uint8Array | null> {
    if (length === 0) return new Uint8Array(0);
    await this.fillUntil(length, signal);
    if (this.buffer.byteLength === 0) return null;
    if (this.buffer.byteLength < length) {
      throw new RangeError(`Expected ${length} bytes from FlatGeobuf stream, got ${this.buffer.byteLength}.`);
    }
    const slice = this.buffer.slice(0, length);
    this.buffer = this.buffer.subarray(length);
    return slice;
  }

  public async skipExact(length: number, signal?: AbortSignal): Promise<void> {
    let remaining = length;
    while (remaining > 0) {
      if (signal?.aborted) throw new HonuaAbortError();
      await this.requireNonEmptyBuffer(signal);
      const consume = Math.min(remaining, this.buffer.byteLength);
      this.buffer = this.buffer.subarray(consume);
      remaining -= consume;
    }
  }

  private async requireNonEmptyBuffer(signal?: AbortSignal): Promise<void> {
    if (this.buffer.byteLength > 0) return;
    const received = await this.pullChunk(signal);
    if (!received) throw new RangeError("FlatGeobuf stream ended while skipping spatial index.");
  }

  public async close(): Promise<void> {
    if (this.done) return;
    this.done = true;
    await this.iterator.return?.();
  }

  private async fillUntil(targetLength: number, signal?: AbortSignal): Promise<void> {
    while (this.buffer.byteLength < targetLength && !this.done) {
      await this.pullChunk(signal);
    }
  }

  private async pullChunk(signal?: AbortSignal): Promise<boolean> {
    if (signal?.aborted) throw new HonuaAbortError();
    const next = await this.iterator.next();
    if (next.done) {
      this.done = true;
      return false;
    }
    const chunk = next.value;
    if (chunk.byteLength === 0) return true;
    const merged = new Uint8Array(this.buffer.byteLength + chunk.byteLength);
    merged.set(this.buffer, 0);
    merged.set(chunk, this.buffer.byteLength);
    this.buffer = merged;
    return true;
  }
}

async function* readableStreamChunks(stream: ReadableStream<Uint8Array>): AsyncGenerator<Uint8Array> {
  const reader = stream.getReader();
  try {
    yield* drainStreamReader(reader);
  } finally {
    reader.releaseLock();
  }
}

async function* drainStreamReader(reader: ReadableStreamDefaultReader<Uint8Array>): AsyncGenerator<Uint8Array> {
  while (true) {
    const { value, done } = await reader.read();
    if (done) return;
    if (value) yield value;
  }
}

function toAsyncChunks(input: ReadableStream<Uint8Array> | AsyncIterable<Uint8Array>): AsyncIterator<Uint8Array> {
  if ("getReader" in input && typeof input.getReader === "function") {
    return readableStreamChunks(input)[Symbol.asyncIterator]();
  }
  return input[Symbol.asyncIterator]();
}

function toUint8Array(input: Uint8Array | ArrayBuffer): Uint8Array {
  return input instanceof Uint8Array ? input : new Uint8Array(input);
}

function resolveMaxFeatures(maxFeatures: number | undefined): number {
  if (maxFeatures === undefined) return Number.POSITIVE_INFINITY;
  if (!Number.isInteger(maxFeatures) || maxFeatures < 0) {
    throw new RangeError("maxFeatures must be a non-negative integer.");
  }
  return maxFeatures;
}
