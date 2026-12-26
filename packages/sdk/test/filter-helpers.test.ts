import { HonuaValidationError, compileFilter, evaluateFilter } from "@honua/sdk";
import { circleWithinDistance, dateAfter, dateBefore, dateDuring, withinDistanceQuery } from "@honua/sdk/query";
import { expect, it } from "vitest";

it("builds UTC ISO-8601 date filters that compile to SQL/CQL2 and evaluate in memory", () => {
  const row = { type: "Feature" as const, geometry: null, properties: { updated: "2026-06-15T12:00:00.000Z" } };
  const before = dateBefore("updated", new Date("2026-07-01T00:00:00Z"));
  const after = dateAfter("updated", "2026-06-01T00:00:00Z");
  const during = dateDuring("updated", "2026-06-01T00:00:00Z", "2026-06-30T00:00:00Z");
  expect(compileFilter(before, "sql")).toBe(`"updated" < '2026-07-01T00:00:00.000Z'`);
  expect(compileFilter(after, "cql2")).toBe(`updated > '2026-06-01T00:00:00.000Z'`);
  expect(evaluateFilter(row, before)).toBe(true);
  expect(evaluateFilter(row, after)).toBe(true);
  expect(evaluateFilter(row, during)).toBe(true);
  expect(() => dateBefore("updated", "not-a-date")).toThrow(HonuaValidationError);
  expect(() => dateDuring("updated", "2026-07-01T00:00:00Z", "2026-06-01T00:00:00Z")).toThrow(HonuaValidationError);
});

it("builds closed within-distance polygon queries and rejects invalid inputs", () => {
  const circle = circleWithinDistance([-156.5, 20.8], 1000, 16);
  expect(circle.type).toBe("Polygon");
  if (circle.type === "Polygon") {
    expect(circle.coordinates[0]).toHaveLength(17);
    expect(circle.coordinates[0][0]).toEqual(circle.coordinates[0][16]);
  }
  const query = withinDistanceQuery([-156.5, 20.8], 500, { limit: 10 });
  expect(query.limit).toBe(10);
  expect(query.intersects?.type).toBe("Polygon");
  expect(() => circleWithinDistance([200, 20], 500)).toThrow(HonuaValidationError);
  expect(() => circleWithinDistance([-156.5, 20.8], -10)).toThrow(HonuaValidationError);
});
