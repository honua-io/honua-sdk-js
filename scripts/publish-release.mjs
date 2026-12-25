// Publish the packages that pack-release.mjs packed. With --dry-run, npm does everything but the upload.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { PACKED_LIST, distTag, runNpm } from "./lib/release-packages.mjs";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { "dry-run": { type: "boolean" } } });
const isDryRun = values["dry-run"] ?? false;
const folder = resolve(positionals[0] ?? assert.fail("Name the folder with the packed packages"));
const published = join(folder, "published.tsv");

/** Ask the registry for a package, or for one version of it. An answer that is not a clear yes or no stops everything. */
function isInRegistry(spec) {
  try {
    return runNpm(["view", spec, "name"], { stdio: "pipe" }).trim() !== "";
  } catch (error) {
    if (error.stderr?.includes("E404")) return false;
    throw error;
  }
}

/** A workflow can publish only packages that npm knows, so a missing one would leave a release half published. */
function requireKnownPackages(names) {
  const missing = names.filter((name) => !isInRegistry(name));
  if (!missing.length) return;
  const problem = `${missing.join(", ")} must be created on npm before a workflow can publish it. See CONTRIBUTING.md`;
  if (!isDryRun) throw new Error(problem);
  console.log(`::warning::${problem}`);
}

/** Whether the registry serves the exact tarball bytes packed by this run. */
function matchesRegistryIntegrity(spec, filePath) {
  const registryIntegrity = runNpm(["view", spec, "dist.integrity"], { stdio: "pipe" }).trim();
  const localIntegrity = `sha512-${createHash("sha512").update(readFileSync(filePath)).digest("base64")}`;
  return registryIntegrity !== "" && registryIntegrity === localIntegrity;
}

function publish({ name, version, filename }) {
  const spec = `${name}@${version}`;
  const filePath = join(folder, filename);
  if (isInRegistry(spec)) {
    if (!isDryRun && matchesRegistryIntegrity(spec, filePath)) {
      appendFileSync(published, `${[name, version, filename].join("\t")}\n`);
      console.log(`${spec} is already published with matching integrity; recording for attestation`);
    } else {
      console.log(`${spec} is already published`);
    }
    return;
  }
  const options = ["--access", "public", "--tag", distTag(version), ...(isDryRun ? ["--dry-run"] : [])];
  runNpm(["publish", filePath, ...options], { stdio: "inherit" });
  if (!isDryRun) appendFileSync(published, `${[name, version, filename].join("\t")}\n`);
  console.log(`${isDryRun ? "Checked" : "Published"} ${spec} for the tag ${distTag(version)}`);
}

if (!isDryRun && !process.env.ACTIONS_ID_TOKEN_REQUEST_URL) {
  throw new Error("Only the publish workflow can publish: npm accepts its identity token and no password");
}
const packed = JSON.parse(readFileSync(join(folder, PACKED_LIST), "utf8"));
requireKnownPackages(packed.map(({ name }) => name));
writeFileSync(published, "");
for (const entry of packed) publish(entry);
