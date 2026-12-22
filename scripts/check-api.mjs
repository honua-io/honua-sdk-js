import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";

const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const hash = (data) => createHash("sha256").update(data).digest("hex");
const fixture = "packages/sdk/test/fixtures/sdk-contract/behavior.v1";
assert.equal(
  readFileSync(`${fixture}.sha256`, "utf8").trim(),
  `${hash(readFileSync(`${fixture}.json`))}  behavior.v1.json`,
);
const coverage = read("config/sdk-coverage.v1.json");
const protocol = read("config/protocol-certification.v1.json");
const entries = new Map();
for (const dir of ["sdk", "ui"]) {
  const pkg = read(`packages/${dir}/package.json`);
  assert.deepEqual(coverage[dir], { package: pkg.name, version: pkg.version });
  for (const [path, entry] of Object.entries(pkg.exports)) {
    entries.set(pkg.name + path.slice(1), resolve("packages", dir, entry.types));
  }
}
const program = ts.createProgram([...entries.values()], {
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.NodeNext,
  skipLibCheck: true,
});
const checker = program.getTypeChecker();
const snapshot = {};
const normalize = (name) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
const terms = read("config/retired-terms.v1.json").rules;
function checkName(name) {
  for (const { literal, replacement } of terms) {
    if (normalize(name).includes(normalize(literal)))
      throw new Error(`${name} uses retired vocabulary. Use ${replacement}`);
  }
}
const exportsByName = new Set();
for (const [path, file] of entries) {
  const moduleSymbol = checker.getSymbolAtLocation(program.getSourceFile(file));
  const signatures = {};
  for (const item of checker.getExportsOfModule(moduleSymbol)) {
    checkName(item.name);
    if (path === "@honua/sdk" || path.startsWith("@honua/sdk/")) exportsByName.add(item.name);
    const symbol = item.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(item) : item;
    const declarations = symbol.getDeclarations();
    assert.ok(declarations?.length, `Missing declaration for ${path} ${item.name}`);
    for (const declaration of declarations) {
      for (const member of declaration.members ?? []) if (member.name) checkName(member.name.getText());
    }
    signatures[item.name] = hash(declarations.map((d) => d.getText()).join("\n"));
  }
  snapshot[path] = Object.fromEntries(Object.entries(signatures).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}
const keys = new Set();
for (const row of coverage.capabilities) {
  assert.ok(!keys.has(row.key), `Duplicate capability ${row.key}`);
  keys.add(row.key);
  assert.ok(row.entrypoints.length && row.evidence.length);
  for (const entry of row.entrypoints) assert.ok(exportsByName.has(entry), `Missing SDK export ${entry}`);
  for (const test of row.evidence) assert.ok(readFileSync(test, "utf8").length > 0);
}
assert.equal(protocol.canonicalClient, coverage.sdk.package);
assert.equal(protocol.clientVersion, coverage.sdk.version);
for (const op of protocol.operations) assert.ok(keys.has(op.capability_key), `Undeclared operation ${op.operation}`);
const file = "config/public-api.v1.json";
if (process.argv.includes("--write")) writeFileSync(file, `${JSON.stringify(snapshot, null, 2)}\n`);
else
  assert.deepEqual(
    snapshot,
    read(file),
    "Public API changed. Review the declaration diff and run node scripts/check-api.mjs --write",
  );
console.log("Checked", entries.size, "public entry points and", keys.size, "source declarations.");
