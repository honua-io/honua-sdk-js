import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "../..");
const REPOSITORY = "git+https://github.com/honua-io/honua-sdk-js.git";

const LICENSE = "LICENSE";

/** The file next to packed tarballs that lists them in the order in which they are published. */
export const PACKED_LIST = "packed.json";

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

/** The packages of a release, each after the packages it needs. */
export function releasePackages(root = ROOT) {
  return readJson(join(root, "package.json")).workspaces.map((path) => {
    return { path, manifest: readJson(join(root, path, "package.json")) };
  });
}

/** What would make the registry refuse a package, or give people a set of packages that do not belong together. */
export function findReleaseProblems(packages, version) {
  const names = new Set(packages.map(({ manifest }) => manifest.name));
  return packages.flatMap(({ manifest }) => {
    const own = Object.entries(manifest.dependencies ?? {}).filter(([name]) => names.has(name));
    return [
      ...(manifest.version === version ? [] : [`${manifest.name} has version ${manifest.version}, not ${version}`]),
      ...own
        .filter(([, wanted]) => wanted !== version)
        .map(([name, wanted]) => `${manifest.name} depends on ${name} ${wanted}, not ${version}`),
      // The registry compares this address with the repository that signed the provenance.
      ...(manifest.repository?.url === REPOSITORY
        ? []
        : [`${manifest.name} does not name its repository ${REPOSITORY}`]),
      ...(manifest.files?.includes(LICENSE) ? [] : [`${manifest.name} does not ship its ${LICENSE}`]),
    ];
  });
}

/** Refuse a tarball that lacks what its package says to ship. */
export function requireLicense(name, files) {
  if (!files.some(({ path }) => path === LICENSE)) throw new Error(`The tarball of ${name} has no ${LICENSE}`);
}

/**
 * The npm tag of a version. Before 1.0 the newest release is what people should get.
 * After it, a prerelease goes under its own name and leaves `latest` alone.
 */
export function distTag(version) {
  const [, prerelease] = version.match(/^[^-+]+-([A-Za-z]+)/) ?? [];
  if (version.startsWith("0.")) return "latest";
  if (version.includes("-") && !prerelease) throw new Error(`Version ${version} has a prerelease without a name`);
  return prerelease ?? "latest";
}

/** Run the npm that a release has pinned, or the installed one elsewhere. */
export function runNpm(args, options = {}) {
  const [command, first] = process.env.PINNED_NPM ? [process.execPath, [process.env.PINNED_NPM]] : ["npm", []];
  return execFileSync(command, [...first, ...args], { encoding: "utf8", ...options });
}
