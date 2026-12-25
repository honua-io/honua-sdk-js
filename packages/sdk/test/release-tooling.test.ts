import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { expect, it } from "vitest";
import { findDeadLinks } from "../../../scripts/lib/agent-index.mjs";
import { declarationHash } from "../../../scripts/lib/declaration-hash.mjs";
import { automationExemption } from "../../../scripts/lib/pr-issue-disposition.mjs";
import {
  distTag,
  findReleaseProblems,
  releasePackages,
  requireLicense,
} from "../../../scripts/lib/release-packages.mjs";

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

/** The jobs of a workflow, by name. */
function jobsOf(text: string): Record<string, string> {
  const [, jobs] = text.split(/^jobs:\n/m);
  const parts = jobs.split(/^ {2}([\w-]+):\n/m).slice(1);
  return Object.fromEntries(parts.flatMap((name, index) => (index % 2 ? [] : [[name, parts[index + 1]]])));
}

it("gives an identity token only to jobs that install nothing and use no cache", () => {
  const jobs = jobsOf(publishWorkflow);
  const trusted = Object.keys(jobs).filter((name) => /^ +id-token: write$/m.test(jobs[name]));
  expect(trusted).toEqual(["publish-js-packages", "attest-published-packages"]);
  for (const name of trusted) expect(jobs[name]).not.toMatch(/npm (?:ci|install|run)|\bnpx\b|^ +cache:/m);
  expect(publishWorkflow.split(/^jobs:/m)[0]).not.toContain("id-token");
  expect(jobs["build-js-packages"]).toContain("npm ci");
});

it("publishes the packages that the build job packed, only in the protected environment", () => {
  const { "publish-js-packages": publish, "build-js-packages": build } = jobsOf(publishWorkflow);
  expect(publish).toContain("needs: build-js-packages\n");
  expect(publish).toContain("environment: npm-publish\n");
  expect(publish).not.toContain("pack-release.mjs");
  for (const job of [build, publish]) expect(job).toContain("name: packed-release\n");
  expect(build).toContain('publish-release.mjs "${RUNNER_TEMP}/packed-release" --dry-run\n');
});

it("publishes a release that it creates", () => {
  expect(workflow).toContain("gh workflow run publish-js-sdk.yml");
});

it("attests every package that it publishes", () => {
  const [, matrix = ""] = publishWorkflow.match(/\n {8}package:\n((?: {10}- .+\n)+)/) ?? [];
  const attested = [...matrix.matchAll(/- "(.+)"/g)].map(([, name]) => name);
  expect(attested).toEqual(releasePackages().map(({ manifest }) => manifest.name));
});

/** Run publish-release.mjs with a fake npm that reports `registryIntegrity` for the published package. */
function runPublishRerun(registryIntegrity: string): { ledger: string; log: string } {
  const folder = mkdtempSync(join(tmpdir(), "publish-rerun-"));
  const tarball = "honua-sdk-1.0.0.tgz";
  writeFileSync(join(folder, tarball), "tarball-bytes");
  writeFileSync(
    join(folder, "packed.json"),
    JSON.stringify([{ name: "@honua/sdk", version: "1.0.0", filename: tarball }]),
  );
  const logFile = join(folder, "npm.log");
  writeFileSync(
    join(folder, "npm"),
    `#!/usr/bin/env bash
echo "$*" >> '${logFile}'
case "$1 $3" in
  "view name") echo "@honua/sdk" ;;
  "view dist.integrity") echo '${registryIntegrity}' ;;
esac
`,
  );
  chmodSync(join(folder, "npm"), 0o755);
  const env = {
    ...process.env,
    PATH: `${folder}${delimiter}${process.env.PATH}`,
    ACTIONS_ID_TOKEN_REQUEST_URL: "https://example.test/token",
  };
  execFileSync(process.execPath, [join(ROOT, "scripts/publish-release.mjs"), folder], { env, stdio: "pipe" });
  return {
    ledger: readFileSync(join(folder, "published.tsv"), "utf8"),
    log: readFileSync(logFile, "utf8"),
  };
}

