import { type FilterExpr, HonuaValidationError } from "@honua/sdk";
import { compileODataFilter } from "@honua/sdk/odata";
import { describe, expect, it } from "vitest";

const NAME = "a eq 1 or b";
const EXPRESSIONS: readonly FilterExpr[] = [
  { op: "eq", field: NAME, value: 2 },
  ...(["gt", "gte", "lt", "lte"] as const).flatMap((op): FilterExpr[] => [
    { op, field: NAME, value: 2 },
    { op, field: "a", per: NAME, value: 2 },
  ]),
  { op: "like", field: NAME, value: "%x%" },
  { op: "in", field: NAME, values: [1] },
  { op: "between", field: NAME, min: 1, max: 2 },
  { op: "isNull", field: NAME },
  { op: "isNotNull", field: NAME },
];

describe("an OData filter refuses text that is not a property name", () => {
  it.each(EXPRESSIONS)("in %j", (expression) => {
    expect(() => compileODataFilter(expression)).toThrow(HonuaValidationError);
    expect(() => compileODataFilter({ op: "and", exprs: [{ op: "not", expr: expression }] })).toThrow(NAME);
  });

  it.each(["", "a b", "a'", "a)", "1a", "a/", "a,b", "a\n"])("as %j", (field) => {
    expect(() => compileODataFilter({ op: "isNull", field })).toThrow(HonuaValidationError);
  });
});

it.each(["zone", "_id", "Zone2", "Address/City", "Honua.Parcel/Name", "$it/Name", "Items/$count", "Größe", "名前"])(
  "accepts the property %s",
  (field) => {
    expect(compileODataFilter({ op: "eq", field, value: 1 })).toBe(`${field} eq 1`);
  },
);
