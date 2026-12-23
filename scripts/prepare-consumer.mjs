import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const { packages: locked, lockfileVersion } = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));

const lockedVersions = (peers) =>
  Object.fromEntries(peers.map((peer) => [peer, locked[`node_modules/${peer}`].version]));

const writeManifest = (cwd, dependencies) =>
  writeFileSync(join(cwd, "package.json"), JSON.stringify({ private: true, type: "module", dependencies }));

/** Ask for one version of our packages as the registry holds them. */
export function preparePublishedConsumer(cwd, workspaces, { version, peers }) {
  const published = Object.fromEntries(workspaces.map((workspace) => [locked[`packages/${workspace}`].name, version]));
  writeManifest(cwd, { ...published, ...lockedVersions(peers) });
}

// Replace workspace links with the packed artifacts and retain the registry hashes from npm ci.
export function prepareConsumer(cwd, workspaces, peers = []) {
  const dependencies = {};
  const packages = { "": { dependencies } };
  for (const workspace of workspaces) {
    const dir = `packages/${workspace}`;
    const pkg = locked[dir];
    const [packed] = JSON.parse(
      execFileSync("npm", ["pack", "--json", "--pack-destination", cwd], { cwd: join(root, dir), encoding: "utf8" }),
    );
    const resolved = `file:${packed.filename}`;
    dependencies[pkg.name] = resolved;
    packages[`node_modules/${pkg.name}`] = { ...pkg, resolved, integrity: packed.integrity };
  }
  Object.assign(dependencies, lockedVersions(peers));

  const required = new Set(Object.keys(dependencies));
  for (const name of required) {
    const key = `node_modules/${name}`;
    const pkg = packages[key] ?? locked[key];
    if (!pkg?.integrity) throw new Error(`Missing locked integrity for ${name}`);
    packages[key] = pkg;
    for (const dep of Object.keys(pkg.dependencies ?? {})) required.add(dep);
  }
  writeManifest(cwd, dependencies);
  writeFileSync(join(cwd, "package-lock.json"), JSON.stringify({ lockfileVersion, packages }));
}

if (process.argv[1] === import.meta.filename) prepareConsumer(process.argv[2], ["sdk"]);
