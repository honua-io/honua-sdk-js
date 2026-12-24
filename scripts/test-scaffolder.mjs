// Make an application from each template of the packed scaffolder, with the packed SDK, then compile and build it.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PACKED_LIST } from "./lib/release-packages.mjs";

const SCAFFOLDER = "create-honua-app";
const folder = resolve(process.argv[2] ?? assert.fail("Name the folder with the packed packages"));
const packed = JSON.parse(readFileSync(join(folder, PACKED_LIST), "utf8"));
const work = mkdtempSync(join(tmpdir(), "honua-scaffolder-"));
const run = (command, args, cwd) => execFileSync(command, args, { cwd, stdio: "inherit" });

/** Take our packages from the tarballs, because the registry does not have this version yet. */
function usePackedPackages(app) {
  const file = join(app, "package.json");
  const manifest = JSON.parse(readFileSync(file, "utf8"));
  const own = packed.filter(({ name }) => name in manifest.dependencies);
  assert.deepEqual(
    own.map(({ name }) => manifest.dependencies[name]),
    own.map(({ version }) => version),
    "The template uses another version of the SDK than the one being released",
  );
  assert.notEqual(own.length, 0, "The template does not use the SDK");
  for (const { name, filename } of own) manifest.dependencies[name] = `file:${join(folder, filename)}`;
  writeFileSync(file, JSON.stringify(manifest));
}

function testTemplate(cli, template) {
  run(process.execPath, [cli, template, "--template", template], work);
  const app = join(work, template);
  usePackedPackages(app);
  run("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund", "--prefer-offline"], app);
  run("npm", ["run", "typecheck"], app);
  run("npm", ["run", "build"], app);
}

try {
  const { filename } = packed.find(({ name }) => name === SCAFFOLDER);
  run("tar", ["-xzf", join(folder, filename)], work);
  const { TEMPLATES } = await import(join(work, "package/lib/templates.mjs"));
  for (const { id } of TEMPLATES) testTemplate(join(work, "package/bin/create-honua-app.mjs"), id);
  console.log(`Every template of ${SCAFFOLDER} compiles and builds with the packed SDK`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
