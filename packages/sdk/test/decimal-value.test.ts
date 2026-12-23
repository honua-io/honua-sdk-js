import { expect, it } from "vitest";
import { createDuckDbVirtualTable } from "../src/duckdb/index.js";
import { storedDecimals } from "../src/geoparquet-schema.js";

const ARROW_DECIMAL = 7;

/** The 128 bits of a decimal in the words that the SQL engine delivers, the lowest first. */
const wordsOf = (unscaled: bigint) =>
  Uint32Array.from([0n, 32n, 64n, 96n], (shift) => Number((BigInt.asUintN(128, unscaled) >> shift) & 0xffffffffn));

const readDecimal = async (unscaled: bigint | null, scale: number) => {
  const cell = unscaled === null ? null : wordsOf(unscaled);
  const connection = {
    query: async () => ({
      toArray: () => [{ cell }],
      schema: { fields: [{ name: "cell", type: { typeId: ARROW_DECIMAL, scale } }] },
    }),
  };
  const table = createDuckDbVirtualTable({ connection, tableName: "prices", url: "https://files.test/prices.parquet" });
  return (await table.querySql("SELECT cell FROM prices"))[0].cell;
};

it.each([
  [1235n, 2, 12.35],
  [-7n, 2, -0.07],
  [1200n, 2, 12],
  [0n, 2, 0],
  [3n, 1, 0.3],
  [9007199254740993n, 2, 90071992547409.94],
  [9007199254740991n, 0, 9007199254740991],
  [9007199254740993n, 0, "9007199254740993"],
  [-900719925474099300n, 2, "-9007199254740993"],
  [12n, -3, 12000],
  [null, 2, null],
])("the decimal %s with %i digits after the point is %s", async (unscaled, scale, value) => {
  expect(await readDecimal(unscaled, scale)).toBe(value);
});

it("leaves a list of decimals to the library that reads the file", () => {
  const decimal = { type: "INT32", converted_type: "DECIMAL", scale: 2 };
  const schema = [
    { name: "root", num_children: 2 },
    { name: "price", ...decimal },
    { name: "offers", repetition_type: "REPEATED", ...decimal },
  ];
  const stored = storedDecimals(schema);
  expect([...stored.readers.keys()]).toEqual(["price"]);
  expect(stored.schema[2]).toEqual(schema[2]);
});
