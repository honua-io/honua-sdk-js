import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { it } from "node:test";
import { runInNewContext } from "node:vm";

import { parse } from "yaml";

import { NPM_PUBLISH_ENVIRONMENT } from "./npm-publish-environment.mjs";

const workflow = parse(fs.readFileSync(new URL("../../.github/workflows/publish-js-sdk.yml", import.meta.url), "utf8"));
const steps = workflow.jobs["publish-js-packages"].steps;
const prerequisite = steps.find((step) => step.name === "Verify publication prerequisites").run;
const cohort = steps.find((step) => step.name === "Verify packed SDK migration cohort").run;
const publish = steps.find((step) => step.name === "Publish split packages").run;
const summary = steps.find((step) => step.name === "Publish summary").run;
const packages = ["honua-sdk", "honua-sdk-client-compat", "honua-react", "honua-geometry", "honua-app-platform"];

it("dispatches the app-created tag only after release finalization", () => {
  const condition = workflow.jobs["publish-js-packages"].if.slice(3, -2);
  const admitted = (event_name, actor) =>
    runInNewContext(condition, { cancelled: () => false, github: { event_name, actor } });
  const admittedWhenCancelled = (event_name, actor) =>
    runInNewContext(condition, { cancelled: () => true, github: { event_name, actor } });
  assert.equal(admitted("push", "honua-io-bot[bot]"), false);
  assert.equal(admitted("workflow_dispatch", "honua-io-bot[bot]"), true);
  assert.equal(admitted("workflow_dispatch", "github-actions[bot]"), true);
  assert.equal(admitted("push", "release-manager"), true);
  assert.equal(admittedWhenCancelled("workflow_dispatch", "release-manager"), false);
});

// Execute the actual workflow shell with an offline npm double. Model the two
// destructive operations that caused the regression, and reject missing inputs
// at pack/publish time instead of merely asserting command order in the YAML.
const npmDouble = `
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const [command, target, ...args] = process.argv.slice(2);
const packages = ${JSON.stringify(packages)};
const write = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, value);
};
const manifest = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'package.json')));
fs.appendFileSync('calls.jsonl', JSON.stringify({command, target, args}) + '\\n');
if (command === 'run') {
  switch (target) {
    case 'security:binary-artifacts': break;
    case 'verify:client-pair':
      fs.rmSync('dist', { recursive: true, force: true });
      if (process.env.FAIL_CLIENT_PAIR === 'true') process.exit(1);
      break;
    case 'verify:migration-cohort:prepared':
      if (process.env.FAIL_MIGRATION_COHORT === 'true') process.exit(1);
      break;
    case 'build:split-packages:prepared':
      fs.rmSync('dist', { recursive: true, force: true });
      for (const name of packages) {
        write('dist/packages/' + name + '/package.json', JSON.stringify({name, version: '0.1.0-beta.0'}));
      }
      break;
    case 'verify:browser:prepared': write('dist/browser/index.js', '// browser'); break;
    case 'verify:runtime-tarball':
      assert.ok(fs.existsSync('dist/browser/index.js'));
      for (const name of packages) manifest('dist/packages/' + name);
      if (process.env.FAIL_RUNTIME_TARBALL === 'true') process.exit(1);
      break;
    case 'verify:publish-surface':
    case 'verify:packed-sdk':
      assert.ok(fs.existsSync('dist/browser/index.js'));
      for (const name of packages) manifest('dist/packages/' + name);
      break;
    default: throw new Error('Unexpected script: ' + target);
  }
} else if (command === 'pack') {
  const pkg = manifest(target);
  const filename = pkg.name + '.tgz';
  const destination = args[args.indexOf('--pack-destination') + 1];
  write(path.join(destination, filename), JSON.stringify(pkg));
  console.log(JSON.stringify([{ filename }]));
} else if (command === 'view') {
  process.exit(1); // Unpublished version: exercise the real publish branch.
} else if (command === 'publish') {
  assert.equal(args.includes('--dry-run'), process.env.DRY_RUN === 'true');
  assert.ok(path.isAbsolute(target), 'every publish must use a preserved tarball (the attested subject)');
  const published = JSON.parse(fs.readFileSync(target)).name;
  if (published === '@honua/sdk-js') {
    assert.ok(fs.existsSync('dist/browser/index.js'));
    fs.rmSync('dist/packages', { recursive: true, force: true });
  } else {
    assert.ok(packages.includes(published));
  }
} else throw new Error('Unexpected command: ' + command);
`;

