import { HonuaValidationError } from "@honua/sdk";
import { generateRowTypes } from "@honua/sdk/query";
import { expect, it } from "vitest";

it("generates a strict interface with coded-value unions, nullability, and quoted keys", () => {
  const output = generateRowTypes(
    [
      { name: "zone", type: "string", codedValues: ["R-1", "C-1"], alias: "Zoning Code" },
      { name: "acres", type: "number", nullable: true },
      { name: "is_active", type: "boolean" },
      { name: "street name", type: "string" },
      { name: "shape", type: "geometry" },
    ],
    { typeName: "ParcelRow" },
  );
  expect(output).toContain("export interface ParcelRow extends Record<string, unknown> {");
  expect(output).toContain("/** Zoning Code */");
  expect(output).toContain('readonly zone: "R-1" | "C-1";');
  expect(output).toContain("readonly acres: number | null;");
  expect(output).toContain("readonly is_active: boolean;");
  expect(output).toContain('readonly "street name": string;');
  expect(output).toContain("readonly shape: import('geojson').Geometry | null;");
});

it("handles empty schemas, non-exported declarations, and rejects invalid interface names", () => {
  expect(generateRowTypes([], { typeName: "EmptyRow", exportDeclaration: false })).toBe(
    "interface EmptyRow extends Record<string, unknown> {}\n",
  );
  expect(() => generateRowTypes([], { typeName: "bad-name" })).toThrow(HonuaValidationError);
});
