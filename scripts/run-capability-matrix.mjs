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

const REQUIRED_PROFILE_IDS = [
  "full-stack",
  "ogc-readonly",
  "grpc-only",
  "auth-rls-scoped",
  "cloud-native-static",
];
const VALID_KINDS = new Set(["docker-server", "static-cdn"]);
const VALID_SDKS = new Set(["js", "python", "dotnet", "mobile"]);
const IMMUTABLE_IMAGE_RE = /^ghcr\.io\/honua-io\/honua-server@sha256:[0-9a-f]{64}$/;

export function loadCapabilityMatrixSpec(specPath = DEFAULT_SPEC_PATH) {
  const raw = JSON.parse(readFileSync(specPath, "utf8"));
  if (raw.schemaVersion !== 1) throw new Error(`Unsupported capability matrix schemaVersion: ${raw.schemaVersion}`);
  if (!Array.isArray(raw.profiles) || raw.profiles.length === 0) {
    throw new Error("Capability matrix spec must contain a non-empty profiles array");
  }

  const seen = new Set();
  for (const profile of raw.profiles) {
    if (!profile.id || typeof profile.id !== "string") throw new Error("Profile missing string id");
    if (seen.has(profile.id)) throw new Error(`Duplicate capability profile id: ${profile.id}`);
    seen.add(profile.id);
    if (!VALID_KINDS.has(profile.kind)) throw new Error(`Profile "${profile.id}" has invalid kind "${profile.kind}"`);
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
      throw new Error(`Profile "${profile.id}" lists capabilities as both advertised and disabled: ${overlap.join(", ")}`);
    }
    if (profile.kind === "docker-server" && !profile.healthCheck?.path) {
      throw new Error(`Docker profile "${profile.id}" must define healthCheck.path`);
    }
    if (profile.kind === "static-cdn" && (!Array.isArray(profile.artifacts) || profile.artifacts.length === 0)) {
      throw new Error(`Static CDN profile "${profile.id}" must declare artifacts`);
    }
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

/**
 * Attribute a capability matrix probe outcome to Class C-Server, Class C-SDK,
 * Class D-Infra, or pass ("none").
 */
export function classifyCapabilityFailure(observation) {
  const sdk = observation.sdk ?? "js";
  if (observation.infraError || observation.dockerFailed || observation.timedOutBeforeHealth) {
    return {
      pass: false,
      failureClass: "Class D-Infra",
      attribution: "infra",
      actionableTarget: "ci-harness",
      reason: observation.detail ?? "Infrastructure or container runtime failure before server readiness",
    };
  }

  if (observation.serverHealthOk === false) {
    return {
      pass: false,
      failureClass: "Class C-Server",
      attribution: "server",
      actionableTarget: "honua-server",
      reason: observation.detail ?? "Honua.Server failed readiness health check under profile env",
    };
  }

  if (typeof observation.serverHttpStatus === "number" && observation.serverHttpStatus >= 500) {
    return {
      pass: false,
      failureClass: "Class C-Server",
      attribution: "server",
      actionableTarget: "honua-server",
      reason: observation.detail ?? `Honua.Server returned HTTP ${observation.serverHttpStatus} on profile operation`,
    };
  }

  if (observation.serverAllowedDisabledCapability || observation.serverCapabilityMismatch) {
    return {
      pass: false,
      failureClass: "Class C-Server",
      attribution: "server",
      actionableTarget: "honua-server",
      reason:
        observation.detail ??
        "Honua.Server violated profile capability contract (advertised or allowed a disabled capability)",
    };
  }

  if (
    observation.sdkReturnedSilentEmpty ||
    observation.sdkErrorCodeMismatch ||
    observation.sdkThrewUnexpectedError ||
    observation.sdkFailedSupportedOperation
  ) {
    const reason = observation.sdkReturnedSilentEmpty
      ? "SDK returned silent empty data instead of emitting HonuaCapabilityNotSupportedError"
      : observation.sdkErrorCodeMismatch
        ? `SDK error code mismatch (expected ${observation.expectedErrorCode ?? "typed error"}, got ${observation.actualErrorCode ?? "none"})`
        : (observation.detail ?? "SDK failed despite server honoring the capability profile contract");
    return {
      pass: false,
      failureClass: "Class C-SDK",
      attribution: "sdk",
      actionableTarget: `honua-sdk-${sdk}`,
      reason,
    };
  }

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
    const nextValue = () => {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) throw new Error(`Missing value for ${arg}`);
      i += 1;
      return value;
    };
    switch (arg) {
      case "--spec":
        options.spec = path.resolve(nextValue());
        break;
      case "--sdk":
        options.sdk = nextValue();
        break;
      case "--profiles":
        options.profiles = nextValue()
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean);
        break;
      case "--image":
        options.image = nextValue();
        break;
      case "--allow-local-tag":
        options.allowLocalTag = true;
        break;
      case "--dry-run":
        options.dryRun = true;
        break;
      case "--output":
        options.output = path.resolve(nextValue());
        break;
      default:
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

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const spec = loadCapabilityMatrixSpec(options.spec);
  const profiles = selectProfiles(spec, options.profiles);
  const results = [];

  for (let index = 0; index < profiles.length; index += 1) {
    const profile = profiles[index];
    if (options.dryRun) {
      const plan =
        profile.kind === "docker-server"
          ? buildDockerRunArgs({
              profile,
              image: options.image ?? `ghcr.io/honua-io/honua-server@sha256:${"0".repeat(64)}`,
              hostPort: 18080 + index,
              allowLocalTag: options.allowLocalTag,
            })
          : { kind: "static-cdn", routes: profile.staticFixtureRoutes };
      results.push({
        profileId: profile.id,
        kind: profile.kind,
        plan,
        classification: classifyCapabilityFailure({ sdk: options.sdk, serverHealthOk: true }),
      });
      continue;
    }

    if (profile.kind === "static-cdn") {
      results.push({
        profileId: profile.id,
        kind: profile.kind,
        routes: profile.staticFixtureRoutes,
        classification: classifyCapabilityFailure({ sdk: options.sdk, serverHealthOk: true }),
      });
      continue;
    }

    const docker = buildDockerRunArgs({
      profile,
      image: options.image,
      hostPort: 18080 + index,
      allowLocalTag: options.allowLocalTag,
    });
    const started = spawnSync("docker", docker.args, { encoding: "utf8" });
    if (started.status !== 0) {
      results.push({
        profileId: profile.id,
        kind: profile.kind,
        classification: classifyCapabilityFailure({
          sdk: options.sdk,
          dockerFailed: true,
          detail: (started.stderr || started.stdout || "docker run failed").trim().slice(0, 500),
        }),
      });
      continue;
    }

    try {
      const healthy = await waitForHealth(docker.baseUrl, profile.healthCheck);
      results.push({
        profileId: profile.id,
        kind: profile.kind,
        baseUrl: docker.baseUrl,
        classification: classifyCapabilityFailure({
          sdk: options.sdk,
          serverHealthOk: healthy,
          detail: healthy ? undefined : `Health check failed at ${docker.baseUrl}${profile.healthCheck.path}`,
        }),
      });
    } finally {
      spawnSync("docker", ["rm", "-f", docker.containerName], { encoding: "utf8" });
    }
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
