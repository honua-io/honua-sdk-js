import { type SourceField, evaluateFilter, filter } from "@honua/sdk";
import { filterFeaturesBySearch, inferFields, searchFilter, typedNumber } from "@honua/sdk/cartography";
import { expect, it } from "vitest";

const ID = "b2dda408-7670-2a47-3e4a-b72b421d56f0";
const FIELDS: readonly SourceField[] = [
  { name: "name", type: "string" },
  { name: "rank", type: "number" },
  { name: "isOpen", type: "boolean" },
  { name: "observed", type: "date" },
  { name: "key", type: "guid" },
  { name: "shape", type: "geometry" },
  { name: "photo", type: "unknown" },
  { name: "tags", type: "json" },
];
const KEYS = [ID, `{${ID}}`, ID.toUpperCase(), `{${ID.toUpperCase()}}`];
const nameHas = (text: string) => filter.containsText("name", text);
const observedFrom = (start: string, end: string) =>
  filter.and(filter.gte("observed", start), filter.lt("observed", end));

it.each([
  ["mill", nameHas("mill")],
  [" 5 ", filter.or(nameHas("5"), filter.eq("rank", 5))],
  ["-2.5", filter.or(nameHas("-2.5"), filter.eq("rank", -2.5))],
  ["9007199254740991", filter.or(nameHas("9007199254740991"), filter.eq("rank", 9007199254740991))],
  ["1e3", nameHas("1e3")],
  ["True", filter.or(nameHas("True"), filter.eq("isOpen", true))],
  ["2024-02", filter.or(nameHas("2024-02"), observedFrom("2024-02-01", "2024-03-01"))],
  ["2024-12", filter.or(nameHas("2024-12"), observedFrom("2024-12-01", "2025-01-01"))],
  ["2024-02-29", filter.or(nameHas("2024-02-29"), observedFrom("2024-02-29", "2024-03-01"))],
  ["2024", filter.or(nameHas("2024"), filter.eq("rank", 2024), observedFrom("2024-01-01", "2025-01-01"))],
  ["2024-13", nameHas("2024-13")],
  ["2024-02-31", nameHas("2024-02-31")],
  [`{${ID}}`, filter.or(nameHas(`{${ID}}`), filter.in("key", KEYS))],
  [ID.toUpperCase(), filter.or(nameHas(ID.toUpperCase()), filter.in("key", KEYS))],
])("searches every field for %s with a condition that fits its type", (text, expected) => {
  expect(searchFilter(text, FIELDS)).toEqual(expected);
});

it("keeps every digit of a long whole number", () => {
  const long = "9007199254740993";
  expect(searchFilter(long, FIELDS)).toEqual(filter.or(nameHas(long), filter.in("rank", [long])));
  expect(["-9007199254740993", "+9007199254740993"].map(typedNumber)).toEqual(["-9007199254740993", long]);
  expect(["9007199254740991", "0.5", "1e3", "1e20"].map(typedNumber)).toEqual([9007199254740991, 0.5, 1000, 1e20]);
  expect(["x", "", "0x10", "1e999"].map(typedNumber)).toEqual([null, null, null, null]);
});

it("takes a field with some whole numbers that are too long for a number for a number field", () => {
  const row = (code: unknown) => ({ type: "Feature" as const, geometry: null, properties: { code } });
  const typesOf = (...codes: unknown[]) => inferFields(codes.map(row))[0].type;
  expect(typesOf(7, "9007199254740993")).toBe("number");
  expect(typesOf("9007199254740993", 7)).toBe("number");
  expect(typesOf("9007199254740993", "a7")).toBe("string");
  expect(typesOf("9007199254740993")).toBe("string");
});

it("takes a field of an unknown type for text when there is no other", () => {
  const shape = { name: "shape", type: "geometry" } as const;
  expect(searchFilter("mill", [shape, { name: "photo", type: "unknown" }])).toEqual(
    filter.containsText("photo", "mill"),
  );
  expect(searchFilter("mill", [{ name: "photo", type: "unknown" }])).toEqual(filter.containsText("photo", "mill"));
});

it("has no condition for an empty text, and selects nothing where no field can hold the text", () => {
  expect(searchFilter("  ", FIELDS)).toBeNull();
  const [, rank] = FIELDS;
  const condition = searchFilter("mill", [rank])!;
  expect(evaluateFilter({ rank: 5 }, condition)).toBe(false);
});

it.each([
  ["100%", ["100% cotton"]],
  ["a_b", ["a_b"]],
  ["ŌPŪNAKE", ["Ōpūnake"]],
  ["\\", ["back\\slash"]],
  ["", ["100% cotton", "1000 cotton", "a_b", "axb", "Ōpūnake", "back\\slash"]],
])("takes %s as it is written, in upper or lower case", (text, found) => {
  const names = ["100% cotton", "1000 cotton", "a_b", "axb", "Ōpūnake", "back\\slash"];
  const features = names.map((name) => ({ type: "Feature" as const, geometry: null, properties: { name } }));
  expect(filterFeaturesBySearch(features, text).map(({ properties }) => properties.name)).toEqual(found);
});

it.each<[string, readonly unknown[], number]>([
  ["12a", [12, "12A"], 1],
  ["mill", [...Array.from({ length: 70 }, () => "2024-01-05"), "Mill"], 1],
  ["pier", [...Array.from({ length: 70 }, () => null), "Pier"], 1],
])("finds %s in rows of which only some show the kind of the field", (text, values, count) => {
  const features = values.map((place) => ({ type: "Feature" as const, geometry: null, properties: { place } }));
  expect(filterFeaturesBySearch(features, text)).toHaveLength(count);
});

it("leaves lists and objects out in the browser too, where a server could not search them", () => {
  const rows = [{ name: "Harbor", tags: ["Mill"] }, { name: "Mill" }];
  const features = rows.map((properties) => ({ type: "Feature" as const, geometry: null, properties }));
  expect(filterFeaturesBySearch(features, "mill")).toEqual([features[1]]);
});

it("counts a truth value as the number by which its server stores it", () => {
  expect(evaluateFilter({ enabled: true }, filter.eq("enabled", 1))).toBe(true);
  expect(evaluateFilter({ enabled: false }, filter.eq("enabled", 1))).toBe(false);
});

it("infers dates and unique ids only where every value is one", () => {
  const rows = [
    { day: "2024-01-05", key: ID, mixed: "2024-01-05", note: null, size: 1 },
    { day: "2024-01-06T10:00:00Z", key: ID, mixed: "unknown", note: "text", size: 2 },
  ];
  const features = rows.map((properties) => ({ type: "Feature" as const, geometry: null, properties }));
  expect(Object.fromEntries(inferFields(features).map(({ name, type }) => [name, type]))).toEqual({
    day: "date",
    key: "guid",
    mixed: "string",
    note: "string",
    size: "number",
  });
});

it("finds an id with and without the braces in which some servers write it", () => {
  const stored = [ID, `{${ID.toUpperCase()}}`];
  const rows = stored.map((key) => ({ type: "Feature" as const, geometry: null, properties: { key } }));
  const fields = [{ name: "key", type: "guid" }] as const;
  for (const typed of [ID, `{${ID}}`, ID.toUpperCase()])
    expect(filterFeaturesBySearch(rows, typed, fields)).toEqual(rows);
});

it("reads a long run of digits that is no number at once", () => {
  const started = performance.now();
  expect(typedNumber(`${"0".repeat(100_000)}x`)).toBeNull();
  expect(performance.now() - started).toBeLessThan(1000);
});
