import { describe, expect, it } from "vitest";

import { compileQueryFilterToCql2Text, compileQueryFilterToSql92 } from "../src/contract/query-filter.js";
import { isExpressionFilterClause } from "../src/exploration/types.js";
import { compileRuntimeStyleFilter } from "../src/filter-registry/index.js";
import { timeWindowFilterClause } from "../src/web-components/index.js";

const day1 = Date.UTC(2026, 5, 1);
const day2 = Date.UTC(2026, 5, 2);
const clause = timeWindowFilterClause("opened", { start: day1, end: day2 });
const expression = isExpressionFilterClause(clause) ? clause.expression : undefined;

describe("timeWindowFilterClause", () => {
  it("excludes the window end in SQL-92 and CQL2", () => {
    if (!expression) throw new Error("expected an expression clause");
    const where = compileQueryFilterToSql92(expression, { protocol: "geoservices" }).where;
    expect(where).toContain("< ");
    expect(where).not.toContain("<=");
    expect(where).not.toMatch(/BETWEEN/i);
    const cql2 = compileQueryFilterToCql2Text(expression, { protocol: "ogc-features" }, () => "");
    expect(cql2).toContain("< ");
    expect(cql2).not.toContain("<=");
    expect(cql2).not.toMatch(/BETWEEN/i);
  });

  it("excludes the window end in the runtime style filter", () => {
    if (!expression) throw new Error("expected an expression clause");
    expect(compileRuntimeStyleFilter([{ id: "time", owner: { kind: "map", id: "slider" }, expression }])).toEqual([
      "all",
      [">=", ["get", "opened"], new Date(day1).toISOString()],
      ["<", ["get", "opened"], new Date(day2).toISOString()],
    ]);
  });
});
