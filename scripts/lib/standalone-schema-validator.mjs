/**
 * Shared steps for compiling a JSON Schema in `schemas/` into a zero-dependency
 * standalone Ajv validator committed under `src/`. Ajv stays a devDependency:
 * the SDK ships only the precompiled function.
 *
 * @module
 */

import crypto from "node:crypto";
import fs from "node:fs";
import Ajv2020 from "ajv/dist/2020.js";
import standaloneCode from "ajv/dist/standalone/index.js";
import { transform } from "esbuild";

/** The license notice a generated validator must carry, naming the artifact it validates. */
export function thirdPartyLicenseNotice(artifactName) {
  return `/*!
Third-party software notices for the generated ${artifactName} validator

Ajv standalone validator runtime
Copyright (c) 2015-2021 Evgeny Poberezkin

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/`;
}

/**
 * Ajv inlines the compiled schema into the standalone bundle, so the prose in
 * a published schema — which is long on purpose, because the
 * schema is the contract document as well as the validator — would ship in
 * the entrypoint's bundle budget. `title`, `description` and `$comment` carry no
 * validation semantics, so the compilation view drops them. Nothing else is
 * altered.
 *
 * The distinction that matters here is *schema node* versus *property name*.
 * `properties`, `patternProperties` and `$defs` are maps keyed by names chosen
 * by the contract, and a map artifact may legitimately have a property called
 * `title` — `popupBindings[].title` is one. Treating that key as an annotation
 * keyword silently deleted its `{type: "string", maxLength: 512}` subschema
 * from the compiled validator, so the generated function accepted a numeric or
 * 5000-character popup title that the published schema rejects. Recursion
 * therefore descends into those maps by value only, never inspecting their
 * keys. Keywords whose values are plain data (`enum`, `const`, `default`,
 * `examples`) are copied through untouched for the same reason.
 */
const ANNOTATION_KEYWORDS = new Set(["title", "description", "$comment"]);
const SCHEMA_MAP_KEYWORDS = new Set(["properties", "patternProperties", "$defs", "definitions", "dependentSchemas"]);
const OPAQUE_DATA_KEYWORDS = new Set(["enum", "const", "default", "examples"]);

export function stripAnnotations(node) {
  if (Array.isArray(node)) return node.map(stripAnnotations);
  if (node === null || typeof node !== "object") return node;
  const out = {};
  for (const [key, value] of Object.entries(node)) {
    if (ANNOTATION_KEYWORDS.has(key)) continue;
    if (OPAQUE_DATA_KEYWORDS.has(key)) {
      out[key] = value;
    } else if (SCHEMA_MAP_KEYWORDS.has(key)) {
      out[key] = stripAnnotationsFromSchemaMap(value);
    } else {
      out[key] = stripAnnotations(value);
    }
  }
  return out;
}

/** Strips annotations from each subschema of a name-keyed map without reading its keys. */
function stripAnnotationsFromSchemaMap(node) {
  if (node === null || typeof node !== "object" || Array.isArray(node)) return stripAnnotations(node);
  const out = {};
  for (const [name, subschema] of Object.entries(node)) {
    out[name] = stripAnnotations(subschema);
  }
  return out;
}

/** Reads a schema and the sha256 of its exact bytes. */
export function readSchema(schemaPath) {
  const bytes = fs.readFileSync(schemaPath);
  return {
    schema: JSON.parse(bytes.toString("utf8")),
    sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
  };
}

/**
 * The generated validator module: license notice, provenance line and the
 * minified standalone function, exported as the module default.
 */
export async function renderStandaloneValidator({ schema, sha256, schemaLabel, artifactName, generateCommand }) {
  const ajv = new Ajv2020({
    // Emit one required-property loop per object without changing validation diagnostics.
    loopRequired: 0,
    allErrors: true,
    strict: false,
    code: { esm: true, optimize: 2, source: true },
  });
  const validate = ajv.compile(stripAnnotations(schema));
  const standalone = inlineAjvRuntime(standaloneCode(ajv, validate));
  const minified = await transform(standalone, { format: "esm", legalComments: "none", minify: true, target: "es2022" });
  const notice = thirdPartyLicenseNotice(artifactName);
  const generated = [
    "// @ts-nocheck",
    notice,
    `/* Generated from ${schemaLabel}; source sha256:${sha256}.`,
    `   Do not edit. Run "${generateCommand}" after changing the schema. */`,
    minified.code.trim(),
    "",
  ].join("\n");
  verifyThirdPartyNotice(generated, "newly generated validator", notice);
  return generated;
}

