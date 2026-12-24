import type { BBox } from "geojson";
import { HonuaValidationError } from "../errors.js";
import { type RemoteBytes, readSpans } from "../remote-bytes.js";
import { joinBytes } from "../server-reply.js";
import type { QueryFeature } from "../types.js";
import { type FeatureIndex, type StoredRow, findRows, hasIndex, indexLength, rowsBetween } from "./flatgeobuf-index.js";
import { type StoredFeature, readRow } from "./flatgeobuf-row.js";
import type { FlatGeobufDriverLike, FlatGeobufHeader } from "./types.js";

const SIGNATURE = [0x66, 0x67, 0x62];
/** The signature and the length of the header come before the header. */
const LENGTH_AT = 8;
const HEADER_AT = 12;
const FEATURE_LENGTH_BYTES = 4;
/** Where a header's table of fields holds the place of the number of features. */
const FEATURES_COUNT_FIELD = 20;
/** An index over one feature has a node for it and a root. */
const INDEX_OF_ONE = new Uint8Array(80);

/** Which features of a file a query can need. */
export type RowSelection = { readonly box: BBox } | { readonly first: number; readonly end: number };

export interface FlatGeobufFile {
  /** Missing when a driver of the caller does not report it. */
  readonly header?: FlatGeobufHeader;
  /** Whether a selection saves reading the rest of the file. */
  readonly readsParts: boolean;
  readRows(selection?: RowSelection): Promise<QueryFeature<any>[]>;
}

interface DecodedRows {
  readonly header?: FlatGeobufHeader;
  readonly rows: QueryFeature<any>[];
}

/** The library does not notice a file that stops inside its last feature. */
function requireWholeFeatures(bytes: Uint8Array, header: FlatGeobufHeader): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = HEADER_AT + view.getUint32(LENGTH_AT, true) + indexLength(header);
  while (at + FEATURE_LENGTH_BYTES <= bytes.length) at += FEATURE_LENGTH_BYTES + view.getUint32(at, true);
  if (at !== bytes.length) throw new HonuaValidationError("The file ends before the end of its last feature");
}

/** Decode the features of a file, numbered as `numbers` says or else from zero. */
async function decode(
  driver: FlatGeobufDriverLike,
  bytes: Uint8Array,
  numbers?: readonly number[],
): Promise<DecodedRows> {
  let header: FlatGeobufHeader | undefined;
  const context = {
    headerMetaFn: (declared: FlatGeobufHeader) => {
      requireWholeFeatures(bytes, declared);
      header = declared;
    },
    fromFeature: (index: number, feature: StoredFeature, declared: FlatGeobufHeader) =>
      readRow(numbers?.[index] ?? index, feature, declared),
  };
  const rows: QueryFeature<any>[] = [];
  for await (const row of driver.deserialize(bytes, context)) rows.push(row);
  const expected = numbers?.length ?? header?.featuresCount;
  if (expected && rows.length !== expected)
    throw new HonuaValidationError(`The file gave ${rows.length} of the ${expected} rows that it declares`);
  return { header, rows };
}

/** The bytes up to the end of the header, or undefined when the file has another signature. */
async function readHeaderBytes(file: RemoteBytes): Promise<Uint8Array | undefined> {
  const { head } = file;
  if (head.length < HEADER_AT || !SIGNATURE.every((byte, i) => head[i] === byte)) return undefined;
  const length = new DataView(head.buffer, head.byteOffset).getUint32(LENGTH_AT, true);
  return file.read({ start: 0, end: HEADER_AT + length });
}

async function decodeHeader(driver: FlatGeobufDriverLike, bytes: Uint8Array): Promise<FlatGeobufHeader | undefined> {
  let header: FlatGeobufHeader | undefined;
  const headerMetaFn = (declared: FlatGeobufHeader) => {
    header = declared;
  };
  try {
    await driver.deserialize(bytes, { headerMetaFn, fromFeature: readRow })[Symbol.asyncIterator]().next();
  } catch (error) {
    // The library looks for features behind the header, which are not there.
    if (!header) throw error;
  }
  return header;
}

/** The same header for a file of one feature. The library reads the features behind it to the end of the bytes. */
function headerOfOne(bytes: Uint8Array): Uint8Array {
  const copy = bytes.slice();
  const view = new DataView(copy.buffer);
  const table = HEADER_AT + view.getUint32(HEADER_AT, true);
  const fields = table - view.getInt32(table, true);
  view.setBigUint64(table + view.getUint16(fields + FEATURES_COUNT_FIELD, true), 1n, true);
  return copy;
}

export async function openFlatGeobufFile(driver: FlatGeobufDriverLike, bytes: RemoteBytes): Promise<FlatGeobufFile> {
  const headerBytes = await readHeaderBytes(bytes);
  const header = headerBytes && (await decodeHeader(driver, headerBytes));
  const readEveryRow = async () => (await decode(driver, await bytes.readAll())).rows;
  if (!headerBytes || !header || bytes.isWhole || !hasIndex(header)) {
    return { header, readsParts: false, readRows: readEveryRow };
  }
  const index: FeatureIndex = { header, bytes, start: headerBytes.length };

  async function readStored(stored: readonly StoredRow[]) {
    const features = await readSpans(
      bytes,
      stored.map(({ span }) => span),
    );
    const selected = joinBytes([headerOfOne(headerBytes!), INDEX_OF_ONE, ...features]);
    const numbers = stored.map(({ row }) => row);
    return (await decode(driver, selected, numbers)).rows;
  }

  return {
    header,
    readsParts: true,
    async readRows(selection) {
      if (!selection) return readEveryRow();
      const stored =
        "box" in selection
          ? await findRows(index, selection.box)
          : await rowsBetween(index, selection.first, selection.end);
      return stored.length ? readStored(stored) : [];
    },
  };
}
