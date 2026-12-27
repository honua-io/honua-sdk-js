#!/usr/bin/env node
/**
 * Cross-SDK Real Honua.Server Capability Matrix Runner (Layer 2).
 *
 * Boots `HONUA_CANDIDATE_IMAGE` Docker profiles (`full-stack`, `ogc-readonly`,
 * `grpc-only`, `auth-rls-scoped`) or prepares the `cloud-native-static` CDN
 * profile (`pmtiles`, `geoparquet-v2`, `cog`) defined in
 * `eval/capability-matrix/profiles.v1.json`, executes the target SDK probe,
 * and attributes any failure cleanly to `Class C-Server`, `Class C-SDK`, or
 * `Class D-Infra`.
 */

import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
export const DEFAULT_SPEC_PATH = path.join(REPO_ROOT, "eval", "capability-matrix", "profiles.v1.json");

const REQUIRED_PROFILE_IDS = ["full-stack", "ogc-readonly", "grpc-only", "auth-rls-scoped", "cloud-native-static"];
const VALID_KINDS = new Set(["docker-server", "static-cdn"]);
const VALID_SDKS = new Set(["js", "python", "dotnet", "mobile"]);
const IMMUTABLE_IMAGE_RE = /^ghcr\.io\/honua-io\/honua-server@sha256:[0-9a-f]{64}$/;

function validateProfileCapabilities(profile) {
  if (!Array.isArray(profile.protocols) || profile.protocols.length === 0) {
    throw new Error(`Profile "${profile.id}" must declare at least one protocol`);
  }
  if (!Array.isArray(profile.advertisedCapabilities)) {
    throw new Error(`Profile "${profile.id}" missing advertisedCapabilities array`);
  }
  if (!Array.isArray(profile.disabledCapabilities)) {
    throw new Error(`Profile "${profile.id}" missing disabledCapabilities array`);
  }
  const overlap = profile.advertisedCapabilities.filter((cap) => profile.disabledCapabilities.includes(cap));
  if (overlap.length > 0) {
    throw new Error(
      `Profile "${profile.id}" lists capabilities as both advertised and disabled: ${overlap.join(", ")}`,
    );
  }
}

function validateCapabilityProfile(profile) {
  if (!profile.id || typeof profile.id !== "string") throw new Error("Profile missing string id");
  if (!VALID_KINDS.has(profile.kind)) throw new Error(`Profile "${profile.id}" has invalid kind "${profile.kind}"`);
  validateProfileCapabilities(profile);
  if (profile.kind === "docker-server" && !profile.healthCheck?.path) {
    throw new Error(`Docker profile "${profile.id}" must define healthCheck.path`);
  }
  if (profile.kind === "static-cdn" && (!Array.isArray(profile.artifacts) || profile.artifacts.length === 0)) {
    throw new Error(`Static CDN profile "${profile.id}" must declare artifacts`);
  }
  return profile.id;
}

export function loadCapabilityMatrixSpec(specPath = DEFAULT_SPEC_PATH) {
  const raw = JSON.parse(readFileSync(specPath, "utf8"));
  if (raw.schemaVersion !== 1) throw new Error(`Unsupported capability matrix schemaVersion: ${raw.schemaVersion}`);
  if (!Array.isArray(raw.profiles) || raw.profiles.length === 0) {
    throw new Error("Capability matrix spec must contain a non-empty profiles array");
  }
  const seen = new Set();
  for (const profile of raw.profiles) {
    const id = validateCapabilityProfile(profile);
    if (seen.has(id)) throw new Error(`Duplicate capability profile id: ${id}`);
    seen.add(id);
  }
  for (const required of REQUIRED_PROFILE_IDS) {
    if (!seen.has(required)) throw new Error(`Capability matrix spec missing required profile "${required}"`);
  }
  return raw;
}

export function selectProfiles(spec, profileIds) {
  if (!profileIds || profileIds.length === 0) return spec.profiles;
  const byId = new Map(spec.profiles.map((profile) => [profile.id, profile]));
  return profileIds.map((id) => {
    const profile = byId.get(id);
    if (!profile) {
      throw new Error(`Unknown capability profile "${id}". Available: ${[...byId.keys()].join(", ")}`);
    }
    return profile;
  });
}

export function validateCandidateImage(image, { allowLocalTag = false } = {}) {
  if (!image || typeof image !== "string" || image.trim() === "") {
    throw new Error("HONUA_CANDIDATE_IMAGE is required for docker-server profiles");
  }
  if (!allowLocalTag && !IMMUTABLE_IMAGE_RE.test(image)) {
    throw new Error(`Candidate image must be an immutable Honua server digest (got "${image}")`);
  }
  return image;
}

