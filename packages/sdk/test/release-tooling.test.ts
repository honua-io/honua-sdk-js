import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { expect, it } from "vitest";
import { automationExemption } from "../../../scripts/lib/pr-issue-disposition.mjs";
import { distTag, findReleaseProblems, releasePackages } from "../../../scripts/lib/release-packages.mjs";

const ROOT = resolve(import.meta.dirname, "../../..");
const readText = (path: string) => readFileSync(join(ROOT, path), "utf8");
const readJson = (path: string) => JSON.parse(readText(path));
const workflow = readText(".github/workflows/release-please.yml");
const publishWorkflow = readText(".github/workflows/publish-js-sdk.yml");
const { packages, plugins = [] } = readJson("release-please-config.json");
const released = readJson(".release-please-manifest.json");
const TAG = `js-sdk-v${released["."]}`;

/** The shell commands of a workflow step. */
function commandsOf(step: string): string {
  const [, body = ""] = workflow.split(`- name: ${step}\n`)[1]?.split("        run: |\n") ?? [];
  const lines = body.split("\n");
  const end = lines.findIndex((line) => line.trim() && !line.startsWith("          "));
  return lines
    .slice(0, end < 0 ? undefined : end)
    .map((line) => line.slice(10))
    .join("\n");
}

/** Run a step on a repository whose only tag and release are those of `tag`. */
function verifyHistory(tag: string): string {
  const folder = mkdtempSync(join(tmpdir(), "release-history-"));
  writeFileSync(
    join(folder, "gh"),
    `#!/usr/bin/env bash
case "$2" in
  */contents/package.json*) echo '${readJson("package.json").version}' ;;
  */contents/.release-please-manifest.json*) echo '${released["."]}' ;;
  */matching-refs/tags/${tag}) printf 'a%.0s' {1..40} ;;
  */releases/tags/${tag}) printf '%s\\tfalse' '${tag}' ;;
esac
`,
  );
  chmodSync(join(folder, "gh"), 0o755);
  const env = { ...process.env, PATH: `${folder}${delimiter}${process.env.PATH}`, GITHUB_REPOSITORY: "owner/name" };
  return execFileSync("bash", ["-c", commandsOf("Verify release history before generating PRs")], { env }).toString();
}

it("generates a release pull request from the last released version, whatever version trunk is working on", () => {
  expect(verifyHistory(TAG)).toContain(`anchored by published ${TAG}`);
});

it("generates none when the last released version has no tag", () => {
  expect(() => verifyHistory("js-sdk-v0.0.1")).toThrow();
});

it("releases only packages that exist, and writes versions only into files that exist", () => {
  expect(Object.keys(released).sort()).toEqual(Object.keys(packages).sort());
  const extraFiles = packages["."]["extra-files"].map(({ path }: { path: string }) => path);
  const files = [...Object.keys(packages).map((path) => join(path, "package.json")), ...extraFiles];
  expect(files.filter((path) => !existsSync(join(ROOT, path)))).toEqual([]);
});

it("moves every published package, and every version of ours that one names, to the version of the release", () => {
  const targets = packages["."]["extra-files"].map(
    ({ path, jsonpath }: { path: string; jsonpath?: string }) => `${path} ${jsonpath}`,
  );
  const published = releasePackages();
  const names = published.map(({ manifest }) => manifest.name);
  const templates = readdirSync(join(ROOT, "packages/create-honua-app/templates"));
  const manifests = [
    ...published.map(({ path }) => path),
    ...templates.map((id) => `packages/create-honua-app/templates/${id}`),
  ];
  const pins = manifests.flatMap((path) => {
    const dependencies = Object.keys(readJson(join(path, "package.json")).dependencies ?? {});
    return names
      .filter((name) => dependencies.includes(name))
      .map((name) => `${path}/package.json $.dependencies['${name}']`);
  });
  expect(pins).toHaveLength(1 + 2 * templates.length);
  expect(targets).toEqual(
    expect.arrayContaining([...published.map(({ path }) => `${path}/package.json $.version`), ...pins]),
  );
});

it("gives applications made from a template the version being released", () => {
  const { version } = readJson("package.json");
  for (const id of readdirSync(join(ROOT, "packages/create-honua-app/templates"))) {
    const { dependencies } = readJson(`packages/create-honua-app/templates/${id}/package.json`);
    expect(dependencies).toMatchObject({ "@honua/sdk": version, "@honua/ui": version });
  }
});

