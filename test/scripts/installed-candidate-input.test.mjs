import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { parse, stringify } from "yaml";
import { readInstalledCandidateInput } from "../../scripts/installed-candidate-input.mjs";
import { selectInstalledCandidate } from "../../scripts/select-installed-candidate.mjs";

const root = path.resolve(import.meta.dirname, "../..");
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const legacy = JSON.parse(await readFile(path.join(root, "config/installed-package-certification.v1.json"), "utf8"));
const artifacts = JSON.parse(await readFile(path.join(root, "config/release-artifacts.v1.json"), "utf8"));

async function fixture(run, change = () => {}) {
  const directory = await mkdtemp(path.join(tmpdir(), "honua-release-input-"));
  const manifest = { platformRelease: "2026.1-rc.3", components: { "honua-server": {
    image: "ghcr.io/honua-io/honua-server:nightly-fixture", digest: `sha256:${"a".repeat(64)}`, sha: "b".repeat(40),
  } }, clientArtifacts: Object.fromEntries(artifacts.included.map((artifact, index) => [artifact.id, {
    ecosystem: "npm", package: artifact.npmName, version: "0.1.14", filename: `${artifact.id}-0.1.14.tgz`,
    integrity: `sha512-${Buffer.alloc(64, index + 1).toString("base64")}`,
    sourceSha: artifact.sourceBinding === "sealed-js-sdk-tag" ? "1".repeat(40) : String(index + 1).repeat(40),
    repository: artifacts.repository, publicationState: "published",
  }])) };
  change(manifest);
  const manifestBytes = stringify(manifest);
  const matrixBytes = "platformRelease: 2026.1-rc.3\n";
  await writeFile(path.join(directory, "platform-manifest.yaml"), manifestBytes);
  await writeFile(path.join(directory, "compatibility-matrix.yaml"), matrixBytes);
  const env = { HONUA_INSTALLED_CANDIDATE_MODE: "release-snapshot", HONUA_RELEASE_INPUT_DIRECTORY: directory,
    HONUA_RELEASE_REVIEWED_SHA: "c".repeat(40), HONUA_RELEASE_CANDIDATE_SHA: "d".repeat(40),
    HONUA_RELEASE_MANIFEST_SHA256: digest(manifestBytes), HONUA_RELEASE_MATRIX_SHA256: digest(matrixBytes) };
  try { return await run({ directory, env, manifest }); }
  finally { await rm(directory, { recursive: true, force: true }); }
}

test("default remains the exact legacy regression candidate", async () => {
  assert.deepEqual(await readInstalledCandidateInput({ env: {} }), legacy);
});

test("explicit snapshot input requires both immutable source revisions and adopted byte hashes", async () => {
  await assert.rejects(readInstalledCandidateInput({ env: { HONUA_INSTALLED_CANDIDATE_MODE: "release-snapshot" } }), /immutable release commit/);
  await fixture(async ({ env }) => {
    delete env.HONUA_RELEASE_MATRIX_SHA256;
    await assert.rejects(readInstalledCandidateInput({ env }), /bind the upstream-adopted bytes/);
  });
});

test("all eight published npm identities and the server come from the same adopted manifest", async () => {
  await fixture(async ({ env }) => {
    const candidate = await readInstalledCandidateInput({ env });
    assert.equal(candidate.packages.length, 8);
    assert.deepEqual(candidate.packages.map((entry) => entry.coordinate), artifacts.included.map((entry) => entry.npmName));
    assert.equal(candidate.package.version, "0.1.14");
    assert.equal(candidate.server.image, `ghcr.io/honua-io/honua-server@sha256:${"a".repeat(64)}`);
    assert.equal(candidate.releaseInput.candidateRevision, "d".repeat(40));
    assert.equal(candidate.releaseInput.manifest.digest, `sha256:${env.HONUA_RELEASE_MANIFEST_SHA256}`);
    assert.equal(candidate.releaseInput.matrix.digest, `sha256:${env.HONUA_RELEASE_MATRIX_SHA256}`);
    assert.equal(candidate.consumerDependencies["maplibre-gl"], legacy.consumerDependencies["maplibre-gl"]);
  });
});

test("post-admission manifest or matrix changes cannot retain their candidate binding", async () => {
  for (const name of ["platform-manifest.yaml", "compatibility-matrix.yaml"]) {
    await fixture(async ({ directory, env }) => {
      await writeFile(path.join(directory, name), "changed: true\n");
      await assert.rejects(readInstalledCandidateInput({ env }), /differs from upstream-adopted bytes/);
    });
  }
});