for (const dryRun of [true, false]) {
  it(`publishes all split tarballs after dist cleanup (dry run: ${dryRun})`, (t) => {
    const { run, calls, root: fixtureRoot } = fixture(t, dryRun);
    const result = run(publish);
    assert.equal(result.status, 0, result.stderr);
    const recorded = calls();
    const runtimeChecks = recorded.filter((call) => call.command === "run" && call.target === "verify:runtime-tarball");
    assert.equal(runtimeChecks.length, 1, "runtime tarball verification must run exactly once");
    assert.ok(recorded.indexOf(runtimeChecks[0]) < recorded.findIndex((call) => call.command === "publish"));
    assert.deepEqual(calls().filter((call) => call.command === "publish").map((call) => path.basename(call.target)),
      ["sdk-js.tgz", ...packages.map((name) => `${name}.tgz`)]);
    // The root tarball is packed after the browser bundle is rebuilt, so it
    // carries the same files the old directory publish did.
    const rootPack = recorded.findIndex((call) => call.command === "pack" && call.target === ".");
    assert.ok(rootPack > recorded.findIndex((call) => call.command === "run" && call.target === "verify:packed-sdk"));
    const published = path.join(fixtureRoot(), "runner temp", "published-npm");
    if (dryRun) {
      assert.equal(fs.readFileSync(path.join(published, "published.tsv"), "utf8"), "");
    } else {
      const rows = fs.readFileSync(path.join(published, "published.tsv"), "utf8").trim().split("\n").map((row) => row.split("\t"));
      assert.deepEqual(rows.map(([name]) => name), ["@honua/sdk-js", ...packages]);
      for (const [, version, file] of rows) {
        assert.equal(version, "0.1.0-beta.0");
        assert.ok(fs.existsSync(path.join(published, file)), `${file} must be retained for attestation`);
      }
    }
    if (dryRun) {
      // GitHub starts a new shell for the summary; only RUNNER_TEMP persists.
      const result = run(summary);
      assert.equal(result.status, 0, result.stderr);
      for (const name of packages) assert.ok(result.stdout.includes(`${name}.tgz`));
    }
  });
}

it("stops before publishing when client-pair verification fails", (t) => {
  const { run, calls } = fixture(t, false, true);
  assert.notEqual(run(prerequisite).status, 0);
  assert.equal(calls().some((call) => call.command === "publish"), false);
  assert.equal(publish.includes("verify:client-pair"), false);
  assert.equal(publish.includes("verify:migration-cohort"), false);
});

it("stops before any package publication when migration cohort verification fails", (t) => {
  const { run, calls } = fixture(t, false, false, false, true);
  const names = steps.map((step) => step.name);
  const prerequisiteIndex = names.indexOf("Verify publication prerequisites");
  const cohortIndex = names.indexOf("Verify packed SDK migration cohort");
  const publishIndex = names.indexOf("Publish split packages");
  assert.ok(prerequisiteIndex >= 0 && prerequisiteIndex < cohortIndex && cohortIndex < publishIndex);
  assert.equal(steps[cohortIndex].env.HONUA_MIGRATION_GITHUB_TOKEN, "${{ github.token }}");
  assert.equal(steps[prerequisiteIndex].env?.HONUA_MIGRATION_GITHUB_TOKEN, undefined);
  assert.equal(steps[publishIndex].env?.HONUA_MIGRATION_GITHUB_TOKEN, undefined);
  assert.notEqual(run(cohort).status, 0);
  assert.equal(calls().filter((call) => call.target === "verify:migration-cohort:prepared").length, 1);
  assert.equal(calls().some((call) => call.command === "publish"), false);
  assert.equal(publish.includes("verify:migration-cohort"), false);
});

