import { type FilterExpr, filter } from "@honua/sdk";

/** The rows of `visits.parquet` and `visits.fgb` as every source has to return them. */
export const VISITS = [
  { id: 1, amount: 5, day: "2026-01-01", seen: "2026-01-01T00:00:00Z" },
  { id: 2, amount: 9007199254740991, day: "2026-02-28", seen: "2026-02-28T12:30:00.250Z" },
  { id: 3, amount: "9007199254740992", day: null, seen: null },
  { id: "9007199254740993", amount: "9007199254740993", day: "2026-03-01", seen: "2026-03-01T08:00:00Z" },
  { id: "9007199254740995", amount: "-9007199254740993", day: "1969-12-31", seen: "1969-12-31T23:59:59Z" },
];

export interface VisitCase {
  readonly name: string;
  readonly expr: FilterExpr;
  readonly ids: readonly (number | string)[];
}

export const VISIT_CASES: readonly VisitCase[] = [
  { name: "a small id", expr: filter.eq("id", 1), ids: [1] },
  { name: "a large id", expr: filter.eq("id", "9007199254740993"), ids: ["9007199254740993"] },
  { name: "a large id that no row has", expr: filter.eq("id", "9007199254740994"), ids: [] },
  {
    name: "a list of ids",
    expr: filter.in("id", [2, "9007199254740995", "9007199254740994"]),
    ids: [2, "9007199254740995"],
  },
  {
    name: "large numbers between two others",
    expr: filter.between("amount", "9007199254740992", "9007199254740993"),
    ids: [3, "9007199254740993"],
  },
  { name: "numbers above a large one", expr: filter.gt("amount", "9007199254740992"), ids: ["9007199254740993"] },
  { name: "numbers below a small one", expr: filter.lt("amount", 0), ids: ["9007199254740995"] },
  { name: "one day", expr: filter.eq("day", "2026-01-01"), ids: [1] },
  {
    name: "days in a list",
    expr: filter.in("day", ["1969-12-31", "2026-03-01"]),
    ids: ["9007199254740993", "9007199254740995"],
  },
  { name: "days between two others", expr: filter.between("day", "2026-01-01", "2026-02-28"), ids: [1, 2] },
  { name: "one instant", expr: filter.eq("seen", "2026-02-28T12:30:00.250Z"), ids: [2] },
  {
    name: "instants between two others",
    expr: filter.between("seen", "2026-01-01T00:00:00Z", "2026-02-28T12:30:00.250Z"),
    ids: [1, 2],
  },
];
