import { expect, it } from "vitest";
import { type StoredFeature, readRow } from "../src/cloud-native/flatgeobuf-row.js";
import type { FlatGeobufHeader } from "../src/cloud-native/types.js";

const NOTE = { columns: [{ name: "note", type: 11 }], geometryType: 1 } as unknown as FlatGeobufHeader;
const rowOf = (...bytes: number[]) =>
  readRow(4, { geometry: () => null, propertiesArray: () => Uint8Array.from(bytes) } as StoredFeature, NOTE);

it("reads a value, and refuses one that is cut off or has no column", () => {
  expect(rowOf(0, 0, 2, 0, 0, 0, 0x68, 0x69)).toMatchObject({ id: 4, geometry: null, properties: { note: "hi" } });
  expect(() => rowOf(0, 0, 9, 0, 0, 0, 0x68, 0x69)).toThrow('column "note" is cut off');
  expect(() => rowOf(1, 0, 2, 0, 0, 0, 0x68, 0x69)).toThrow("Cannot read a value");
});
