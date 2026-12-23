import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { expect, it } from "vitest";
import { automationExemption } from "../../../scripts/lib/pr-issue-disposition.mjs";

const ROOT = resolve(import.meta.dirname, "../../..");
const readText = (path: string) => readFileSync(join(ROOT, path), "utf8");
const readJson = (path: string) => JSON.parse(readText(path));
const workflow = readText(".github/workflows/release-please.yml");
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

it("moves both published packages to the version of the release", () => {
  const targets = packages["."]["extra-files"].map(
    ({ path, jsonpath }: { path: string; jsonpath?: string }) => `${path} ${jsonpath}`,
  );
  expect(targets).toEqual(
    expect.arrayContaining([
      "packages/sdk/package.json $.version",
      "packages/ui/package.json $.version",
      "packages/ui/package.json $.dependencies['@honua/sdk']",
    ]),
  );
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

it("runs only scripts that exist", () => {
  const scripts = [...workflow.matchAll(/\bscripts\/[\w./-]+\.(?:mjs|sh)\b/g)].map(([path]) => path);
  expect(scripts).not.toHaveLength(0);
  expect(scripts.filter((path) => !existsSync(join(ROOT, path)))).toEqual([]);
});

it("starts only workflows that exist", () => {
  const started = [...workflow.matchAll(/(?:gh workflow run|dispatch_tag_publish) ([\w-]+\.yml)/g)].map(
    ([, name]) => name,
  );
  expect(started).toContain("publish-js-sdk.yml");
  expect(started.filter((name) => !existsSync(join(ROOT, ".github/workflows", name)))).toEqual([]);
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