test("missing, duplicate, unpublished or unbound npm identities fail without legacy substitution", async () => {
  const cases = [
    [(manifest) => { delete manifest.clientArtifacts.sdk; }, /exactly one npm artifact/],
    [(manifest) => { manifest.clientArtifacts.duplicate = manifest.clientArtifacts["sdk-js"]; }, /exactly one npm artifact/],
    [(manifest) => { manifest.clientArtifacts["sdk-js"].required = false; }, /cannot be optional/],
    [(manifest) => { manifest.clientArtifacts["sdk-js"].publicationState = "missing"; }, /not published/],
    [(manifest) => { delete manifest.clientArtifacts["sdk-js"].sourceSha; }, /missing package source revision/],
    [(manifest) => { manifest.clientArtifacts["sdk-js"].repository = "other/repository"; }, /unexpected publication repository/],
  ];
  for (const [change, expected] of cases) {
    await fixture(async ({ env }) => assert.rejects(readInstalledCandidateInput({ env }), expected), change);
  }
});

test("snapshot release identity cannot fall back to the legacy release", async () => {
  for (const value of [undefined, "", "   "]) {
    await fixture(async ({ env }) => assert.rejects(readInstalledCandidateInput({ env }), /nonempty platformRelease/),
      (manifest) => { manifest.platformRelease = value; });
  }
});

test("server identity drift and unsafe tarball filenames are refused", async () => {
  await fixture(async ({ env }) => assert.rejects(readInstalledCandidateInput({ env }), /server image digest drift/),
    (manifest) => { manifest.components["honua-server"].image += `@sha256:${"e".repeat(64)}`; });
  await fixture(async ({ env }) => assert.rejects(readInstalledCandidateInput({ env }), /exact npm tarball filename/),
    (manifest) => { manifest.clientArtifacts["sdk-js"].filename = "../other.tgz"; });
});

test("split packages cannot silently come from a different coordinated cut", async () => {
  await fixture(async ({ env }) => assert.rejects(readInstalledCandidateInput({ env }), /coordinated SDK version/),
    (manifest) => { manifest.clientArtifacts.sdk.version = "0.1.13"; });
  await fixture(async ({ env }) => assert.rejects(readInstalledCandidateInput({ env }), /sealed SDK source/),
    (manifest) => { manifest.clientArtifacts.sdk.sourceSha = "e".repeat(40); });
});

test("an unknown mode never silently selects the old candidate", async () => {
  await assert.rejects(readInstalledCandidateInput({ env: { HONUA_INSTALLED_CANDIDATE_MODE: "latest" } }), /unknown installed candidate input mode/);
});

test("the legacy config is not rewritten by snapshot selection", async () => {
  const before = await readFile(path.join(root, "config/installed-package-certification.v1.json"), "utf8");
  await fixture(async ({ env }) => readInstalledCandidateInput({ env }));
  assert.equal(await readFile(path.join(root, "config/installed-package-certification.v1.json"), "utf8"), before);
});

