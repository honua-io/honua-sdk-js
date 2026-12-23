import { HonuaCapabilityNotSupportedError, HonuaValidationError, createHonua } from "@honua/sdk";
import { expect, it } from "vitest";

interface StoredFile {
  readonly rows: readonly Record<string, unknown>[];
  readonly column?: object;
  readonly rowCount?: number;
}

/** A file whose driver gives `rows`, and whose footer declares `rowCount` rows and the geometry `column`. */
const openFile = ({ rows, column, rowCount = rows.length }: StoredFile) => {
  const columns = { geometry: { ...column } };
  const geo = JSON.stringify({ version: "2.0.0", primary_column: "geometry", columns });
  const driver = {
    parquetMetadata: () => ({
      num_rows: BigInt(rowCount),
      schema: [{ name: "id" }, { name: "geometry" }],
      key_value_metadata: column ? [{ key: "geo", value: geo }] : [],
      row_groups: [{ num_rows: BigInt(rowCount) }],
    }),
    parquetReadObjects: async () => rows.map((row) => ({ ...row })),
  };
  const honua = createHonua({ fetch: async () => new Response(new Uint8Array(8)) });
  return honua.geoparquet("https://files.test/places.parquet", { driver });
};

it("names a geometry encoding that it cannot read, before it returns a row", async () => {
  const source = await openFile({ rows: [{ id: 1, geometry: "x" }], column: { encoding: "TWKB" } });
  await expect(source.inspect()).rejects.toThrow(HonuaCapabilityNotSupportedError);
  await expect(source.query()).rejects.toThrow('geometry encoding "TWKB"');
  await expect(source.count()).rejects.toThrow('geometry encoding "TWKB"');
});

it.each([undefined, 1])("refuses a file that gives fewer rows than its footer counts (limit %s)", async (limit) => {
  const source = await openFile({ rows: [{ id: 1, geometry: null }], column: { encoding: "WKB" }, rowCount: 2 });
  await expect(source.query({ limit })).rejects.toThrow(HonuaValidationError);
});

it("refuses a shape that it cannot read instead of leaving it out", async () => {
  const source = await openFile({ rows: [{ id: 1, geometry: "POINT (1 2)" }], column: { encoding: "WKB" } });
  await expect(source.query()).rejects.toThrow('"geometry"');
});

it("returns every row of a file without a declared geometry", async () => {
  const source = await openFile({ rows: [{ id: 1, geometry: "a square" }, { id: 2 }] });
  const { features } = await source.query();
  expect(features.map(({ id, geometry, properties }) => ({ id, geometry, properties }))).toEqual([
    { id: 1, geometry: null, properties: { id: 1, geometry: "a square" } },
    { id: 2, geometry: null, properties: { id: 2 } },
  ]);
});

it("returns a point without coordinates as a row without a shape", async () => {
  const rows = [
    { id: 1, geometry: { x: Number.NaN, y: Number.NaN } },
    { id: 2, geometry: { x: 1, y: 2, z: 3 } },
    { id: 3, geometry: { x: 1, y: null, z: 3 } },
    { id: 4, geometry: { x: 1, y: 2, z: null } },
  ];
  const { features } = await (await openFile({ rows, column: { encoding: "point" } })).query();
  expect(features.map(({ geometry }) => geometry)).toEqual([
    null,
    { type: "Point", coordinates: [1, 2, 3] },
    null,
    { type: "Point", coordinates: [1, 2] },
  ]);
});

it.each([
  ["linestring", [{ x: 1, y: 2 }, null]],
  ["polygon", [null]],
])("refuses a native %s that lacks a position", async (encoding, geometry) => {
  const source = await openFile({ rows: [{ id: 1, geometry }], column: { encoding } });
  await expect(source.query()).rejects.toThrow(HonuaValidationError);
});