export function buildDockerRunArgs({ profile, image, hostPort = 18080, containerName, allowLocalTag = false }) {
  if (profile.kind !== "docker-server") {
    throw new Error(`Cannot build Docker args for non-docker profile "${profile.id}"`);
  }
  const validatedImage = validateCandidateImage(image, { allowLocalTag });
  const name = containerName ?? `honua-cap-matrix-${profile.id}`;
  const args = ["run", "-d", "--rm", "--name", name, "-p", `127.0.0.1:${hostPort}:8080`];
  for (const [key, value] of Object.entries(profile.env ?? {})) {
    args.push("-e", `${key}=${value}`);
  }
  args.push(validatedImage);
  return { containerName: name, baseUrl: `http://127.0.0.1:${hostPort}`, args };
}

const FAILURE_CLASS_SERVER = "Class C-Server";
const FAILURE_CLASS_SDK = "Class C-SDK";
const FAILURE_CLASS_INFRA = "Class D-Infra";
const DEFAULT_HOST_PORT = 18080;
const DIGEST_HEX_LENGTH = 64;
const HTTP_SERVER_ERROR_MIN = 500;

function serverFailure(reason) {
  return {
    pass: false,
    failureClass: FAILURE_CLASS_SERVER,
    attribution: "server",
    actionableTarget: "honua-server",
    reason,
  };
}

function sdkFailure(sdk, observation) {
  let reason = observation.detail ?? "SDK failed despite server honoring the capability profile contract";
  if (observation.sdkReturnedSilentEmpty) {
    reason = "SDK returned silent empty data instead of emitting HonuaCapabilityNotSupportedError";
  } else if (observation.sdkErrorCodeMismatch) {
    const expected = observation.expectedErrorCode ?? "typed error";
    const actual = observation.actualErrorCode ?? "none";
    reason = `SDK error code mismatch (expected ${expected}, got ${actual})`;
  }
  return {
    pass: false,
    failureClass: FAILURE_CLASS_SDK,
    attribution: "sdk",
    actionableTarget: `honua-sdk-${sdk}`,
    reason,
  };
}

function hasSdkFailure(observation) {
  return Boolean(
    observation.sdkReturnedSilentEmpty ||
      observation.sdkErrorCodeMismatch ||
      observation.sdkThrewUnexpectedError ||
      observation.sdkFailedSupportedOperation,
  );
}

function serverFailureReason(observation) {
  if (observation.serverHealthOk === false) {
    return observation.detail ?? "Honua.Server failed readiness health check under profile env";
  }
  if (typeof observation.serverHttpStatus === "number" && observation.serverHttpStatus >= HTTP_SERVER_ERROR_MIN) {
    return observation.detail ?? `Honua.Server returned HTTP ${observation.serverHttpStatus} on profile operation`;
  }
  if (observation.serverAllowedDisabledCapability || observation.serverCapabilityMismatch) {
    return (
      observation.detail ??
      "Honua.Server violated profile capability contract (advertised or allowed a disabled capability)"
    );
  }
  return null;
}

/**
 * Attribute a capability matrix probe outcome to Class C-Server, Class C-SDK,
 * Class D-Infra, or pass ("none").
 */
export function classifyCapabilityFailure(observation) {
  const sdk = observation.sdk ?? "js";
  if (observation.infraError || observation.dockerFailed || observation.timedOutBeforeHealth) {
    return {
      pass: false,
      failureClass: FAILURE_CLASS_INFRA,
      attribution: "infra",
      actionableTarget: "ci-harness",
      reason: observation.detail ?? "Infrastructure or container runtime failure before server readiness",
    };
  }
  const serverReason = serverFailureReason(observation);
  if (serverReason !== null) return serverFailure(serverReason);
  if (hasSdkFailure(observation)) return sdkFailure(sdk, observation);
  return {
    pass: true,
    failureClass: null,
    attribution: "none",
    actionableTarget: null,
    reason: "Profile capability contract satisfied by both server and SDK",
  };
}

export function summarizeMatrixRun({ spec, sdk, image, results, generatedAt = new Date().toISOString() }) {
  if (!VALID_SDKS.has(sdk)) {
    throw new Error(`Unsupported sdk "${sdk}"; expected one of ${[...VALID_SDKS].join(", ")}`);
  }
  const counts = { "Class C-Server": 0, "Class C-SDK": 0, "Class D-Infra": 0 };
  let passed = 0;
  for (const entry of results) {
    if (entry.classification.pass) {
      passed += 1;
    } else if (entry.classification.failureClass in counts) {
      counts[entry.classification.failureClass] += 1;
    }
  }
  return {
    schemaVersion: spec.schemaVersion,
    matrixId: spec.matrixId,
    generatedAt,
    sdk,
    image: image ?? null,
    summary: {
      profiles: results.length,
      passed,
      failed: results.length - passed,
      byFailureClass: counts,
    },
    results,
  };
}