test("workflow is dispatch-only and gates admission before producers", async () => {
  const workflow = parse(await readFile(path.join(root, ".github/workflows/installed-package-certification.yml"), "utf8"));
  assert.equal(workflow.on.schedule, undefined, "no nightly snapshot exists for a schedule to select");
  assert.equal(workflow.on.workflow_dispatch.inputs.candidate_mode.default, "current-release");
  const steps = workflow.jobs.certify.steps;
  const selector = steps.findIndex((step) => step.id === "candidate");
  const releaseCheckout = steps.findIndex((step) => step.with?.repository === "honua-io/honua-release");
  const releasePin = steps.findIndex((step) => step.name === "Pin honua-release checkout to reviewed trunk commit");
  const admission = steps.findIndex((step) => step.id === "release_input");
  assert.ok(selector >= 0 && selector < releaseCheckout && releaseCheckout < releasePin && releasePin < admission);
  assert.equal(steps[releaseCheckout].with.ref, "trunk");
  assert.equal(steps[releaseCheckout].with["persist-credentials"], false);
  assert.match(steps[releasePin].run, /merge-base --is-ancestor "\$RELEASE_SHA" origin\/trunk/);
  assert.match(steps[releasePin].run, /checkout --detach "\$RELEASE_SHA"/);
  const nodeSetup = steps.findIndex((step) => step.uses?.startsWith("actions/setup-node@"));
  assert.ok(nodeSetup >= 0 && nodeSetup < selector);
  assert.equal(steps[nodeSetup].with["node-version"], "22.23.3");
  assert.equal(steps[selector].run, "node scripts/select-installed-candidate.mjs");
  assert.equal(steps[admission].if, "steps.candidate.outputs.mode == 'release-snapshot'");
  assert.equal(steps[admission].with.candidate_ref, "${{ steps.candidate.outputs.candidate_ref }}");
  assert.equal(steps[admission].with.reviewed_release_sha, "${{ steps.candidate.outputs.reviewed_release_sha }}");
  assert.ok(workflow.on.workflow_dispatch.inputs.candidate_mode.options.includes("legacy-regression"));
  assert.match(steps[admission].uses, /^honua-io\/honua-release\/\.github\/actions\/candidate-input@[a-f0-9]{40}$/,
    "candidate admission must use the merged immutable upstream implementation");
  const verifier = steps.findIndex((step) => step.name === "Verify the selected release npm artifacts with the upstream verifier");
  const denominator = steps.findIndex((step) => step.name === "Validate the complete SDK package denominator before execution");
  const firstMap = steps.findIndex((step) => step.id === "quickstart");
  assert.ok(admission < verifier && verifier < denominator && denominator < firstMap);
  assert.match(steps[verifier].run, /verify-candidate-python-requirements\.mjs \.tmp\/honua-release-input\/tools\/requirements-nightly\.txt/);
  assert.match(steps[verifier].run, /pip install --require-hashes --only-binary=:all: -r config\/installed-candidate-python-requirements\.txt/);
  assert.match(steps[verifier].run, /python3 -m venv "\$verifier_env"/);
  assert.match(steps[verifier].run, /"\$verifier_env\/bin\/python" \.tmp\/honua-release-input\/tools\/verify_client_artifacts/);
  assert.match(steps[verifier].run, /verify_client_artifacts\.py[\s\S]*--ecosystem npm/);
  assert.ok(steps.findIndex((step) => step.name === "Remove receipts retained from previous candidates") < admission);
});


