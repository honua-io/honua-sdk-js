#!/usr/bin/env node

/**
 * Compiles `schemas/honua-map-package.v1.json` into a zero-dependency
 * standalone Ajv validator at `src/runtime/generated/map-package-schema-validator.ts`.
 *
 * `validateMapDocument` calls that validator, so the JSON Schema is the single
 * structural source of truth for the canonical map artifact rather than a
 * parallel prose description of one. The shared compile steps live in
 * `scripts/lib/standalone-schema-validator.mjs`.
 *
 *   node scripts/generate-map-package-validator.mjs           # write
 *   node scripts/generate-map-package-validator.mjs --check    # fail on drift
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  readSchema,
  renderStandaloneValidator,
  thirdPartyLicenseNotice,
  verifyThirdPartyNotice,
  writeOrCheckOutputs,
} from "./lib/standalone-schema-validator.mjs";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(SCRIPT_DIR, "..");
const SCHEMA_PATH = path.join(PROJECT_ROOT, "schemas", "honua-map-package.v1.json");
const GENERATED_DIR = path.join(PROJECT_ROOT, "src", "runtime", "generated");
const OUTPUT_PATH = path.join(GENERATED_DIR, "map-package-schema-validator.ts");
const META_PATH = path.join(GENERATED_DIR, "map-package-schema-meta.ts");
const ARTIFACT_NAME = "Honua MapPackage";
const check = process.argv.includes("--check");

const { schema, sha256: schemaSha256 } = readSchema(SCHEMA_PATH);

if (schema.$id !== "https://honua.io/schemas/honua-map-package.v1.json") {
  throw new Error(`Unexpected $id in ${path.relative(PROJECT_ROOT, SCHEMA_PATH)}: ${schema.$id}`);
}
if (schema.properties?.format?.const !== "honua_map_package.v1") {
  throw new Error("The map-package schema must pin format to the canonical honua_map_package.v1 const");
}

const generated = await renderStandaloneValidator({
  schema,
  sha256: schemaSha256,
  schemaLabel: "schemas/honua-map-package.v1.json",
  artifactName: ARTIFACT_NAME,
  generateCommand: "npm run map-package-schema:generate",
});

// A second, tiny artifact: the enumerations the runtime needs to reason about
// as *values* rather than as a validation pass. Emitting them here is what
// lets `map-package-validation.ts` stop hand-maintaining a protocol list that
// could silently disagree with the schema, and lets the drift test compare the
// schema's enums against the TypeScript unions.
const meta = [
  "// Generated from schemas/honua-map-package.v1.json. Do not edit.",
  '// Run "npm run map-package-schema:generate" after changing the schema.',
  "",
  "/** `$id` of the schema this projection was generated from. */",
  `export const HONUA_MAP_PACKAGE_SCHEMA_ID = ${JSON.stringify(schema.$id)} as const;`,
  "",
  "/** sha256 of the schema bytes, so a drifted projection is identifiable. */",
  `export const HONUA_MAP_PACKAGE_SCHEMA_SHA256 = ${JSON.stringify(schemaSha256)} as const;`,
  "",
  "/** Every `SourceBinding.protocol` value the schema admits. */",
  `export const HONUA_MAP_PACKAGE_SCHEMA_PROTOCOLS = ${JSON.stringify(
    schema.$defs.sourceBinding.properties.protocol.enum,
  )} as const;`,
  "",
  "/** Every `status` value the schema admits (server-produced; see the schema). */",
  `export const HONUA_MAP_PACKAGE_SCHEMA_STATUSES = ${JSON.stringify(schema.properties.status.enum)} as const;`,
  "",
  "/** Top-level properties the schema requires. */",
  `export const HONUA_MAP_PACKAGE_SCHEMA_REQUIRED = ${JSON.stringify(schema.required)} as const;`,
  "",
].join("\n");

if (check && fs.existsSync(OUTPUT_PATH)) {
  verifyThirdPartyNotice(
    fs.readFileSync(OUTPUT_PATH, "utf8"),
    path.relative(PROJECT_ROOT, OUTPUT_PATH),
    thirdPartyLicenseNotice(ARTIFACT_NAME),
  );
}
if (!check) fs.mkdirSync(GENERATED_DIR, { recursive: true });
writeOrCheckOutputs({
  outputs: [
    { path: OUTPUT_PATH, contents: generated },
    { path: META_PATH, contents: meta },
  ],
  check,
  staleMessage:
    'Generated MapPackage schema artifacts are stale. Run "npm run map-package-schema:generate" and commit the result.',
  okMessage: `mapPackageSchemaValidator=ok sha256:${schemaSha256}`,
});
if (!check) {
  process.stdout.write(
    `wrote ${path.relative(PROJECT_ROOT, OUTPUT_PATH)} + ${path.relative(PROJECT_ROOT, META_PATH)} sha256:${schemaSha256}\n`,
  );
}
