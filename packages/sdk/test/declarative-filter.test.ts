import { HonuaValidationError, evaluateFilter, filter } from "@honua/sdk";
import { parseDeclarativeFilter } from "@honua/sdk/cartography";
import { expect, it } from "vitest";

const FIELDS = [
  { name: "zone", type: "string" },
  { name: "area", type: "number" },
] as const;

it.each([
  ["zone=00123", filter.eq("zone", "00123")],
  ["zone=1E5", filter.eq("zone", "1E5")],
  ["zone=12345678901234567890", filter.eq("zone", "12345678901234567890")],
  ['zone="12"', filter.eq("zone", "12")],
  ["zone='12'", filter.eq("zone", "12")],
  ["zone=00123|00456", filter.in("zone", ["00123", "00456"])],
  ["zone!=00123", filter.neq("zone", "00123")],
  ["area>=500", filter.gte("area", 500)],
  ["area<-0.5", filter.lt("area", -0.5)],
  ["open=true", filter.eq("open", true)],
  ['open="true"', filter.eq("open", "true")],
  ["status=open|", filter.eq("status", "open")],
  ["status!=|'open'", filter.neq("status", "open")],
])("a declarative filter keeps the value of %s as it is written", (text, expected) => {
  expect(parseDeclarativeFilter(text)).toEqual(expected);
});

it("a declarative filter gives a value the type of its field", () => {
  expect(parseDeclarativeFilter("zone=12; area=12", FIELDS)).toEqual(
    filter.and(filter.eq("zone", "12"), filter.eq("area", 12)),
  );
  expect(parseDeclarativeFilter('area="012"', FIELDS)).toEqual(filter.eq("area", 12));
});

it("a declarative filter selects the rows that have the code", () => {
  const rows = ["00123", "123", "00456"].map((zone) => ({ zone }));
  const selected = (text: string) => rows.filter((row) => evaluateFilter(row, parseDeclarativeFilter(text)!));
  expect(selected("zone=00123")).toEqual([{ zone: "00123" }]);
  expect(selected('zone="123"')).toEqual([{ zone: "123" }]);
});

it("a declarative filter reads separators inside quotes as a part of the value", () => {
  expect(parseDeclarativeFilter(`name="Mill; Main"; owner='A|B'|C`)).toEqual(
    filter.and(filter.eq("name", "Mill; Main"), filter.in("owner", ["A|B", "C"])),
  );
});

it.each(["zone", "zone=", "=12", "area>=500; status open", "area => 5", "zone~", "zone=|", "zone in (1,2)"])(
  "a declarative filter refuses %s instead of leaving out a condition",
  (text) => {
    expect(() => parseDeclarativeFilter(text)).toThrow(HonuaValidationError);
  },
);

it.each(["", "  ", "none", "clear", null, undefined])("a declarative filter reads %s as no filter", (text) => {
  expect(parseDeclarativeFilter(text)).toBeNull();
});

it("a declarative filter keeps every digit of a long whole number in a number field", () => {
  const fields = [{ name: "code", type: "number" }] as const;
  expect(parseDeclarativeFilter("code=9007199254740993", fields)).toEqual(filter.eq("code", "9007199254740993"));
  expect(parseDeclarativeFilter("code>=9007199254740991", fields)).toEqual(filter.gte("code", 9007199254740991));
});

it("a declarative filter for a part of a value equals a number, which has no text to look in", () => {
  expect(parseDeclarativeFilter("area~5", FIELDS)).toEqual(filter.eq("area", 5));
  expect(parseDeclarativeFilter("zone~5", FIELDS)).toEqual(filter.like("zone", "%5%"));
  expect(parseDeclarativeFilter("other~5", FIELDS)).toEqual(filter.like("other", "%5%"));
});
