#!/usr/bin/env node

/**
 * Compiles `schemas/honua-dashboard-package.v1.json` into a zero-dependency
 * standalone validator at `src/studio/generated/dashboard-package-schema-validator.ts`,
 * plus the enumerations `validateStudioPackage` reads as values, so the
 * schema is the one structural source for the dashboard package.
 *
 *   node scripts/generate-dashboard-package-validator.mjs           # write
 *   node scripts/generate-dashboard-package-validator.mjs --check    # fail on drift
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { readSchema, renderStandaloneValidator, writeOrCheckOutputs } from "./lib/standalone-schema-validator.mjs";

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCHEMA_LABEL = "schemas/honua-dashboard-package.v1.json";
const GENERATED_DIR = path.join(PROJECT_ROOT, "src", "studio", "generated");
const GENERATE_COMMAND = "npm run dashboard-package-schema:generate";
const check = process.argv.includes("--check");

const { schema, sha256 } = readSchema(path.join(PROJECT_ROOT, SCHEMA_LABEL));
if (schema.$id !== "https://honua.io/schemas/honua-dashboard-package.v1.json") {
  throw new Error(`Unexpected $id in ${SCHEMA_LABEL}: ${schema.$id}`);
}
if (schema.properties?.format?.const !== "honua_dashboard_package.v1") {
  throw new Error("The dashboard-package schema must pin format to the honua_dashboard_package.v1 const");
}

const validator = await renderStandaloneValidator({
  schema,
  sha256,
  schemaLabel: SCHEMA_LABEL,
  artifactName: "Honua dashboard package",
  generateCommand: GENERATE_COMMAND,
});

const constant = (doc, name, value) => [`/** ${doc} */`, `export const ${name} = ${JSON.stringify(value)} as const;`, ""];
const meta = [
  `// Generated from ${SCHEMA_LABEL}. Do not edit.`,
  `// Run "${GENERATE_COMMAND}" after changing the schema.`,
  "",
  ...constant("`$id` of the schema this projection was generated from.", "HONUA_DASHBOARD_PACKAGE_SCHEMA_ID", schema.$id),
  ...constant("sha256 of the schema bytes.", "HONUA_DASHBOARD_PACKAGE_SCHEMA_SHA256", sha256),
  ...constant("Top-level properties the schema requires.", "HONUA_DASHBOARD_PACKAGE_SCHEMA_REQUIRED", schema.required),
  ...constant(
    "Every widget `kind` the schema admits.",
    "HONUA_DASHBOARD_PACKAGE_SCHEMA_WIDGET_KINDS",
    schema.$defs.widget.properties.kind.enum,
  ),
  ...constant(
    "Server-owned lifecycle fields the schema rejects.",
    "HONUA_DASHBOARD_PACKAGE_SCHEMA_SERVER_OWNED_FIELDS",
    schema.$defs.serverOwnedFields.propertyNames.not.enum,
  ),
].join("\n");

if (!check) fs.mkdirSync(GENERATED_DIR, { recursive: true });
writeOrCheckOutputs({
  outputs: [
    { path: path.join(GENERATED_DIR, "dashboard-package-schema-validator.ts"), contents: validator },
    { path: path.join(GENERATED_DIR, "dashboard-package-schema-meta.ts"), contents: meta },
  ],
  check,
  staleMessage: `Generated dashboard-package schema artifacts are stale. Run "${GENERATE_COMMAND}" and commit the result.`,
  okMessage: `dashboardPackageSchemaValidator=ok sha256:${sha256}`,
});
