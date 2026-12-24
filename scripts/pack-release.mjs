// Pack every package of a release into the folder named as the argument.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { AGENT_INDEX, findDeadLinks } from "./lib/agent-index.mjs";
import { PACKED_LIST, findReleaseProblems, releasePackages, requireLicense, runNpm } from "./lib/release-packages.mjs";

const root = resolve(import.meta.dirname, "..");
const folder = resolve(process.argv[2] ?? assert.fail("Name the folder for the packed packages"));
const packages = releasePackages();
const { version } = packages[0].manifest;

function pack({ path, manifest }) {
  const [{ filename, files }] = JSON.parse(
    runNpm(["pack", "--json", "--pack-destination", folder], { cwd: join(root, path) }),
  );
  requireLicense(manifest.name, files);
  if (files.some((file) => file.path === AGENT_INDEX)) requireLiveLinks(manifest.name, join(folder, filename));
  console.log(`Packed ${filename} with ${files.length} files`);
  return { name: manifest.name, version: manifest.version, filename };
}

function requireLiveLinks(name, tarball) {
  const index = execFileSync("tar", ["-xzOf", tarball, `package/${AGENT_INDEX}`], { encoding: "utf8" });
  assert.deepEqual(findDeadLinks(index, root), [], `Dead links in ${AGENT_INDEX} of ${name}`);
}

assert.deepEqual(findReleaseProblems(packages, version), []);
mkdirSync(folder, { recursive: true });
writeFileSync(join(folder, PACKED_LIST), `${JSON.stringify(packages.map(pack), null, 2)}\n`);