it("records an already-published tarball for attestation only when registry bytes match", () => {
  const matching = `sha512-${createHash("sha512").update("tarball-bytes").digest("base64")}`;
  const same = runPublishRerun(matching);
  expect(same.ledger.trim()).toBe("@honua/sdk\t1.0.0\thonua-sdk-1.0.0.tgz");
  expect(same.log).not.toContain("publish ");
  const different = runPublishRerun("sha512-other");
  expect(different.ledger).toBe("");
  expect(different.log).not.toContain("publish ");
});

it("releases packages that the registry accepts and that belong together", () => {
  expect(findReleaseProblems(releasePackages(), readJson("package.json").version)).toEqual([]);
});

it("refuses a package of another version, and one that does not name its repository", () => {
  const url = "git+https://github.com/honua-io/honua-sdk-js.git";
  const files = ["LICENSE"];
  const sdk = { path: "a", manifest: { name: "sdk", version: "2.0.0", files, repository: { url } } };
  const dependencies = { sdk: "1.0.0", other: "3.0.0" };
  const ui = { path: "b", manifest: { name: "ui", version: "1.0.0", files, dependencies } };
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

it("fails for a committed agent index with a dead link, and passes without a copy", () => {
  const folder = mkdtempSync(join(tmpdir(), "agent-index-"));
  const check = () =>
    execFileSync(process.execPath, [join(ROOT, "scripts/check-agent-index.mjs"), folder], { stdio: "pipe" });
  const link = (file: string) => `[x](https://github.com/honua-io/honua-sdk-js/blob/trunk/${file})\n`;
  check();
  writeFileSync(join(folder, "llms.txt"), link("llms.txt"));
  check();
  writeFileSync(join(folder, "llms.txt"), link("gone.md"));
  expect(check).toThrow("blob/trunk/gone.md");
  expect(findDeadLinks(link("gone.md"), folder)).toHaveLength(1);
});

const PROPOSAL = "automation/derived-artifacts-1-1";
const RUN = {
  GH_TOKEN: "app",
  READ_TOKEN: "reader",
  GITHUB_REPOSITORY: "owner/name",
  GITHUB_RUN_ATTEMPT: "1",
  GIT_CONFIG_COUNT: "1",
  GIT_CONFIG_VALUE_0: "https://x-access-token:app@github.com/owner/name.git",
};

const gitIn =
  (cwd: string) =>
  (...args: string[]) =>
    execFileSync("git", args, { cwd, stdio: "pipe" }).toString().trim();

/** A repository whose trunk has moved since it was cloned. */
function cloneBehindTrunk(work: string) {
  const [remote, clone] = ["remote.git", "clone"].map((name) => join(work, name));
  for (const folder of [remote, clone]) mkdirSync(folder);
  const git = gitIn(clone);
  const commit = (message: string) => {
    git("add", ".");
    git("-c", "user.name=t", "-c", "user.email=t@example.test", "commit", "--quiet", "--allow-empty", "-m", message);
    return git("rev-parse", "HEAD");
  };
  gitIn(remote)("init", "--quiet", "--bare");
  git("init", "--quiet", "--initial-branch=trunk");
  mkdirSync(join(clone, "api-report"));
  for (const name of ["llms.txt", "llms-full.txt", "api-report/stable-api.json"])
    writeFileSync(join(clone, name), "old\n");
  const [built, newest] = [commit("start"), commit("later")];
  git("push", "--quiet", remote, "trunk");
  return { remote, clone, built, newest };
}

/** A `gh` that logs its token and its arguments, and answers a list with the given pull requests. */
function installFakeGh(work: string) {
  const [gh, log] = ["gh", "gh.log"].map((name) => join(work, name));
  const answer = `if [[ "$2" == list ]]; then jq -r "\${@: -1}" <<<"$OPEN_PULL_REQUESTS"; fi`;
  writeFileSync(gh, `#!/usr/bin/env bash\necho "$GH_TOKEN $*" >> '${log}'\n${answer}\n`);
  chmodSync(gh, 0o755);
  return log;
}

function setUpProposal() {
  const work = mkdtempSync(join(tmpdir(), "propose-index-"));
  const { remote, clone, built, newest } = cloneBehindTrunk(work);
  const log = installFakeGh(work);
  const propose = (run: number, index: string, openPullRequests: readonly object[] = []) => {
    gitIn(clone)("checkout", "--quiet", "--force", built);
    writeFileSync(join(clone, "llms.txt"), index);
    writeFileSync(log, "");
    const env = {
      ...process.env,
      ...RUN,
      PATH: `${work}${delimiter}${process.env.PATH}`,
      GITHUB_SHA: built,
      GITHUB_RUN_ID: String(run),
      GIT_CONFIG_KEY_0: `url.${remote}.insteadOf`,
      OPEN_PULL_REQUESTS: JSON.stringify(openPullRequests),
    };
    execFileSync("bash", [join(ROOT, "scripts/propose-agent-index.sh")], { cwd: clone, env });
    return readFileSync(log, "utf8");
  };
  return { newest, propose, git: gitIn(remote) };
}

const openProposal = (failedCheck?: string) => ({
  number: 7,
  headRefName: PROPOSAL,
  author: { login: "app/honua-io-bot" },
  statusCheckRollup: [{ name: failedCheck ?? "SDK verified", conclusion: failedCheck ? "FAILURE" : "SUCCESS" }],
});

it("proposes the generated agent index in the form that the hygiene check accepts, on the newest trunk", () => {
  const { newest, propose, git } = setUpProposal();
  const calls = propose(1, "new\n");
  expect(git("log", "-1", "--format=%s|%P", PROPOSAL)).toBe(
    `chore(evidence): regenerate derived artifacts for ${newest}|${newest}`,
  );
  expect(git("diff", "--name-status", newest, PROPOSAL)).toBe(
    "D\tapi-report/stable-api.json\nD\tllms-full.txt\nM\tllms.txt",
  );
  expect(calls).toMatch(/^reader pr list /);
  expect(calls).toMatch(/app pr create .*--title chore\(evidence\): regenerate derived artifacts --body/);
  expect(calls).toContain(`app pr merge ${PROPOSAL}`);
});

it.each([
  { name: "keeps an open proposal with the same index", index: "new\n", isReplaced: false },
  { name: "keeps one that failed another check", index: "new\n", failed: "Real server", isReplaced: false },
  { name: "replaces an open proposal with another index", index: "newer\n", isReplaced: true },
  {
    name: "replaces one that failed the hygiene check",
    index: "new\n",
    failed: "repo-hygiene / Repository hygiene",
    isReplaced: true,
  },
])("$name", ({ index, failed, isReplaced }) => {
  const { propose } = setUpProposal();
  propose(1, "new\n");
  const other = { ...openProposal(), number: 8, author: { login: "someone" } };
  const calls = propose(2, index, [openProposal(failed), other]);
  expect(calls.includes("pr close 7")).toBe(isReplaced);
  expect(calls.includes("pr create")).toBe(isReplaced);
  expect(calls.includes("pr merge 7")).toBe(!isReplaced);
  expect(calls).not.toContain("pr close 8");
});

it("does not take the version of a release for a change of the public type", () => {
  const declaration = (version: string) => [`export declare const VERSION = "${version}";`];
  const hash = declarationHash(declaration("1.0.0-alpha.0"), "1.0.0-alpha.0");
  expect(declarationHash(declaration("1.0.0-alpha.1"), "1.0.0-alpha.1")).toBe(hash);
  expect(declarationHash(["export declare const VERSION: string;"], "1.0.0-alpha.1")).not.toBe(hash);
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

it("refuses a package or a tarball without its license", () => {
  const [{ path, manifest }] = releasePackages();
  const bare = { path, manifest: { ...manifest, files: ["dist"] } };
  expect(findReleaseProblems([bare], manifest.version)).toEqual([`${manifest.name} does not ship its LICENSE`]);
  expect(() => requireLicense(manifest.name, [{ path: "dist/index.js" }])).toThrow("has no LICENSE");
  expect(() => requireLicense(manifest.name, [{ path: "LICENSE" }])).not.toThrow();
});

it("ships the license with every package", () => {
  const [{ manifest }] = releasePackages();
  expect(findReleaseProblems(releasePackages(), manifest.version)).toEqual([]);
});

it("checks the public API with everything else before a push", () => {
  expect(readJson("package.json").scripts.verify).toContain("node scripts/check-api.mjs");
});
