import { type FilterExpr, HonuaValidationError, compileFilter } from "@honua/sdk";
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

/** Persian and Hindi words hold a joiner or a non-joiner, and the undertie is a connector. */
const JOINED = ["\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645", "\u0915\u094d\u200d\u0937", "a\u203fb"];

describe("a field name with a joiner", () => {
  it.each(JOINED)("is accepted by OData: %s", (field) => {
    expect(compileODataFilter({ op: "isNull", field })).toBe(`${field} eq null`);
  });

  it.each(JOINED)("is accepted in quotes by SQL and CQL2: %s", (field) => {
    for (const dialect of ["sql", "cql2"] as const)
      expect(compileFilter({ op: "isNull", field }, dialect)).toBe(`"${field}" IS NULL`);
  });

  it.each(['a"b', " a", "a ", "a  b", "\u200da", "a;b"])("is refused where it is not a name: %j", (field) => {
    for (const dialect of ["sql", "cql2"] as const)
      expect(() => compileFilter({ op: "isNull", field }, dialect)).toThrow("Invalid filter field name");
  });

  it("quotes a field name with a single internal space in SQL and CQL2", () => {
    for (const dialect of ["sql", "cql2"] as const)
      expect(compileFilter({ op: "isNull", field: "a b" }, dialect)).toBe('"a b" IS NULL');
  });
});
