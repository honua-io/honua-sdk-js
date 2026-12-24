import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { VoidLogger } from "@duckdb/duckdb-wasm";
import { expect, it } from "vitest";
import { createDuckDbVirtualTable } from "../src/duckdb/index.js";

/** The SQL engine in this process, which answers with the Arrow tables that it gives a browser. */
async function openEngine() {
  const require = createRequire(import.meta.url);
  const engine = require("@duckdb/duckdb-wasm/blocking");
  const files = dirname(require.resolve("@duckdb/duckdb-wasm/blocking"));
  const bundle = { mainModule: join(files, "duckdb-eh.wasm") };
  const database = await engine.createDuckDB({ mvp: bundle, eh: bundle }, new VoidLogger(), engine.NODE_RUNTIME);
  await database.instantiate(() => {});
  const connection = database.connect();
  return { query: async (sql: string) => connection.query(sql) };
}

it("reads the values inside lists, structs and maps like those of a column", async () => {
  const connection = await openEngine();
  const table = createDuckDbVirtualTable({ connection, tableName: "prices", url: "https://files.test/prices.parquet" });
  const [row] = await table.querySql(`SELECT
    1.25::DECIMAL(10, 2) AS plain,
    [1.25::DECIMAL(10, 2), NULL, 12::DECIMAL(10, 2)] AS list,
    [[-1.5::DECIMAL(4, 1)], NULL] AS lists,
    array_value(1.5::DECIMAL(4, 1), 2.5::DECIMAL(4, 1)) AS pair,
    {price: 2.5::DECIMAL(10, 1), day: DATE '2026-01-02', moment: TIMESTAMP '2026-01-02 03:04:05', name: 'x'} AS struct,
    [{price: 1.5::DECIMAL(4, 1)}] AS structs,
    MAP {'k': 3.75::DECIMAL(10, 2)} AS map,
    [9007199254740993::BIGINT, 1::BIGINT] AS large,
    ['a', 'b'] AS names,
    [TIME '03:04:05.5'] AS times,
    NULL::DECIMAL(4, 1)[] AS no_list,
    NULL::STRUCT(price DECIMAL(4, 1)) AS no_struct`);
  expect(JSON.parse(JSON.stringify(row))).toEqual({
    plain: 1.25,
    list: [1.25, null, 12],
    lists: [[-1.5], null],
    pair: [1.5, 2.5],
    struct: { price: 2.5, day: "2026-01-02", moment: "2026-01-02T03:04:05Z", name: "x" },
    structs: [{ price: 1.5 }],
    map: { k: 3.75 },
    large: ["9007199254740993", 1],
    names: ["a", "b"],
    times: ["03:04:05.5"],
    no_list: null,
    no_struct: null,
  });
});

it("reads a map with any key, and leaves out keys that are unsafe as names", async () => {
  const connection = await openEngine();
  const table = createDuckDbVirtualTable({ connection, tableName: "prices", url: "https://files.test/prices.parquet" });
  const [row] = await table.querySql(`SELECT
    MAP {{'a': 1}: 2} AS by_struct,
    MAP {[1, 2]: 3} AS by_list,
    MAP {1.5::DECIMAL(4, 1): 4} AS by_number,
    MAP {'__proto__': 1, 'b': 2} AS by_name`);
  expect(JSON.parse(JSON.stringify(row))).toEqual({
    by_struct: { '{"a":1}': 2 },
    by_list: { "[1,2]": 3 },
    by_number: { "1.5": 4 },
    by_name: { b: 2 },
  });
  expect(Object.keys(row.by_name as object)).toEqual(["b"]);
});

it("keeps the cells of a nested column whose schema does not say what is inside", async () => {
  const fields = [12, 13, 16, 17].map((typeId) => ({ name: `type${typeId}`, type: { typeId } }));
  const cells = Object.fromEntries(fields.map(({ name }) => [name, "as it came"]));
  const connection = { query: async () => ({ toArray: () => [cells], schema: { fields } }) };
  const table = createDuckDbVirtualTable({ connection, tableName: "prices", url: "https://files.test/prices.parquet" });
  expect({ ...(await table.querySql("SELECT 1"))[0] }).toEqual(cells);
});
