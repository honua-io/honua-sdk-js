import { evaluateFilter } from "@honua/sdk";
import {
  filterOfRule,
  groupByStoredValue,
  groupCategoriesWithOverflow,
  storedValueFilter,
} from "@honua/sdk/cartography";
import { expect, it } from "vitest";

it.each([
  ["one instant in two zones", ["2026-01-05T08:00:00Z", "2026-01-05T10:00:00+02:00", "2026-01-06T08:00:00Z"], 2],
  ["a large whole number and its digits", [2n ** 53n, "9007199254740992", 5], 2],
  ["a date and its text", [new Date("2026-01-05T08:00:00Z"), "2026-01-05T08:00:00Z"], 1],
  ["a number and its text", [3, "3"], 2],
])("groups %s the way a filter finds them", (_name, values, groupCount) => {
  const rows = values.map((seen, id) => ({ id, properties: { seen } }));
  const groups = groupByStoredValue(rows, ({ properties }) => properties.seen);
  expect(groups).toHaveLength(groupCount);
  for (const { storedValues, items } of groups) {
    const expr = storedValueFilter("seen", storedValues);
    expect(rows.filter(({ properties }) => evaluateFilter(properties, expr))).toEqual(items);
  }
});

const SEEN = ["2026-01-05T08:00:00Z", "2026-01-05T10:00:00+02:00", "2026-01-06T08:00:00Z"];

it("gives every text of one instant the color of its legend entry", () => {
  const rows = SEEN.map((seen, id) => ({ type: "Feature" as const, id, geometry: null, properties: { seen } }));
  const { primaryEntries, colorMap } = groupCategoriesWithOverflow(rows, "seen");
  expect(primaryEntries.map(({ count }) => count)).toEqual([2, 1]);
  const [twice, once] = primaryEntries.map(({ color }) => color);
  expect(SEEN.map((seen) => colorMap[seen])).toEqual([twice, twice, once]);
  const inScope = groupCategoriesWithOverflow(rows, "seen", { scopeFeatures: [rows[1]] });
  expect(inScope.primaryEntries.map(({ count }) => count)).toEqual([1, 0]);
  const others = groupCategoriesWithOverflow(rows.toReversed(), "seen", { maxCategories: 1, otherColor: "#abc" });
  expect(Object.values(others.colorMap)).toHaveLength(3);
});

it.each([
  ["Unknown", [null, ""], [0, 1]],
  ["one instant", SEEN.slice(0, 2), [2, 3]],
])("leaves the rows of %s out with a rule for all others", (category, storedValues, left) => {
  const values = [null, "", ...SEEN];
  const rule = {
    on: "chart.selected",
    action: "setFilter",
    field: "seen",
    op: "neq",
    value: "$event.category",
  } as const;
  const expr = filterOfRule(rule, { type: "chart.selected", category, storedValues });
  const kept = values.flatMap((seen, index) => (expr && evaluateFilter({ seen }, expr) ? [index] : []));
  expect(kept).toEqual(values.map((_, index) => index).filter((index) => !left.includes(index)));
});
