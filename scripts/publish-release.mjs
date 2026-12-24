// Publish the packages that pack-release.mjs packed. With --dry-run, npm does everything but the upload.
import assert from "node:assert/strict";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { PACKED_LIST, distTag, runNpm } from "./lib/release-packages.mjs";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { "dry-run": { type: "boolean" } } });
const isDryRun = values["dry-run"] ?? false;
const folder = resolve(positionals[0] ?? assert.fail("Name the folder with the packed packages"));
const published = join(folder, "published.tsv");

function isPublished({ name, version }) {
  try {
    return (
      runNpm(["view", `${name}@${version}`, "version"], { stdio: ["ignore", "pipe", "ignore"] }).trim() === version
    );
  } catch {
    return false;
  }
}

function publish({ name, version, filename }) {
  if (isPublished({ name, version })) {
    console.log(`${name}@${version} is already published`);
    return;
  }
  const options = ["--access", "public", "--tag", distTag(version), ...(isDryRun ? ["--dry-run"] : [])];
  runNpm(["publish", join(folder, filename), ...options], { stdio: "inherit" });
  if (!isDryRun) appendFileSync(published, `${[name, version, filename].join("\t")}\n`);
  console.log(`${isDryRun ? "Checked" : "Published"} ${name}@${version} for the tag ${distTag(version)}`);
}

if (!isDryRun && !process.env.ACTIONS_ID_TOKEN_REQUEST_URL) {
  throw new Error("Only the publish workflow can publish: npm accepts its identity token and no password");
}
writeFileSync(published, "");
for (const entry of JSON.parse(readFileSync(join(folder, PACKED_LIST), "utf8"))) publish(entry);
