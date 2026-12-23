import { evaluateFilter } from "@honua/sdk";
import { groupByStoredValue, storedValueFilter } from "@honua/sdk/cartography";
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
