/**
 * Drift gate between `schemas/honua-dashboard-package.v1.json`, its generated
 * validator, and the TypeScript declarations of the same artifact. The
 * TypeScript is parsed with the compiler API, so a property added on one side
 * only fails here.
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import ts from "typescript";
import { describe, expect, test } from "vitest";

import {
  HONUA_DASHBOARD_PACKAGE_SCHEMA_ID,
  HONUA_DASHBOARD_PACKAGE_SCHEMA_SERVER_OWNED_FIELDS,
  HONUA_DASHBOARD_PACKAGE_SCHEMA_WIDGET_KINDS,
} from "../../src/studio/generated/dashboard-package-schema-meta.js";
import validateAgainstSchema from "../../src/studio/generated/dashboard-package-schema-validator.js";

const read = (relative: string) => fs.readFileSync(new URL(relative, import.meta.url), "utf8");
const schema = JSON.parse(read("../../schemas/honua-dashboard-package.v1.json"));
const studioTypes = read("../../src/studio/types.ts");
const generatedAppTypes = read("../../src/generated-app/manifest.ts");

interface DeclaredProperty {
  readonly optional: boolean;
}

function interfaceProperties(source: string, name: string): Map<string, DeclaredProperty> {
  const file = ts.createSourceFile("types.ts", source, ts.ScriptTarget.ES2022, true);
  const declaration = file.statements.find(
    (statement): statement is ts.InterfaceDeclaration =>
      ts.isInterfaceDeclaration(statement) && statement.name.text === name,
  );
  if (!declaration) throw new Error(`interface ${name} not found`);
  const properties = new Map<string, DeclaredProperty>();
  for (const member of declaration.members) {
    if (!ts.isPropertySignature(member)) continue;
    properties.set(member.name.getText(file), { optional: member.questionToken !== undefined });
  }
  return properties;
}

function unionMembers(source: string, name: string): string[] {
  const file = ts.createSourceFile("types.ts", source, ts.ScriptTarget.ES2022, true);
  const alias = file.statements.find(
    (statement): statement is ts.TypeAliasDeclaration =>
      ts.isTypeAliasDeclaration(statement) && statement.name.text === name,
  );
  if (!alias || !ts.isUnionTypeNode(alias.type)) throw new Error(`union ${name} not found`);
  return alias.type.types.map((member) => (member as ts.LiteralTypeNode).literal.getText(file).slice(1, -1));
}

/** Interface ↔ schema node, compared on property names and requiredness. */
const PAIRS: ReadonlyArray<readonly [string, string, Record<string, unknown>]> = [
  [studioTypes, "HonuaDashboardPackage", schema],
  [generatedAppTypes, "HonuaGeneratedAppDataBinding", schema.$defs.dataBinding],
  [generatedAppTypes, "HonuaGeneratedAppFieldBinding", schema.$defs.fieldBinding],
  [generatedAppTypes, "HonuaGeneratedAppLayout", schema.$defs.layout],
  [generatedAppTypes, "HonuaGeneratedAppWidgetBase", schema.$defs.widget],
];

/** Schema properties with no TypeScript property, each with its reason. */
const SCHEMA_ONLY_PROPERTIES: Readonly<Record<string, readonly string[]>> = {
  // The provenance envelope is read through getPackageProvenance, not a typed field.
  HonuaDashboardPackage: ["provenance"],
};

describe("honua-dashboard-package.v1 schema ↔ TypeScript drift", () => {
  test("the committed generated artifacts are current", () => {
    const result = spawnSync(process.execPath, ["scripts/generate-dashboard-package-validator.mjs", "--check"], {
      encoding: "utf8",
    });
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(HONUA_DASHBOARD_PACKAGE_SCHEMA_ID).toBe(schema.$id);
  });

  test("the generated validator carries no runtime dependency on ajv", () => {
    const generated = read("../../src/studio/generated/dashboard-package-schema-validator.ts");
    expect(generated).not.toMatch(/require\(/);
    expect(generated).not.toMatch(/from\s*["']ajv/);
  });
});

describe("honua-dashboard-package.v1 schema ↔ TypeScript declarations", () => {
  test.each(PAIRS)("%#: interface %s matches its schema node", (source, name, node) => {
    const declared = interfaceProperties(source, name);
    const schemaProperties = Object.keys((node.properties as Record<string, unknown>) ?? {}).filter(
      (property) => !(SCHEMA_ONLY_PROPERTIES[name] ?? []).includes(property),
    );
    expect([...declared.keys()].sort()).toEqual(schemaProperties.sort());
    const required = [...declared].filter(([, property]) => !property.optional).map(([property]) => property);
    expect(required.sort()).toEqual([...((node.required as string[]) ?? [])].sort());
  });

  test("widget kinds agree with the TypeScript union", () => {
    expect([...HONUA_DASHBOARD_PACKAGE_SCHEMA_WIDGET_KINDS].sort()).toEqual(
      unionMembers(generatedAppTypes, "HonuaGeneratedAppWidgetKind").sort(),
    );
  });

  test("no server-owned lifecycle field is an authored property", () => {
    const authored = [...interfaceProperties(studioTypes, "HonuaDashboardPackage").keys()];
    expect(
      authored.filter((field) => HONUA_DASHBOARD_PACKAGE_SCHEMA_SERVER_OWNED_FIELDS.includes(field as never)),
    ).toEqual([]);
  });
});

describe("honua-dashboard-package.v1 generated validator verdicts", () => {
  test("the compiled validator agrees with the published schema", () => {
    const canonical = new Ajv2020({ allErrors: true, strict: false }).compile(schema);
    const valid = {
      packageId: "d1",
      format: "honua_dashboard_package.v1",
      data: { sourceId: "parcels" },
      layout: { kind: "operations-dashboard", widgets: [{ id: "w", kind: "count", title: "Total" }] },
    };
    const cases = [
      null,
      {},
      valid,
      { ...valid, status: "Draft" },
      { ...valid, mapPackage: {} },
      { ...valid, data: { sourceId: "", previewLimit: 0 } },
      { ...valid, layout: { kind: "grid", widgets: [{ id: " ", kind: "gauge", title: 4 }] } },
      { ...valid, extraAuthoredField: { kept: true } },
    ];
    for (const value of cases) expect(validateAgainstSchema(value)).toBe(canonical(value));
  });
});