it("moves the lockfile with the packages, which the workspace plugin would undo", () => {
  const lockTargets = Object.values<{ "extra-files": { path: string; jsonpath?: string }[] }>(packages)
    .flatMap((settings) => settings["extra-files"])
    .filter(({ path }) => path.endsWith("package-lock.json"))
    .map(({ jsonpath }) => jsonpath);
  const versioned = Object.entries<{ version?: string }>(readJson("package-lock.json").packages)
    .filter(([path, { version }]) => path.startsWith("packages/") && !path.includes("node_modules") && version)
    .map(([path]) => `$.packages['${path}'].version`);
  expect(versioned).not.toHaveLength(0);
  expect(lockTargets).toEqual(expect.arrayContaining(versioned));
  expect(plugins).toEqual([]);
});

it.each([
  ["release", workflow],
  ["publish", publishWorkflow],
])("the %s workflow runs only scripts that exist", (_name, text) => {
  const files = [...text.matchAll(/\bscripts\/[\w./-]+\.(?:mjs|sh)\b/g)].map(([path]) => path);
  const { scripts } = readJson("package.json");
  const commands = [...text.matchAll(/npm run ([\w:-]+)/g)].map(([, name]) => name);
  expect(files).not.toHaveLength(0);
  expect(files.filter((path) => !existsSync(join(ROOT, path)))).toEqual([]);
  expect(commands.filter((name) => !(name in scripts))).toEqual([]);
});

it.each([
  ["release", workflow],
  ["publish", publishWorkflow],
])("the %s workflow starts only workflows that exist", (_name, text) => {
  const started = [...text.matchAll(/gh workflow run ([\w-]+\.yml)/g)].map(([, name]) => name);
  expect(started.filter((name) => !existsSync(join(ROOT, ".github/workflows", name)))).toEqual([]);
});

it("publishes a release that it creates", () => {
  expect(workflow).toContain("gh workflow run publish-js-sdk.yml");
});

it("attests every package that it publishes", () => {
  const [, matrix = ""] = publishWorkflow.match(/\n {8}package:\n((?: {10}- .+\n)+)/) ?? [];
  const attested = [...matrix.matchAll(/- "(.+)"/g)].map(([, name]) => name);
  expect(attested).toEqual(releasePackages().map(({ manifest }) => manifest.name));
});

it("releases packages that the registry accepts and that belong together", () => {
  expect(findReleaseProblems(releasePackages(), readJson("package.json").version)).toEqual([]);
});

it("refuses a package of another version, and one that does not name its repository", () => {
  const url = "git+https://github.com/honua-io/honua-sdk-js.git";
  const sdk = { path: "a", manifest: { name: "sdk", version: "2.0.0", repository: { url } } };
  const ui = { path: "b", manifest: { name: "ui", version: "1.0.0", dependencies: { sdk: "1.0.0", other: "3.0.0" } } };
  expect(findReleaseProblems([sdk, ui], "2.0.0")).toEqual([
    "ui has version 1.0.0, not 2.0.0",
    "ui depends on sdk 1.0.0, not 2.0.0",
    `ui does not name its repository ${url}`,
  ]);
});

it("keeps a prerelease away from people who ask for the latest version", () => {
  expect(distTag("1.0.0-alpha.0")).toBe("alpha");
  expect(distTag("1.0.0")).toBe("latest");
  expect(distTag("0.9.0-beta.1")).toBe("latest");
  expect(() => distTag("1.0.0-1")).toThrow("without a name");
});

it("lets the release pull request of a prerelease pass without an issue", () => {
  const releasePullRequest = {
    authorLogin: "honua-io-bot[bot]",
    authorType: "Bot",
    repository: "honua-io/honua-sdk-js",
    baseRepository: "honua-io/honua-sdk-js",
    headRepository: "honua-io/honua-sdk-js",
    baseRefName: "trunk",
    baseSha: "a".repeat(40),
    headSha: "b".repeat(40),
    headRefName: "release-please--branches--trunk--components--js-sdk",
  };
  const exemptionOf = (title: string) => automationExemption({ ...releasePullRequest, title });
  expect(exemptionOf("chore(trunk): release js-sdk 1.0.0-alpha.0")).toBe("Release Please automation");
  expect(exemptionOf("chore(trunk): release js-sdk 1.0.0")).toBe("Release Please automation");
  expect(exemptionOf("chore(trunk): release js-sdk 1.0.0-alpha.0 and more")).toBeNull();
});
