import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_SPEC_PATH,
  buildDockerRunArgs,
  classifyCapabilityFailure,
  loadCapabilityMatrixSpec,
  parseArgs,
  selectProfiles,
  summarizeMatrixRun,
} from "../../scripts/run-capability-matrix.mjs";

const REPO_ROOT = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "..", "..");
const VALID_DIGEST_IMAGE = `ghcr.io/honua-io/honua-server@sha256:${"a".repeat(64)}`;

test("loads and validates the committed cross-SDK capability matrix spec", () => {
  const spec = loadCapabilityMatrixSpec(DEFAULT_SPEC_PATH);
  assert.equal(spec.schemaVersion, 1);
  assert.equal(spec.serverImageEnv, "HONUA_CANDIDATE_IMAGE");
  assert.deepEqual(spec.supportedSdks, ["js", "python", "dotnet", "mobile"]);

  const ids = spec.profiles.map((profile) => profile.id);
  assert.deepEqual(ids, ["full-stack", "ogc-readonly", "grpc-only", "auth-rls-scoped", "cloud-native-static"]);

  const staticProfile = spec.profiles.find((profile) => profile.id === "cloud-native-static");
  assert.equal(staticProfile.kind, "static-cdn");
  assert.deepEqual(staticProfile.artifacts, ["pmtiles", "geoparquet-v2", "cog"]);
  assert.ok(staticProfile.disabledCapabilities.includes("applyEdits"));
});

