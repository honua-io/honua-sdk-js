import { type HonuaQuery, createHonua, evaluateFilter, filter } from "@honua/sdk";
import { expect, it } from "vitest";
import { utcText } from "../src/cell-value.js";

const ROWS = [
  { parcel: "small", size: 12, sold: "2026-01-01", note: "9007199254740993", rate: 1.5 },
  { parcel: "large", size: "9007199254740993", sold: "2026-01-01T00:00:00Z", note: "A-1", rate: 2 },
  { parcel: "larger", size: "9007199254740995", sold: "2026-01-02T09:00:00+10:00", note: null, rate: null },
];

async function parcelsFor(query: HonuaQuery) {
  await using honua = createHonua();
  const features = ROWS.map((properties, id) => ({ type: "Feature" as const, id, geometry: null, properties }));
  const { features: found } = await (await honua.open({ features })).query(query);
  return found.map(({ properties }) => properties.parcel);
}

it.each([
  ["size = 9007199254740993", ["large"]],
  ["size = 9007199254740992", []],
  ["size <> 9007199254740993", ["small", "larger"]],
  ["size > 9007199254740993", ["larger"]],
  ["size <= 9007199254740993", ["small", "large"]],
  ["size BETWEEN 12 AND 9007199254740994", ["small", "large"]],
  ["size IN (12, 9007199254740995)", ["small", "larger"]],
  ["size NOT IN (12, 9007199254740995)", ["large"]],
  ["sold = '2026-01-01'", ["small", "large"]],
  ["sold > '2026-01-01T12:00:00Z'", ["larger"]],
  ["size = 009007199254740993", ["large"]],
  ["sold = '2026-01-01T05:30:00+0530'", ["small", "large"]],
  ["sold < '2026-01-01T00:00:00.000001Z'", ["small", "large"]],
  ["sold = '2025-12-32'", []],
  ["note < 5", []],
  ["note < 'B'", ["small", "large"]],
  ["rate >= 1.5", ["small", "large"]],
])("where %s", async (where, parcels) => {
  expect(await parcelsFor({ where })).toEqual(parcels);
});

it("sorts whole numbers by their value and puts missing values last", async () => {
  expect(await parcelsFor({ orderBy: [{ field: "size", dir: "desc" }] })).toEqual(["larger", "large", "small"]);
  expect(await parcelsFor({ orderBy: [{ field: "rate" }] })).toEqual(["small", "large", "larger"]);
});

it("keeps text and numbers apart, and does not order a truth value with a number", () => {
  expect(evaluateFilter({ code: "3" }, filter.eq("code", 3))).toBe(false);
  expect(evaluateFilter({ open: true }, filter.gt("open", 0))).toBe(false);
  expect(evaluateFilter({ open: true }, filter.in("open", [true]))).toBe(true);
  expect(evaluateFilter({ day: "2026-03-02" }, filter.eq("day", "2026-02-30"))).toBe(false);
  expect(evaluateFilter({ end: "9999-12-31T23:59:59-05:00" }, filter.gt("end", "2026-01-01T00:00:00Z"))).toBe(true);
  expect(evaluateFilter({ code: "100" }, filter.lt("code", 200))).toBe(true);
  expect(evaluateFilter({ code: "9007199254740993" }, filter.gt("code", 9007199254740992))).toBe(true);
});

it("finds an edited feature by an id above 2^53", async () => {
  await using honua = createHonua();
  const id = "9007199254740993";
  const source = await honua.open({ features: [{ type: "Feature", id, geometry: null, properties: { name: "old" } }] });
  await source.applyEdits({ updates: [{ type: "Feature", id, properties: { name: "new", seen: new Date(0) } }] });
  const [{ properties }] = (await source.query()).features;
  expect(properties).toEqual({ name: "new", seen: "1970-01-01T00:00:00Z" });
});

it.each([
  ["2026-01-01T02:00:00+02:00", "2026-01-01T00:00:00Z"],
  ["2026-01-01T00:00:00.250Z", "2026-01-01T00:00:00.250Z"],
  ["2026-01-01T00:00:00.123456Z", "2026-01-01T00:00:00.123456Z"],
  ["2026-02-30T00:00:00Z", "2026-02-30T00:00:00Z"],
  ["2026-01-01T00:00:00", "2026-01-01T00:00:00"],
  ["2026-01-01", "2026-01-01"],
])("writes the instant %s as %s", (text, utc) => {
  expect(utcText(text)).toBe(utc);
});