for (const dryRun of [true, false]) {
  it(`stops before publishing when runtime tarball verification fails (dry run: ${dryRun})`, (t) => {
    const { run, calls } = fixture(t, dryRun, false, true);
    assert.notEqual(run(publish).status, 0);
    const recorded = calls();
    assert.equal(recorded.filter((call) => call.command === "run" && call.target === "verify:runtime-tarball").length, 1);
    assert.equal(recorded.some((call) => call.command === "publish"), false);
    assert.equal(recorded.some((call) => call.command === "run" && call.target === "verify:packed-sdk"), false);
  });
}

function fixture(t, dryRun, failClientPair = false, failRuntimeTarball = false, failMigrationCohort = false) {
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "publish-sdk-workflow-"));
  t.after(() => fs.rmSync(fixtureRoot, { recursive: true, force: true }));
  fs.mkdirSync(path.join(fixtureRoot, "bin"));
  fs.mkdirSync(path.join(fixtureRoot, "scripts"));
  fs.writeFileSync(path.join(fixtureRoot, "scripts/sample-contract.mjs"), "");
  fs.writeFileSync(path.join(fixtureRoot, "package.json"), JSON.stringify({ name: "@honua/sdk-js", version: "0.1.0-beta.0" }));
  const npm = path.join(fixtureRoot, "bin/npm");
  const scriptPath = path.join(fixtureRoot, "workflow.sh");
  fs.writeFileSync(scriptPath, "", { mode: 0o755 });
  fs.writeFileSync(npm, `#!/usr/bin/env node\n${npmDouble}`, { mode: 0o755 });
  return {
    run: (script) => {
      fs.writeFileSync(scriptPath, script, { mode: 0o755 });
      return spawnSync("bash", ["--noprofile", "--norc", "-e", "-o", "pipefail", scriptPath], {
      cwd: fixtureRoot,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${path.join(fixtureRoot, "bin")}${path.delimiter}${process.env.PATH}`,
        PINNED_NPM: npm,
        RUNNER_TEMP: path.join(fixtureRoot, "runner temp"),
        DRY_RUN: String(dryRun),
        FAIL_CLIENT_PAIR: String(failClientPair),
        FAIL_RUNTIME_TARBALL: String(failRuntimeTarball),
        FAIL_MIGRATION_COHORT: String(failMigrationCohort),
        ACTIONS_ID_TOKEN_REQUEST_URL: "offline-fixture",
      },
      });
    },
    calls: () => fs.readFileSync(path.join(fixtureRoot, "calls.jsonl"), "utf8").trim().split("\n").map(JSON.parse),
    root: () => fixtureRoot,
  };
}

for (const availableAfter of [17 * 60, Infinity]) {
  it(`registry verification waits for propagation and fails closed (available after ${availableAfter}s)`, () => {
    const verifyRegistry = workflow.jobs["verify-published-release"].steps.find(
      (step) => step.name === "Verify registry versions, integrity, provenance, and source SHA",
    );
    const verify = verifyRegistry.run;
    const clock = `
      SECONDS=0
      calls=0
      node() { calls=$((calls + 1)); (( SECONDS >= ${Number.isFinite(availableAfter) ? availableAfter : 99999} )); }
      sleep() { SECONDS=$((SECONDS + $1)); }
      trap 'echo "clock=$SECONDS calls=$calls"' EXIT
    `;
    // Write the clock stub and the workflow step to a script file. A dynamic
    // `bash -c` string is rejected by the test-build owner: it cannot prove the
    // command does not compile the SDK. The file launch is the same shape the
    // publish fixture above already uses.
    const scriptDir = fs.mkdtempSync(path.join(os.tmpdir(), "publish-registry-verify-"));
    const scriptPath = path.join(scriptDir, "verify.sh");
    fs.writeFileSync(scriptPath, clock + verify, { mode: 0o755 });
    let result;
    try {
      result = spawnSync("bash", ["--noprofile", "--norc", "-e", "-o", "pipefail", scriptPath], {
        encoding: "utf8", env: { ...process.env, ...verifyRegistry.env, GITHUB_OUTPUT: "/dev/null", RELEASE_TAG: "js-sdk-v0.1.14", SEALED_COMMIT: "a".repeat(40), PUBLISH_REF: "refs/tags/js-sdk-v0.1.14" },
      });
    } finally {
      fs.rmSync(scriptDir, { recursive: true, force: true });
    }
    assert.equal(result.status, Number.isFinite(availableAfter) ? 0 : 1, result.stderr);
    const elapsed = Number(/clock=([0-9]+)/u.exec(result.stdout)[1]);
    assert.ok(elapsed >= (Number.isFinite(availableAfter) ? availableAfter : 45 * 60));
    assert.ok(elapsed <= 45 * 60);
  });
}

it("attests every package this workflow publishes, from this workflow's own identity", () => {
  const job = workflow.jobs["attest-published-packages"];
  assert.deepEqual(job.needs, "publish-js-packages");
  assert.deepEqual(job.permissions, { contents: "read", "id-token": "write", attestations: "write" });
  // The collector names publish-js-sdk.yml as the exact signer workflow, so the
  // attestation must be produced inline (a composite action), never through a
  // reusable workflow whose own path would become the signer identity.
  assert.equal(job.uses, undefined);
  assert.deepEqual(job.strategy.matrix.package, ["@honua/sdk-js", ...packages.map((name) => `@honua/${name.replace(/^honua-/u, "")}`)]);
  const attest = job.steps.find((step) => step.uses === "./.github/actions/attest-npm-tarball");
  assert.equal(attest.if, "steps.select.outputs.published == 'true'");
  const upload = steps.find((step) => step.name === "Upload the exact published tarballs for attestation");
  assert.equal(upload.with.name, job.steps.find((step) => step.name === "Download the published tarballs").with.name);

  const action = parse(fs.readFileSync(new URL("../../.github/actions/attest-npm-tarball/action.yml", import.meta.url), "utf8"));
  const uses = action.runs.steps.map((step) => step.uses).filter(Boolean);
  for (const ref of uses) assert.match(ref, /@[0-9a-f]{40}$/u, `${ref} must be pinned by SHA`);
  assert.ok(uses.some((ref) => ref.startsWith("actions/attest-build-provenance@")));
  assert.ok(uses.some((ref) => ref.startsWith("actions/attest-sbom@")));
  const sbom = action.runs.steps.find((step) => step.uses?.startsWith("anchore/sbom-action@"));
  // actions/attest types SPDX as .../Document/v2.3, which the collector does not accept.
  assert.equal(sbom.with.format, "cyclonedx-json");
  const verify = action.runs.steps.findIndex((step) => step.name === "Verify the registry serves these exact bytes");
  assert.ok(verify >= 0 && verify < action.runs.steps.findIndex((step) => step.uses?.startsWith("actions/attest-build-provenance@")));
});

// Publication is sequential: when a later package fails, earlier ones are
// already on npm, and a rerun skips them as already published. Their tarballs
// and ledger rows must still reach the attestation job, or that part of the
// release can never be attested.
it("attests what a partially failed publication already put on the registry", (t) => {
  const upload = steps.find((step) => step.name === "Upload the exact published tarballs for attestation");
  assert.match(upload.if, /!cancelled\(\)/u, "the published-tarball ledger must be uploaded when publication fails");
  const job = workflow.jobs["attest-published-packages"];
  assert.match(job.if, /needs\.publish-js-packages\.result == 'failure'/u, "a failed publish job must still be attested");
  const download = job.steps.find((step) => step.name === "Download the published tarballs");
  assert.equal(download["continue-on-error"], "${{ needs.publish-js-packages.result != 'success' }}");
  const select = job.steps.find((step) => step.name === "Select this package's tarball");

  const runSelect = (publishResult, ledger) => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), "attest-select-"));
    t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
    if (ledger !== undefined) {
      fs.mkdirSync(path.join(temp, "published-npm"));
      fs.writeFileSync(path.join(temp, "published-npm", "published.tsv"), ledger);
    }
    const output = path.join(temp, "output");
    fs.writeFileSync(output, "");
    const scriptPath = path.join(temp, "select.sh");
    fs.writeFileSync(scriptPath, select.run, { mode: 0o755 });
    const result = spawnSync("bash", ["--noprofile", "--norc", "-e", "-o", "pipefail", scriptPath], {
      encoding: "utf8",
      env: { ...process.env, RUNNER_TEMP: temp, GITHUB_OUTPUT: output, PACKAGE_NAME: "@honua/sdk", PUBLISH_RESULT: publishResult },
    });
    return { status: result.status, output: fs.readFileSync(output, "utf8") };
  };

  // Failed before anything reached npm: no ledger, nothing to attest, no error.
  assert.deepEqual(runSelect("failure", undefined), { status: 0, output: "published=false\n" });
  // A successful publish must have produced the ledger.
  assert.notEqual(runSelect("success", undefined).status, 0);
  // Failed after this package was published: attest it.
  const partial = runSelect("failure", "@honua/sdk-js\t0.2.11\tsdk-js.tgz\n@honua/sdk\t0.2.11\tsdk.tgz\n");
  assert.equal(partial.status, 0);
  assert.match(partial.output, /published=true\nversion=0\.2\.11\ntarball=.*\/published-npm\/sdk\.tgz\n/u);
});

const verifySteps = workflow.jobs["verify-published-release"].steps;
const verifyStep = verifySteps.find((step) => step.id === "verify");

function runVerifyStep(exitCodes) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "publish-js-sdk-verify-"));
  fs.mkdirSync(path.join(root, "scripts"), { recursive: true });
  fs.writeFileSync(
    path.join(root, "scripts", "verify-published-release.mjs"),
    `import fs from "node:fs";
const codes = ${JSON.stringify(exitCodes)};
const attempt = fs.existsSync("attempts") ? Number(fs.readFileSync("attempts", "utf8")) : 0;
fs.writeFileSync("attempts", String(attempt + 1));
process.exit(codes[Math.min(attempt, codes.length - 1)]);
`,
  );
  const output = path.join(root, "github-output");
  fs.writeFileSync(output, "");
  const scriptPath = path.join(root, "verify.sh");
  fs.writeFileSync(scriptPath, verifyStep.run, { mode: 0o755 });
  const result = spawnSync("bash", ["--noprofile", "--norc", "-e", "-o", "pipefail", scriptPath], {
    cwd: root,
    encoding: "utf8",
    env: {
      ...process.env,
      ...verifyStep.env,
      REGISTRY_RETRY_MINUTES: "0",
      COMPANION_GAP_GRACE_MINUTES: "0",
      RELEASE_TAG: "js-sdk-v0.3.4",
      SEALED_COMMIT: "1".repeat(40),
      PUBLISH_REF: "refs/tags/js-sdk-v0.3.4",
      GITHUB_OUTPUT: output,
    },
  });
  const outputs = fs.readFileSync(output, "utf8");
  const attempts = Number(fs.readFileSync(path.join(root, "attempts"), "utf8"));
  fs.rmSync(root, { recursive: true, force: true });
  return { status: result.status, stdout: result.stdout, outputs, attempts };
}

it("ends the registry verification green when every package verifies", () => {
  const run = runVerifyStep([0]);
  assert.equal(run.status, 0);
  assert.doesNotMatch(run.outputs, /companion_gap/u);
});

it("reports a companion gap without failing a verified SDK publish", () => {
  const run = runVerifyStep([3]);
  assert.equal(run.status, 0);
  assert.match(run.outputs, /companion_gap=true/u);
  assert.match(run.stdout, /::warning title=Companion package gap for js-sdk-v0\.3\.4::/u);
});

it("fails the registry verification when an SDK package fails", () => {
  const run = runVerifyStep([1]);
  assert.notEqual(run.status, 0);
  assert.doesNotMatch(run.outputs, /companion_gap/u);
  assert.match(run.stdout, /::error title=Published release verification failed/u);
});

it("waits out the companion grace period before calling a missing companion a gap", () => {
  assert.equal(Number(verifyStep.env.COMPANION_GAP_GRACE_MINUTES) > 0, true);
  assert.equal(Number(verifyStep.env.COMPANION_GAP_GRACE_MINUTES) < Number(verifyStep.env.REGISTRY_RETRY_MINUTES), true);
});

it("opens or updates the companion gap tracking issues in one serialized job, only when a gap was reported", () => {
  const verifyJob = workflow.jobs["verify-published-release"];
  const reportJob = workflow.jobs["report-companion-gaps"];
  assert.equal(verifyJob.outputs.companion_gap, "${{ steps.verify.outputs.companion_gap }}");
  assert.equal(verifyJob.permissions.issues, undefined);
  assert.equal(reportJob.needs, "verify-published-release");
  assert.equal(reportJob.if, "${{ !cancelled() && needs.verify-published-release.outputs.companion_gap == 'true' }}");
  assert.deepEqual(reportJob.concurrency, { group: "companion-gap-tracking-issues", "cancel-in-progress": false });
  assert.deepEqual(reportJob.permissions, { contents: "read", issues: "write" });
  const download = reportJob.steps.find((step) => step.name === "Download the published-release receipt");
  assert.equal(download.with.name, verifySteps.find((step) => step.name === "Upload published-release receipt").with.name);
  const report = reportJob.steps.find((step) => step.name === "Open or update the tracking issues");
  assert.match(report.run, /scripts\/report-companion-gaps\.mjs --receipt test-results\/published-release-verification\.v1\.json/u);
});

function runVerifyStepOnClock(exitCodeAt) {
  const clock = `
      SECONDS=0
      node() { local code; code=$(${exitCodeAt}); return "$code"; }
      sleep() { SECONDS=$((SECONDS + $1)); }
      trap 'echo "clock=$SECONDS"' EXIT
    `;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "publish-js-sdk-grace-"));
  const scriptPath = path.join(root, "verify.sh");
  const output = path.join(root, "github-output");
  fs.writeFileSync(output, "");
  fs.writeFileSync(scriptPath, clock + verifyStep.run, { mode: 0o755 });
  const result = spawnSync("bash", ["--noprofile", "--norc", "-e", "-o", "pipefail", scriptPath], {
    encoding: "utf8",
    env: {
      ...process.env,
      ...verifyStep.env,
      RELEASE_TAG: "js-sdk-v0.3.4",
      SEALED_COMMIT: "1".repeat(40),
      PUBLISH_REF: "refs/tags/js-sdk-v0.3.4",
      GITHUB_OUTPUT: output,
    },
  });
  const outputs = fs.readFileSync(output, "utf8");
  fs.rmSync(root, { recursive: true, force: true });
  return { status: result.status, elapsed: Number(/clock=([0-9]+)/u.exec(result.stdout)[1]), outputs };
}

it("keeps retrying a missing companion through the grace period before reporting a gap", () => {
  const grace = Number(verifyStep.env.COMPANION_GAP_GRACE_MINUTES) * 60;
  const run = runVerifyStepOnClock("echo 3");
  assert.equal(run.status, 0);
  assert.match(run.outputs, /companion_gap=true/u);
  assert.ok(run.elapsed >= grace, `accepted the gap after ${run.elapsed}s, before the ${grace}s grace`);
  assert.ok(run.elapsed < Number(verifyStep.env.REGISTRY_RETRY_MINUTES) * 60);
});

it("a companion that arrives during the grace period ends verified without a gap", () => {
  const run = runVerifyStepOnClock("(( SECONDS >= 300 )) && echo 0 || echo 3");
  assert.equal(run.status, 0);
  assert.doesNotMatch(run.outputs, /companion_gap/u);
  assert.ok(run.elapsed >= 300);
});

it("publishes for real only inside the npm-publish environment", () => {
  assert.equal(workflow.jobs["publish-js-packages"].environment, NPM_PUBLISH_ENVIRONMENT);
});

function runRefGuard(env) {
  const step = steps.find((candidate) => candidate.name === "Validate publish ref and version");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "publish-js-sdk-ref-"));
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ version: "0.3.4" }));
  const scriptPath = path.join(root, "guard.sh");
  fs.writeFileSync(scriptPath, step.run, { mode: 0o755 });
  const sha = "a".repeat(40);
  const result = spawnSync("bash", ["--noprofile", "--norc", "-e", "-o", "pipefail", scriptPath], {
    cwd: root,
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      GITHUB_SHA: sha,
      RELEASE_VERSION: "",
      EXPECTED_SOURCE_REVISION: "",
      ALLOW_BRANCH_PUBLISH: "false",
      ...env(sha),
    },
  });
  fs.rmSync(root, { recursive: true, force: true });
  return result;
}

const recovery = (ref, name) => (sha) => ({
  GITHUB_REF: ref,
  GITHUB_REF_TYPE: "branch",
  GITHUB_REF_NAME: name,
  ALLOW_BRANCH_PUBLISH: "true",
  RELEASE_VERSION: "0.3.4",
  EXPECTED_SOURCE_REVISION: sha,
});

it("publishes from a matching release tag", () => {
  const tag = () => ({ GITHUB_REF: "refs/tags/js-sdk-v0.3.4", GITHUB_REF_TYPE: "tag", GITHUB_REF_NAME: "js-sdk-v0.3.4" });
  assert.equal(runRefGuard(tag).status, 0);
});

it("allows a pinned recovery publish from trunk only", () => {
  assert.equal(runRefGuard(recovery("refs/heads/trunk", "trunk")).status, 0);
  for (const [ref, name] of [["refs/heads/recovery/publish-js-sdk-0.3.4", "recovery/publish-js-sdk-0.3.4"],
    ["refs/heads/trunk-copy", "trunk-copy"]]) {
    const result = runRefGuard(recovery(ref, name));
    assert.equal(result.status, 1, ref);
    assert.match(result.stdout, /must run from a js-sdk-\* tag, or from trunk with allow_branch_publish/);
  }
});

it("refuses an unpinned trunk publish", () => {
  const unpinned = () => ({ GITHUB_REF: "refs/heads/trunk", GITHUB_REF_TYPE: "branch", GITHUB_REF_NAME: "trunk" });
  const result = runRefGuard(unpinned);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /must run from a js-sdk-\* tag, or from trunk with allow_branch_publish/);
});

it("scopes HONUA_DERIVED_ARTIFACTS_RELAX to Validate package only", () => {
  assert.equal(workflow.jobs["publish-js-packages"].env?.HONUA_DERIVED_ARTIFACTS_RELAX, undefined);
  const validate = steps.find((candidate) => candidate.name === "Validate package");
  assert.equal(validate?.env?.HONUA_DERIVED_ARTIFACTS_RELAX, "1");
  for (const step of steps) {
    if (step.name === "Validate package") continue;
    assert.equal(step.env?.HONUA_DERIVED_ARTIFACTS_RELAX, undefined, step.name);
  }
});