test("rejects malformed specs with overlapping advertised/disabled capabilities or missing profiles", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "honua-cap-spec-"));
  try {
    const brokenOverlap = path.join(dir, "overlap.json");
    const spec = loadCapabilityMatrixSpec(DEFAULT_SPEC_PATH);
    spec.profiles[0].disabledCapabilities = ["query"];
    writeFileSync(brokenOverlap, JSON.stringify(spec));
    assert.throws(() => loadCapabilityMatrixSpec(brokenOverlap), /both advertised and disabled/);

    const missingProfile = path.join(dir, "missing.json");
    const incomplete = loadCapabilityMatrixSpec(DEFAULT_SPEC_PATH);
    incomplete.profiles = incomplete.profiles.filter((profile) => profile.id !== "grpc-only");
    writeFileSync(missingProfile, JSON.stringify(incomplete));
    assert.throws(() => loadCapabilityMatrixSpec(missingProfile), /missing required profile "grpc-only"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("selects profiles and constructs deterministic docker run args for HONUA_CANDIDATE_IMAGE", () => {
  const spec = loadCapabilityMatrixSpec(DEFAULT_SPEC_PATH);
  const selected = selectProfiles(spec, ["ogc-readonly", "auth-rls-scoped"]);
  assert.deepEqual(
    selected.map((profile) => profile.id),
    ["ogc-readonly", "auth-rls-scoped"],
  );
  assert.throws(() => selectProfiles(spec, ["unknown-profile"]), /Unknown capability profile/);

  const docker = buildDockerRunArgs({ profile: selected[0], image: VALID_DIGEST_IMAGE, hostPort: 19081 });
  assert.equal(docker.baseUrl, "http://127.0.0.1:19081");
  assert.ok(docker.args.includes("HONUA_ENABLE_OGC_FEATURES=true"));
  assert.ok(docker.args.includes("HONUA_ENABLE_EDITING=false"));
  assert.equal(docker.args.at(-1), VALID_DIGEST_IMAGE);

  assert.throws(
    () => buildDockerRunArgs({ profile: selected[0], image: "ghcr.io/honua-io/honua-server:latest" }),
    /immutable Honua server digest/,
  );

  const staticProfile = selectProfiles(spec, ["cloud-native-static"])[0];
  assert.throws(() => buildDockerRunArgs({ profile: staticProfile, image: VALID_DIGEST_IMAGE }), /non-docker profile/);
});

function assertServerAndInfraFailures() {
  const infra = classifyCapabilityFailure({ sdk: "js", dockerFailed: true, detail: "daemon unavailable" });
  assert.equal(infra.pass, false);
  assert.equal(infra.failureClass, "Class D-Infra");
  assert.equal(infra.attribution, "infra");

  const server500 = classifyCapabilityFailure({ sdk: "python", serverHealthOk: true, serverHttpStatus: 503 });
  assert.equal(server500.pass, false);
  assert.equal(server500.failureClass, "Class C-Server");
  assert.equal(server500.actionableTarget, "honua-server");

  const serverLeakedCap = classifyCapabilityFailure({
    sdk: "dotnet",
    serverHealthOk: true,
    serverAllowedDisabledCapability: true,
  });
  assert.equal(serverLeakedCap.failureClass, "Class C-Server");
}

function assertSdkFailuresAndPass() {
  const sdkSilentEmpty = classifyCapabilityFailure({
    sdk: "js",
    serverHealthOk: true,
    sdkReturnedSilentEmpty: true,
  });
  assert.equal(sdkSilentEmpty.pass, false);
  assert.equal(sdkSilentEmpty.failureClass, "Class C-SDK");
  assert.equal(sdkSilentEmpty.actionableTarget, "honua-sdk-js");
  assert.match(sdkSilentEmpty.reason, /HonuaCapabilityNotSupportedError/);

  const sdkErrorMismatch = classifyCapabilityFailure({
    sdk: "mobile",
    serverHealthOk: true,
    sdkErrorCodeMismatch: true,
    expectedErrorCode: "core.capability-not-supported",
    actualErrorCode: "generic-error",
  });
  assert.equal(sdkErrorMismatch.failureClass, "Class C-SDK");
  assert.equal(sdkErrorMismatch.actionableTarget, "honua-sdk-mobile");

  const passing = classifyCapabilityFailure({ sdk: "js", serverHealthOk: true });
  assert.equal(passing.pass, true);
  assert.equal(passing.failureClass, null);
  assert.equal(passing.attribution, "none");
}

test("attributes server, SDK, and infra failures cleanly to Class C-Server vs Class C-SDK vs Class D-Infra", () => {
  assertServerAndInfraFailures();
  assertSdkFailuresAndPass();
});

test("summarizes matrix runs and CLI --dry-run produces valid JSON output across all 5 profiles", () => {
  const spec = loadCapabilityMatrixSpec(DEFAULT_SPEC_PATH);
  const summary = summarizeMatrixRun({
    spec,
    sdk: "js",
    image: VALID_DIGEST_IMAGE,
    results: [
      { profileId: "full-stack", classification: classifyCapabilityFailure({ sdk: "js", serverHealthOk: true }) },
      { profileId: "ogc-readonly", classification: classifyCapabilityFailure({ sdk: "js", sdkReturnedSilentEmpty: true }) },
      { profileId: "grpc-only", classification: classifyCapabilityFailure({ sdk: "js", serverHttpStatus: 500 }) },
    ],
  });
  assert.equal(summary.summary.profiles, 3);
  assert.equal(summary.summary.passed, 1);
  assert.equal(summary.summary.failed, 2);
  assert.deepEqual(summary.summary.byFailureClass, {
    "Class C-Server": 1,
    "Class C-SDK": 1,
    "Class D-Infra": 0,
  });

  const parsed = parseArgs(["--sdk", "python", "--profiles", "full-stack,cloud-native-static", "--dry-run"]);
  assert.equal(parsed.sdk, "python");
  assert.deepEqual(parsed.profiles, ["full-stack", "cloud-native-static"]);
  assert.equal(parsed.dryRun, true);

  const cli = spawnSync(
    process.execPath,
    [path.join(REPO_ROOT, "scripts", "run-capability-matrix.mjs"), "--sdk", "js", "--dry-run"],
    { encoding: "utf8" },
  );
  assert.equal(cli.status, 0, cli.stderr);
  const payload = JSON.parse(cli.stdout);
  assert.equal(payload.summary.profiles, 5);
  assert.equal(payload.summary.passed, 5);
});
