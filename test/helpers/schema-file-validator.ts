import { readFileSync } from "node:fs";

import Ajv2020 from "ajv/dist/2020.js";

/** Compile a repository JSON Schema (draft 2020-12) file into a validator. */
export function compileSchemaFile(path: string) {
  return new Ajv2020.default({ strict: false }).compile(JSON.parse(readFileSync(path, "utf8")));
}