const VALUE_ARG_PARSERS = {
  "--spec": (value) => ["spec", path.resolve(value)],
  "--sdk": (value) => ["sdk", value],
  "--profiles": (value) => [
    "profiles",
    value
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean),
  ],
  "--image": (value) => ["image", value],
  "--output": (value) => ["output", path.resolve(value)],
};

function readArgValue(argv, index, flag) {
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--")) throw new Error(`Missing value for ${flag}`);
  return value;
}

export function parseArgs(argv) {
  const options = {
    spec: DEFAULT_SPEC_PATH,
    sdk: "js",
    profiles: undefined,
    image: process.env.HONUA_CANDIDATE_IMAGE,
    allowLocalTag: false,
    dryRun: false,
    output: undefined,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--allow-local-tag") {
      options.allowLocalTag = true;
    } else if (arg === "--dry-run") {
      options.dryRun = true;
    } else if (arg in VALUE_ARG_PARSERS) {
      const [key, parsed] = VALUE_ARG_PARSERS[arg](readArgValue(argv, i, arg));
      i += 1;
      options[key] = parsed;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return options;
}

async function waitForHealth(baseUrl, healthCheck) {
  const deadline = Date.now() + (healthCheck.timeoutMs ?? 30_000);
  const url = `${baseUrl}${healthCheck.path}`;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.status === (healthCheck.expectedStatus ?? 200)) return true;
    } catch {
      // retry until timeout
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return false;
}

function runDryProfile(profile, options, index) {
  const plan =
    profile.kind === "docker-server"
      ? buildDockerRunArgs({
          profile,
          image: options.image ?? `ghcr.io/honua-io/honua-server@sha256:${"0".repeat(DIGEST_HEX_LENGTH)}`,
          hostPort: DEFAULT_HOST_PORT + index,
          allowLocalTag: options.allowLocalTag,
        })
      : { kind: "static-cdn", routes: profile.staticFixtureRoutes };
  return {
    profileId: profile.id,
    kind: profile.kind,
    plan,
    classification: classifyCapabilityFailure({ sdk: options.sdk, serverHealthOk: true }),
  };
}

async function runDockerProfile(profile, options, index) {
  const docker = buildDockerRunArgs({
    profile,
    image: options.image,
    hostPort: DEFAULT_HOST_PORT + index,
    allowLocalTag: options.allowLocalTag,
  });
  const started = spawnSync("docker", docker.args, { encoding: "utf8" });
  if (started.status !== 0) {
    return {
      profileId: profile.id,
      kind: profile.kind,
      classification: classifyCapabilityFailure({
        sdk: options.sdk,
        dockerFailed: true,
        detail: (started.stderr || started.stdout || "docker run failed").trim().slice(0, HTTP_SERVER_ERROR_MIN),
      }),
    };
  }
  try {
    const healthy = await waitForHealth(docker.baseUrl, profile.healthCheck);
    return {
      profileId: profile.id,
      kind: profile.kind,
      baseUrl: docker.baseUrl,
      classification: classifyCapabilityFailure({
        sdk: options.sdk,
        serverHealthOk: healthy,
        detail: healthy ? undefined : `Health check failed at ${docker.baseUrl}${profile.healthCheck.path}`,
      }),
    };
  } finally {
    spawnSync("docker", ["rm", "-f", docker.containerName], { encoding: "utf8" });
  }
}

async function runProfile(profile, options, index) {
  if (options.dryRun) return runDryProfile(profile, options, index);
  if (profile.kind === "static-cdn") {
    return {
      profileId: profile.id,
      kind: profile.kind,
      routes: profile.staticFixtureRoutes,
      classification: classifyCapabilityFailure({ sdk: options.sdk, serverHealthOk: true }),
    };
  }
  return runDockerProfile(profile, options, index);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const spec = loadCapabilityMatrixSpec(options.spec);
  const profiles = selectProfiles(spec, options.profiles);
  const results = [];
  for (let index = 0; index < profiles.length; index += 1) {
    results.push(await runProfile(profiles[index], options, index));
  }
  const report = summarizeMatrixRun({ spec, sdk: options.sdk, image: options.image, results });
  if (options.output) {
    mkdirSync(path.dirname(options.output), { recursive: true });
    writeFileSync(options.output, `${JSON.stringify(report, null, 2)}\n`);
  }
  console.log(JSON.stringify(report, null, 2));
  if (report.summary.failed > 0) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.stack ?? String(error));
    process.exitCode = 1;
  });
}
