import { HonuaValidationError } from "@honua/sdk";
import { expect, it } from "vitest";
import { buildPageSql, clampBinCount } from "../src/duckdb/sql.js";

it("refuses DuckDB bin counts above the maximum instead of silently lowering them", () => {
  expect(clampBinCount(100, 10)).toBe(100);
  expect(() => clampBinCount(101, 10)).toThrow(HonuaValidationError);
  expect(() => clampBinCount(0, 10)).toThrow(HonuaValidationError);
});

it("adds a deterministic id tie-breaker to DuckDB page ORDER BY clauses", () => {
  const withSort = buildPageSql("parcels", { sortBy: "zone", sortDir: "desc", limit: 20 }, { idField: "objectid" });
  expect(withSort.dataSql).toContain('ORDER BY "zone" DESC, "objectid" ASC LIMIT 20 OFFSET 0');

  const noSort = buildPageSql("parcels", { limit: 10 }, { idField: "objectid" });
  expect(noSort.dataSql).toContain('ORDER BY "objectid" ASC LIMIT 10 OFFSET 0');

  const sameSort = buildPageSql("parcels", { sortBy: "objectid", sortDir: "desc" }, { idField: "objectid" });
  expect(sameSort.dataSql).toContain('ORDER BY "objectid" DESC LIMIT 100 OFFSET 0');
});