test("dispatch advertises the bare immutable SHA accepted by admission", async () => {
  const workflow = parse(await readFile(path.join(root, ".github/workflows/installed-package-certification.yml"), "utf8"));
  assert.match(workflow.on.workflow_dispatch.inputs.candidate_ref.description, /commit SHA, exactly 40 lowercase hex characters/);
  const selection = workflow.jobs.certify.steps.find((step) => step.name === "Require immutable release snapshot selection");
  const directory = await mkdtemp(path.join(tmpdir(), "honua-candidate-selection-"));
  try {
    // Execute the actual workflow body as a fixture file, matching the other
    // workflow tests without an unanalyzable dynamic inline shell launch.
    const scriptPath = path.join(directory, "selection.sh");
    await writeFile(scriptPath, selection.run);
    const sha = "a".repeat(40);
    for (const [candidate, expected] of [[sha, 0], [`refs/nightly-candidates/${sha}`, 1]]) {
      const result = spawnSync("bash", [scriptPath], { encoding: "utf8", env: { ...process.env, RELEASE_SHA: sha, CANDIDATE_SHA: candidate } });
      assert.equal(result.status, expected);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("missing First Map receipts preserve independent certification verdicts", async () => {
  const workflow = parse(await readFile(path.join(root, ".github/workflows/installed-package-certification.yml"), "utf8"));
  const steps = workflow.jobs.certify.steps;
  const upload = steps.findIndex((step) => step.name === "Upload installed First Map measurements");
  for (const id of ["quickstart", "certify", "examples"]) assert.ok(steps.findIndex((step) => step.id === id) < upload);
  assert.equal(steps[upload].if, "always()");
  assert.equal(steps[upload].with["if-no-files-found"], "error");
  assert.notEqual(steps[upload]["continue-on-error"], true);
  for (const [name, producer] of [["Enforce certification verdict", "certify"],
    ["Enforce installed-example verdict", "examples"]]) {
    const verdict = steps.findIndex((step) => step.name === name);
    assert.ok(verdict > upload);
    assert.equal(steps[verdict].if, `always() && steps.${producer}.outcome == 'failure'`);
  }
});


test("snapshot input cannot label a local tarball and removes a previous receipt before refusal", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "honua-mixed-candidate-"));
  const output = path.join(directory, "receipt.json");
  try {
    await writeFile(output, JSON.stringify({ stale: true }));
    const result = spawnSync(process.execPath, [path.join(root, "scripts/installed-quickstart-budget.mjs"),
      "--local-tarball", "--output", output], { cwd: root, encoding: "utf8", timeout: 30_000,
      env: { ...process.env, HONUA_INSTALLED_CANDIDATE_MODE: "release-snapshot" } });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /release-snapshot cannot be combined with --local-tarball/);
    await assert.rejects(readFile(output), { code: "ENOENT" });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

async function withCurrentSelection(selection, run) {
  const directory = await mkdtemp(path.join(tmpdir(), "honua-current-installed-selection-"));
  try {
    await mkdir(path.join(directory, "config"));
    if (selection !== undefined) await writeFile(path.join(directory, "config/installed-candidate-selection.v1.json"),
      JSON.stringify(selection));
    await run(directory);
  } finally { await rm(directory, { recursive: true, force: true }); }
}
const approvedSelection = { schema: "honua.installed-candidate-selection/v1",
  reviewedReleaseSha: "a".repeat(40), candidateRef: "b".repeat(40) };

test("scheduled and default dispatch routes bind the same approved immutable selection", async () => {
  await withCurrentSelection(approvedSelection, async (repositoryRoot) => {
    for (const eventName of ["schedule", "workflow_dispatch"]) {
      const selected = await selectInstalledCandidate({ repositoryRoot, eventName });
      assert.equal(selected.mode, "release-snapshot");
      assert.equal(selected.source, "committed-current-selection");
      assert.equal(selected.reviewedReleaseSha, approvedSelection.reviewedReleaseSha);
      assert.equal(selected.candidateRef, approvedSelection.candidateRef);
      assert.equal(selected.selectionSha256, digest(JSON.stringify(approvedSelection)));
    }
  });
});

test("missing current selection fails closed even when a schedule is offered a legacy fallback", async () => {
  await withCurrentSelection(undefined, async (repositoryRoot) => {
    for (const eventName of ["schedule", "workflow_dispatch"]) {
      await assert.rejects(selectInstalledCandidate({ repositoryRoot, eventName }), /blocked.*no approved immutable/);
    }
    await assert.rejects(selectInstalledCandidate({ repositoryRoot, eventName: "schedule", mode: "legacy-regression" }),
      /legacy fallback is forbidden/);
    assert.deepEqual(await selectInstalledCandidate({ repositoryRoot, eventName: "workflow_dispatch", mode: "legacy-regression" }),
      { mode: "legacy-regression", source: "explicit-legacy-dispatch" });
  });
});

test("mutable, partial, unexpected and unsupported current pointers are rejected", async () => {
  for (const selection of [
    { ...approvedSelection, candidateRef: "trunk" },
    { ...approvedSelection, reviewedReleaseSha: "a".repeat(39) },
    { ...approvedSelection, candidateRef: "B".repeat(40) },
    { ...approvedSelection, schema: "other/v1" },
    { ...approvedSelection, packages: [] },
    { schema: approvedSelection.schema, candidateRef: approvedSelection.candidateRef },
  ]) {
    await withCurrentSelection(selection, async (repositoryRoot) => {
      await assert.rejects(selectInstalledCandidate({ repositoryRoot, eventName: "schedule" }));
    });
  }
});

test("explicit snapshot stays independent and cannot override current or legacy selections", async () => {
  const refs = { reviewedReleaseSha: approvedSelection.reviewedReleaseSha, candidateRef: approvedSelection.candidateRef };
  await withCurrentSelection(undefined, async (repositoryRoot) => {
    assert.deepEqual(await selectInstalledCandidate({ repositoryRoot, eventName: "workflow_dispatch", mode: "release-snapshot", ...refs }),
      { mode: "release-snapshot", source: "explicit-snapshot-dispatch", ...refs });
    for (const mode of ["current-release", "legacy-regression", "unknown"]) {
      await assert.rejects(selectInstalledCandidate({ repositoryRoot, eventName: "workflow_dispatch", mode, ...refs }));
    }
    await assert.rejects(selectInstalledCandidate({ repositoryRoot, eventName: "workflow_dispatch", mode: "release-snapshot", ...refs,
      candidateRef: `refs/nightly-candidates/${refs.candidateRef}` }));
  });
});