/** Writes each output, or with `check` fails when any committed output differs. */
export function writeOrCheckOutputs({ outputs, check, staleMessage, okMessage }) {
  if (check) {
    const stale = outputs.some(({ path: file, contents }) => !fs.existsSync(file) || fs.readFileSync(file, "utf8") !== contents);
    if (stale) {
      process.stderr.write(`${staleMessage}\n`);
      process.exit(1);
    }
    process.stdout.write(`${okMessage}\n`);
    return;
  }
  for (const { path: file, contents } of outputs) fs.writeFileSync(file, contents);
}

/**
 * Inlines the pieces of Ajv's runtime that `standaloneCode` would otherwise
 * reach for with a bare `require("ajv/dist/runtime/…")`.
 *
 * Two independent reasons this has to happen, either of which alone is fatal:
 *
 *  1. **Ajv must never become a runtime dependency.** It is a devDependency;
 *     the SDK ships only the precompiled function. A surviving `require` would
 *     make every consumer of `@honua/sdk-js/runtime` need Ajv installed.
 *  2. **The emitted module is ESM.** Mixing `require` into a file that also
 *     uses top-level `export` makes Node refuse to load it at all
 *     (`ERR_AMBIGUOUS_MODULE_SYNTAX`), which is how this was caught — the split
 *     `@honua/app-platform` package failed to import at verification time.
 *
 * `ucs2length` is the only runtime helper the published schemas pull in (it
 * backs `minLength`/`maxLength` bounds; the PROJJSON schema has none, which is
 * why `generate-projjson-validator.mjs` never had to do this). The body
 * below is Ajv's, MIT-licensed and covered by the notice this file prepends.
 * Any *other* `require` is a hard failure rather than something to paper over:
 * a new one means the schema started using a keyword whose helper also has to
 * be inlined deliberately.
 */
export function inlineAjvRuntime(code) {
  const UCS2LENGTH = [
    "function ajvUcs2length(str) {",
    "  const len = str.length;",
    "  let length = 0;",
    "  let pos = 0;",
    "  let value;",
    "  while (pos < len) {",
    "    length++;",
    "    value = str.charCodeAt(pos++);",
    "    if (value >= 0xd800 && value <= 0xdbff && pos < len) {",
    "      value = str.charCodeAt(pos);",
    "      if ((value & 0xfc00) === 0xdc00) pos++;",
    "    }",
    "  }",
    "  return length;",
    "}",
  ].join("\n");

  let inlined = code;
  if (inlined.includes('require("ajv/dist/runtime/ucs2length").default')) {
    inlined = `${UCS2LENGTH}\n${inlined.replaceAll(
      'require("ajv/dist/runtime/ucs2length").default',
      "ajvUcs2length",
    )}`;
  }

  const leftover = inlined.match(/require\((?:"|')[^"']*(?:"|')\)/g);
  if (leftover) {
    throw new Error(
      `Generated validator still requires Ajv runtime helpers at import time: ${[...new Set(leftover)].join(
        ", ",
      )}. Inline them in inlineAjvRuntime() — the SDK must not depend on ajv at runtime.`,
    );
  }
  return inlined;
}

export function verifyThirdPartyNotice(contents, label, notice) {
  const required = [
    "Copyright (c) 2015-2021 Evgeny Poberezkin",
    "Permission is hereby granted, free of charge, to any person obtaining a copy",
    'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND',
  ];
  if (!contents.startsWith(`// @ts-nocheck\n${notice}\n`)) {
    throw new Error(`${label} does not carry the complete generated-validator third-party license notice`);
  }
  for (const fragment of required) {
    if (!contents.includes(fragment)) {
      throw new Error(`${label} is missing required third-party license text: ${fragment}`);
    }
  }
}
