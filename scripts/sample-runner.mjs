#!/usr/bin/env node

import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { copyFile, lstat, mkdir, readFile, readdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import {
  canonicalCommand,
  classifySampleCommand,
  isPlaywrightCommand,
  parseSampleCommand,
} from "./lib/sample-command.mjs";
import { verifyPreparedSdkArtifact } from "./lib/prepared-sdk-artifact.mjs";
import { expectedGateCommand } from "./lib/sample-gates.mjs";
import { npmInvocation, npxInvocation } from "./lib/npm-cli.mjs";
import { PATH_CLI_OWNER_GATE_FLAG } from "./lib/path-cli-runner.mjs";
import {
  assignWindowsJobLease,
  captureProcessIdentity,
  disposeWindowsJobLease,
  observeWindowsJobLease,
  terminateOwnedProcessHandle,
  terminateProcessTree,
} from "./lib/process-tree.mjs";

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG_PATH = path.join(PROJECT_ROOT, "samples/catalog.v2.json");
const KIT_PATH = path.join(PROJECT_ROOT, "examples/_kit/manifest.v1.json");
const PACKAGE_PATH = path.join(PROJECT_ROOT, "package.json");
const ACTIONS = new Set(["list", "dev", "typecheck", "build", "test", "verify"]);
const SDK_MODES = new Set(["source", "packed"]);
const TRACKS = new Set(["golden", "recipe", "lab", "fixture"]);
const PLAYWRIGHT_BROWSERS = new Set(["chromium", "firefox", "webkit"]);
const PROFILE_GATE_KEYS = [
  "packedBuild",
  "browser",
  "accessibility",
  "console",
  "responsive",
  "screenshot",
  "performance",
  "liveEvidence",
];
const SAFE_HOST_ENVIRONMENT = new Set([
  "CI",
  "DISPLAY",
  "HOME",
  "HONUA_BUILD_SLOTS",
  "LANG",
  "LC_ALL",
  "LOGNAME",
  "PATH",
  "PATHEXT",
  "PLAYWRIGHT_BROWSERS_PATH",
  "SYSTEMROOT",
  "TEMP",
  "TMP",
  "TMPDIR",
  "USER",
  "XDG_CACHE_HOME",
  "XDG_CONFIG_HOME",
  "XDG_RUNTIME_DIR",
]);
const MAX_CAPTURE_BYTES = 8 * 1024 * 1024;
const MAX_GATE_ARTIFACT_BYTES = 16 * 1024 * 1024;
const GOLDEN_VISUAL_EVIDENCE_PATH = "samples/dist/golden-journey-visual-evidence.v1.json";
const GOLDEN_VISUAL_EVIDENCE_FORMAT = "honua.sdk.golden-journey-visual-evidence.v1";
const MAX_PACKED_FILES = 6_000;
const MAX_PACKED_BYTES = 128 * 1024 * 1024;
const PLAYWRIGHT_EVIDENCE_ROOT = "test/playwright";
const EVIDENCE_LOCK_OWNER_FORMAT = "honua.sdk.sample-evidence-lock-owner.v1";
const UUID_V4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const evidenceLockStates = new WeakMap();

function derivedArtifactsRelaxed() {
  return /^(1|true|yes|on)$/i.test(process.env.HONUA_DERIVED_ARTIFACTS_RELAX ?? "");
}

function fail(message) {
  throw new Error(message);
}

export function validatePackedTarListings(memberOutput, verboseOutput) {
  const members = memberOutput.trim().split("\n");
  if (members.length === 0 || members.length > MAX_PACKED_FILES || members.some((member) => member.length === 0)) {
    fail("packed SDK tar member count is invalid");
  }
  const uniqueMembers = new Set();
  for (const member of members) {
    if (!member.startsWith("package/") || member.includes("\\") || member.split("/").includes("..")) {
      fail(`unsafe packed SDK tar member: ${member}`);
    }
    if (path.posix.normalize(member) !== member) fail(`noncanonical packed SDK tar member: ${member}`);
    if (uniqueMembers.has(member)) fail(`duplicate packed SDK tar member: ${member}`);
    uniqueMembers.add(member);
  }
  const verboseMembers = verboseOutput.trim().split("\n");
  if (verboseMembers.length !== members.length) fail("packed SDK tar listings disagree");
  let declaredBytes = 0;
  for (let index = 0; index < verboseMembers.length; index += 1) {
    const line = verboseMembers[index];
    const type = line[0];
    if (type !== "-" && type !== "d") {
      fail(`packed SDK tar contains a link, device, or unsupported member: ${members[index]}`);
    }
    const member = members[index];
    const memberSuffix = ` ${member}`;
    if (!line.endsWith(memberSuffix)) fail(`packed SDK tar member ordering or path metadata disagrees: ${line}`);
    const metadata = line.slice(0, -memberSuffix.length).trim().split(/\s+/);
    const sizeToken = metadata[1]?.includes("/") ? metadata[2] : metadata[4];
    const expectedMetadataFields = metadata[1]?.includes("/") ? 5 : 8;
    const size = Number(sizeToken);
    if (metadata.length !== expectedMetadataFields || !Number.isSafeInteger(size) || size < 0) {
      fail(`could not parse packed SDK tar member metadata: ${line}`);
    }
    if (type === "-" && size === 0 && member.endsWith("/")) fail(`packed SDK regular file has a directory path: ${member}`);
    declaredBytes += size;
    if (declaredBytes > MAX_PACKED_BYTES) fail("packed SDK declared bytes exceed the pre-extraction limit");
  }
  return { members, declaredBytes };
}

function isPlainRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
}

function safeRelativePath(value, label) {
  if (typeof value !== "string" || path.isAbsolute(value) || value.includes("\\")) fail(`${label} must be relative`);
  const normalized = path.posix.normalize(value);
  if (normalized !== value || normalized === ".." || normalized.startsWith("../")) fail(`${label} is unsafe: ${value}`);
  return normalized;
}

function parseFlagValue(argv, index, flag) {
  const value = argv[index + 1];
  if (!value || value.startsWith("--")) fail(`${flag} requires a value`);
  return value;
}

export function parseRunnerArgs(argv) {
  const action = argv[0];
  if (!ACTIONS.has(action)) fail(`action must be one of ${[...ACTIONS].join(", ")}`);
  const options = {
    action,
    sdkMode: "source",
    sampleId: undefined,
    track: undefined,
    gate: undefined,
    allowLive: false,
    kitOnly: false,
    dryRun: false,
    json: false,
    qualificationBootstrapAlso: undefined,
  };
  let sdkModeSeen = false;
  for (let index = 1; index < argv.length; index += 1) {
    const flag = argv[index];
    if (["--allow-live", "--dry-run", "--json", "--kit"].includes(flag)) {
      const key =
        flag === "--allow-live" ? "allowLive" : flag === "--dry-run" ? "dryRun" : flag === "--kit" ? "kitOnly" : "json";
      if (options[key]) fail(`duplicate option: ${flag}`);
      options[key] = true;
      continue;
    }
    if (!["--sample", "--track", "--sdk-mode", "--gate", "--qualification-bootstrap-also"].includes(flag)) {
      fail(`unknown option: ${flag}`);
    }
    const value = parseFlagValue(argv, index, flag);
    index += 1;
    if (flag === "--qualification-bootstrap-also") {
      if (options.qualificationBootstrapAlso !== undefined) fail(`duplicate option: ${flag}`);
      options.qualificationBootstrapAlso = value.split(",").map((id) => id.trim());
      continue;
    }
    const key = flag === "--sample" ? "sampleId" : flag === "--track" ? "track" : flag === "--gate" ? "gate" : "sdkMode";
    if (key === "sdkMode") {
      if (sdkModeSeen) fail(`duplicate option: ${flag}`);
      sdkModeSeen = true;
    } else if (options[key] !== undefined) fail(`duplicate option: ${flag}`);
    options[key] = value;
  }
  if (!SDK_MODES.has(options.sdkMode)) fail("--sdk-mode must be source or packed");
  if (options.track && !TRACKS.has(options.track)) fail("--track must be golden, recipe, lab, or fixture");
  if (options.sampleId && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(options.sampleId)) fail("--sample is invalid");
  if (options.sampleId && options.track) fail("--sample and --track are mutually exclusive");
  if (options.kitOnly && (options.sampleId || options.track)) fail("--kit, --sample, and --track are mutually exclusive");
  if (options.gate || options.allowLive || options.qualificationBootstrapAlso) {
    fail("evidence options are unsupported");
  }
  if (action === "dev" && !options.sampleId) fail("dev requires --sample");
  if (options.kitOnly && action === "dev") fail("--kit is not supported by dev");
  return options;
}

function validateCommandGroup(group, execution, scripts, label) {
  if (!isPlainRecord(group) || group.execution !== execution || !Array.isArray(group.commands)) {
    fail(`${label} has an invalid command group`);
  }
  for (const command of group.commands) {
    const argv = parseSampleCommand(command);
    if (argv[0] === "npm" && !Object.hasOwn(scripts, argv[2])) fail(`${label} references unknown npm script ${argv[2]}`);
    const testFile = argv.find((argument) => argument.startsWith("test/"));
    if (testFile && !existsSync(path.join(PROJECT_ROOT, testFile))) fail(`${label} names missing test file ${testFile}`);
  }
}

function sameJson(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

export async function validateSelection(selection, options = {}) {
  const scripts = options.packageScripts ?? {};
  if (!isPlainRecord(selection) || selection.format !== "honua.sdk.sample-ci-selection.v2" || selection.schemaVersion !== 2) {
    fail("sample selection format is invalid");
  }
  if (!Array.isArray(selection.samples) || !Array.isArray(selection.profiles)) fail("sample selection arrays are missing");
  const profileIds = new Set();
  for (const profile of selection.profiles) {
    if (!isPlainRecord(profile) || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(profile.id)) fail("sample profile id is invalid");
    if (profileIds.has(profile.id)) fail(`duplicate sample profile: ${profile.id}`);
    profileIds.add(profile.id);
    if (!isPlainRecord(profile.gates) || !sameJson(Object.keys(profile.gates).sort(), [...PROFILE_GATE_KEYS].sort())) {
      fail(`${profile.id}: profile gate keys are invalid`);
    }
    if (PROFILE_GATE_KEYS.some((key) => typeof profile.gates[key] !== "boolean")) fail(`${profile.id}: profile gates are invalid`);
    if (!Array.isArray(profile.sampleIds) || new Set(profile.sampleIds).size !== profile.sampleIds.length) {
      fail(`${profile.id}: profile sampleIds are invalid`);
    }
  }

  const ids = new Set();
  for (const sample of selection.samples) {
    if (!isPlainRecord(sample) || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(sample.id)) fail("sample selection id is invalid");
    if (ids.has(sample.id)) fail(`duplicate selected sample: ${sample.id}`);
    ids.add(sample.id);
    if (!TRACKS.has(sample.track)) fail(`${sample.id}: invalid track`);
    const sourcePath = safeRelativePath(sample.sourcePath, `${sample.id}.sourcePath`);
    if (!sourcePath.startsWith("examples/") && !sourcePath.startsWith("docs/examples/")) fail(`${sample.id}: sourcePath is outside sample roots`);
    const profile = selection.profiles.find((candidate) => candidate.id === sample.validationProfile);
    if (!profile || !sameJson(sample.gates, profile.gates) || !profile.sampleIds.includes(sample.id)) {
      fail(`${sample.id}: profile membership or gates drifted`);
    }
    if (!isPlainRecord(sample.commandPlan)) fail(`${sample.id}: command plan is invalid`);
    validateCommandGroup(sample.commandPlan.validation, "automatic", scripts, `${sample.id}.validation`);
    validateCommandGroup(sample.commandPlan.fixtureEvidence, "orchestrated", scripts, `${sample.id}.fixtureEvidence`);
    validateCommandGroup(sample.commandPlan.liveEvidence, "scheduled-only", scripts, `${sample.id}.liveEvidence`);
    if (options.checkPaths !== false) {
      const root = path.resolve(options.projectRoot ?? PROJECT_ROOT);
      const lexical = path.resolve(root, sourcePath);
      const metadata = await lstat(lexical);
      const canonicalRoot = await realpath(root);
      const canonical = await realpath(lexical);
      if (
        !canonical.startsWith(`${canonicalRoot}${path.sep}`) ||
        !metadata.isDirectory() ||
        metadata.isSymbolicLink()
      ) {
        fail(`${sample.id}: sourcePath must be a regular non-symlink repository directory`);
      }
    }
  }
  for (const profile of selection.profiles) {
    const expectedIds = selection.samples.filter((sample) => sample.validationProfile === profile.id).map((sample) => sample.id);
    if (!sameJson(profile.sampleIds, expectedIds)) fail(`${profile.id}: profile sampleIds do not exactly match samples`);
  }
  if (options.expectedSelection && !sameJson(selection, options.expectedSelection)) {
    const scopedSampleId = options.scopeGeneratedProjectionFreshnessToSampleId;
    const scopedSample = selection.samples.find((sample) => sample.id === scopedSampleId);
    const expectedScopedSample = options.expectedSelection.samples.find((sample) => sample.id === scopedSampleId);
    const scopedSampleMatches =
      typeof scopedSampleId === "string" &&
      scopedSample !== undefined &&
      expectedScopedSample !== undefined &&
      sameJson(scopedSample, expectedScopedSample);
    if (
      (typeof scopedSampleId === "string" && !scopedSampleMatches) ||
      (typeof scopedSampleId !== "string" && options.deferGeneratedProjectionFreshness !== true)
    ) {
      fail("generated sample selection is stale or modified");
    }
  }
  return selection;
}

async function containedRegularFile(root, container, relative, label) {
  const normalized = safeRelativePath(relative, label);
  const lexicalContainer = path.resolve(root, container);
  const containerMetadata = await lstat(lexicalContainer);
  const canonicalContainer = await realpath(lexicalContainer);
  if (!containerMetadata.isDirectory() || containerMetadata.isSymbolicLink()) {
    fail(`${container} must be a regular non-symlink directory`);
  }
  const absolute = path.resolve(root, normalized);
  const metadata = await lstat(absolute);
  const canonical = await realpath(absolute);
  if (
    !canonical.startsWith(`${canonicalContainer}${path.sep}`) ||
    !metadata.isFile() ||
    metadata.isSymbolicLink()
  ) {
    fail(`${label} must be a regular non-symlink file inside ${container}`);
  }
  return normalized;
}

export async function validateKit(kit, selection, scripts, options = {}) {
  if (!isPlainRecord(kit) || kit.format !== "honua.sdk.sample-kit.v1" || kit.schemaVersion !== 1 || !Array.isArray(kit.samples)) {
    fail("sample kit manifest is invalid");
  }
  const root = path.resolve(options.projectRoot ?? PROJECT_ROOT);
  const ids = new Set();
  for (const sample of kit.samples) {
    if (!isPlainRecord(sample)) fail("sample kit contains an invalid or duplicate sample");
    const selectedSample = selection.samples.find((candidate) => candidate.id === sample.id);
    if (ids.has(sample.id) || !selectedSample) {
      fail("sample kit contains an invalid or duplicate sample");
    }
    ids.add(sample.id);
    safeRelativePath(sample.viteConfig, `${sample.id}.viteConfig`);
    safeRelativePath(sample.tsconfig, `${sample.id}.tsconfig`);
    if (!/^test:playwright:[a-z0-9-]+$/.test(sample.playwrightScript) || !Object.hasOwn(scripts, sample.playwrightScript)) {
      fail(`${sample.id}: sample kit Playwright script is invalid`);
    }
    safeRelativePath(sample.playwrightFile, `${sample.id}.playwrightFile`);
    const playwrightConfig = sample.playwrightConfig === undefined
      ? undefined
      : safeRelativePath(sample.playwrightConfig, `${sample.id}.playwrightConfig`);
    const expectedPlaywrightCommand = playwrightConfig
      ? `playwright test --config ${playwrightConfig} ${sample.playwrightFile}`
      : `playwright test ${sample.playwrightFile}`;
    if (scripts[sample.playwrightScript] !== expectedPlaywrightCommand) {
      fail(`${sample.id}: sample kit Playwright script does not bind its declared file`);
    }
    if (
      typeof sample.playwrightTestTitle !== "string" ||
      sample.playwrightTestTitle.length === 0 ||
      sample.playwrightTestTitle.trim() !== sample.playwrightTestTitle
    ) {
      fail(`${sample.id}: sample kit Playwright title is invalid`);
    }
    if (
      !Array.isArray(sample.playwrightProjects) ||
      sample.playwrightProjects.length === 0 ||
      sample.playwrightProjects.length > PLAYWRIGHT_BROWSERS.size ||
      sample.playwrightProjects.some(
        (project) =>
          !isPlainRecord(project) ||
          !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(project.name) ||
          !PLAYWRIGHT_BROWSERS.has(project.browserName),
      ) ||
      new Set(sample.playwrightProjects.map((project) => project.name)).size !== sample.playwrightProjects.length ||
      new Set(sample.playwrightProjects.map((project) => project.browserName)).size !== sample.playwrightProjects.length
    ) {
      fail(`${sample.id}: sample kit Playwright projects are invalid`);
    }
    if (
      typeof sample.evidenceProject !== "string" ||
      !sample.playwrightProjects.some((project) => project.name === sample.evidenceProject)
    ) {
      fail(`${sample.id}: sample kit evidence project is invalid`);
    }
    if (options.checkPaths !== false) {
      const sourcePath = safeRelativePath(selectedSample.sourcePath, `${sample.id}.sourcePath`);
      await containedRegularFile(root, sourcePath, sample.viteConfig, `${sample.id}.viteConfig`);
      await containedRegularFile(root, sourcePath, sample.tsconfig, `${sample.id}.tsconfig`);
      await containedRegularFile(root, "test/playwright", sample.playwrightFile, `${sample.id}.playwrightFile`);
      if (playwrightConfig) {
        await containedRegularFile(root, ".", playwrightConfig, `${sample.id}.playwrightConfig`);
      }
    }
    if (
      !Array.isArray(sample.sdkEntrypoints) ||
      sample.sdkEntrypoints.length === 0 ||
      new Set(sample.sdkEntrypoints).size !== sample.sdkEntrypoints.length ||
      sample.sdkEntrypoints.some(
        (specifier) => specifier !== "@honua/sdk-js" && !/^@honua\/sdk-js\/[a-z0-9]+(?:[-/][a-z0-9]+)*$/.test(specifier),
      )
    ) {
      fail(`${sample.id}: sample kit SDK entrypoints are invalid`);
    }
    if (
      !Array.isArray(sample.responsiveViewports) ||
      sample.responsiveViewports.length < 2 ||
      sample.responsiveViewports.some(
        (viewport) =>
          !isPlainRecord(viewport) ||
          !Number.isInteger(viewport.width) ||
          !Number.isInteger(viewport.height) ||
          viewport.width < 320 ||
          viewport.height < 320,
      )
    ) {
      fail(`${sample.id}: sample kit responsive viewports are invalid`);
    }
    if (
      !Array.isArray(sample.workflowSelectors) ||
      sample.workflowSelectors.length === 0 ||
      new Set(sample.workflowSelectors).size !== sample.workflowSelectors.length ||
      sample.workflowSelectors.some((selector) => typeof selector !== "string" || !/^#[a-z0-9-]+$/.test(selector))
    ) {
      fail(`${sample.id}: sample kit workflow selectors are invalid`);
    }
  }
  return new Map(kit.samples.map((sample) => [sample.id, sample]));
}

export function selectSamples(selection, options, kitIds) {
  if (options.sampleId) {
    const sample = selection.samples.find((candidate) => candidate.id === options.sampleId);
    if (!sample) fail(`unknown sample: ${options.sampleId}`);
    return [sample];
  }
  if (options.track) return selection.samples.filter((sample) => sample.track === options.track);
  if (options.kitOnly) return selection.samples.filter((sample) => kitIds?.has(sample.id));
  return [...selection.samples];
}

export function commandsForAction(sample, action, kitSample) {
  const commands = sample.commandPlan.validation.commands.map(parseSampleCommand);
  if (action === "verify") return commands;
  const selected = commands.filter((argv) => classifySampleCommand(argv) === action);
  if (action === "test" && selected.length === 0 && kitSample) {
    return [["npm", "run", kitSample.playwrightScript]];
  }
  return selected;
}

export { expectedGateCommand };

export function commandForSpawn(argv, runtime) {
  if (argv[0] === "npm") {
    const args =
      argv[1] === "run" ? ["run", "--ignore-scripts", ...argv.slice(2)] : argv.slice(1);
    const invocation = npmInvocation(args, runtime);
    return [invocation.command, ...invocation.args];
  }
  if (argv[0] === "npx") {
    const invocation = npxInvocation(argv.slice(1), runtime);
    return [invocation.command, ...invocation.args];
  }
  return [...argv];
}

export function safeChildEnvironment(overrides = {}, allowedNames = []) {
  const environment = {};
  for (const name of [...SAFE_HOST_ENVIRONMENT, ...allowedNames]) {
    const value = process.env[name];
    if (value !== undefined) environment[name] = value;
  }
  for (const [name, value] of Object.entries(overrides)) {
    if (value !== undefined) environment[name] = String(value);
  }
  environment.npm_config_update_notifier = "false";
  environment.npm_config_ignore_scripts = "true";
  return environment;
}

function waitForStream(stream) {
  if (!stream) return Promise.resolve();
  return new Promise((resolve, reject) => {
    stream.once("finish", resolve);
    stream.once("error", reject);
  });
}

export class ChildSupervisor {
  #children = new Map();

  async run(argv, options = {}) {
    canonicalCommand(argv);
    const cwd = options.cwd ?? PROJECT_ROOT;
    const env = safeChildEnvironment(
      options.env,
      options.allowedEnvironmentNames,
    );
    const [executable, ...args] = commandForSpawn(argv, { cwd, env });
    const ownerGated =
      process.platform === "win32" && (argv[0] === "npm" || argv[0] === "npx");
    const childArgs = ownerGated
      ? [args[0], PATH_CLI_OWNER_GATE_FLAG, ...args.slice(1)]
      : args;
    const startedAt = performance.now();
    const logPath = options.artifactPath;
    if (logPath) await mkdir(path.dirname(logPath), { recursive: true });
    const log = logPath ? createWriteStream(logPath, { flags: "w" }) : undefined;
    log?.write(`${JSON.stringify({ argv, startedAt: new Date().toISOString() })}\n`);
    let stdout = "";
    let stderr = "";
    let capturedBytes = 0;
    let overflow = false;
    let spawnError;

    let resolveDone;
    const done = new Promise((resolve) => {
      resolveDone = resolve;
    });
    const child = spawn(executable, childArgs, {
      cwd,
      env,
      shell: false,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe", ...(ownerGated ? ["ipc"] : [])],
      windowsHide: ownerGated,
    });
    const ownershipAbort = ownerGated ? new AbortController() : undefined;
    const identity = captureProcessIdentity(child, {
      signal: ownershipAbort?.signal,
    });
    void identity.catch(() => undefined);
    const record = {
      child,
      done,
      identity,
      ownerGated,
      ownership: undefined,
      ownershipAbort,
      stopRequested: false,
      launch: undefined,
      termination: undefined,
    };
    this.#children.set(child, record);
    if (ownerGated) {
      record.launch = (async () => {
        let ownership;
        try {
          const captured = await identity;
          ownership = await assignWindowsJobLease(child, captured, {
            signal: record.ownershipAbort.signal,
          });
          record.ownership = ownership;
          if (record.stopRequested) {
            await disposeWindowsJobLease(ownership);
            throw new Error("Supervised Windows owner stopped before target launch");
          }
          await new Promise((resolve, reject) => {
            child.send({ kind: "launch" }, (error) =>
              error ? reject(error) : resolve(),
            );
          });
          void observeWindowsJobLease(ownership).catch((error) => {
            spawnError ??= error;
          });
          return ownership;
        } catch (error) {
          let launchError = error;
          try {
            if (ownership) {
              await disposeWindowsJobLease(ownership);
            } else {
              await terminateOwnedProcessHandle(child, {
                signal: "SIGKILL",
                timeoutMs: 500,
              });
            }
          } catch (cleanupError) {
            launchError = new AggregateError(
              [error, cleanupError],
              "Windows supervised-owner launch cleanup failed",
            );
          }
          throw launchError;
        }
      })();
      void record.launch.catch((error) => {
        spawnError ??= error;
      });
    }
    const append = (channel, bytes) => {
      capturedBytes += bytes.byteLength;
      if (capturedBytes > (options.maxCaptureBytes ?? MAX_CAPTURE_BYTES)) {
        overflow = true;
        void this.#kill(record, "SIGKILL").catch((error) => {
          spawnError ??= error;
        });
        return;
      }
      const value = bytes.toString();
      if (channel === "stdout") {
        if (options.captureOutput !== false) stdout += value;
        if (options.echoOutput !== false) process.stdout.write(bytes);
      } else {
        if (options.captureOutput !== false) stderr += value;
        if (options.echoOutput !== false) process.stderr.write(bytes);
      }
      log?.write(`${channel}: ${value}`);
    };
    child.stdout.on("data", (bytes) => append("stdout", bytes));
    child.stderr.on("data", (bytes) => append("stderr", bytes));
    child.once("error", (error) => {
      spawnError = error;
    });

    return await new Promise((resolve, reject) => {
      let settled = false;
      child.once("close", async (code, signal) => {
        if (settled) return;
        settled = true;
        if (record.ownerGated) {
          await record.launch.catch((error) => {
            spawnError ??= error;
          });
          if (record.ownership) {
            try {
              const disposed = await disposeWindowsJobLease(record.ownership);
              if (disposed.activeProcesses !== 0) {
                throw new Error("Windows Job Object retained active processes");
              }
            } catch (error) {
              spawnError ??= error;
            }
          }
        } else {
          await record.identity.catch((error) => {
            spawnError ??= error;
          });
        }
        try {
          await record.termination;
        } catch (error) {
          spawnError ??= error;
        }
        this.#children.delete(child);
        const durationMs = Math.max(0, performance.now() - startedAt);
        if (log) {
          const flushed = waitForStream(log);
          log.end(`${JSON.stringify({ exitCode: code, signal, durationMs })}\n`);
          try {
            await flushed;
          } catch (error) {
            resolveDone();
            reject(error);
            return;
          }
        }
        resolveDone();
        if (overflow) reject(new Error(`${canonicalCommand(argv)} exceeded the bounded output capture`));
        else if (spawnError) reject(spawnError);
        else if (code === 0) resolve({ stdout, stderr, durationMs });
        else reject(new Error(`${canonicalCommand(argv)} failed (${signal ?? `exit ${code}`})`));
      });
    });
  }

  #kill(record, signal, timeoutMs = 5_000) {
    record.termination ??= (async () => {
      record.stopRequested = true;
      record.ownershipAbort?.abort();
      if (record.ownerGated) {
        if (!record.ownership) {
          try {
            await record.launch;
          } catch (error) {
            if (error?.code === "ABORT_ERR") {
              return { state: "terminated-before-launch" };
            }
            throw error;
          }
        }
        return await terminateProcessTree(record.child, record.ownership, {
          signal,
          timeoutMs,
        });
      }
      const identity = await record.identity;
      return await terminateProcessTree(record.child, identity, {
        signal,
        timeoutMs,
      });
    })();
    return record.termination;
  }

  async stop(signal = "SIGTERM", graceMs = 2_000) {
    const records = [...this.#children.values()];
    if (records.length === 0) return;
    const failures = [];
    if (process.platform === "win32") {
      const terminations = await Promise.allSettled(
        records.map((record) => this.#kill(record, signal, graceMs)),
      );
      for (const result of terminations) {
        if (result.status === "rejected") failures.push(result.reason);
      }
      await Promise.race([
        Promise.allSettled(records.map(({ done }) => done)),
        new Promise((resolve) => setTimeout(resolve, graceMs)),
      ]);
    } else {
      for (const record of records) {
        try {
          await this.#kill(record, signal, graceMs);
        } catch (error) {
          failures.push(error);
        }
      }
      await Promise.race([
        Promise.allSettled(records.map(({ done }) => done)),
        new Promise((resolve) => setTimeout(resolve, graceMs)),
      ]);
      const remaining = records.filter(({ child }) => this.#children.has(child));
      for (const record of remaining) {
        try {
          process.kill(-record.child.pid, "SIGKILL");
        } catch (error) {
          if (error?.code !== "ESRCH") failures.push(error);
        }
      }
      await Promise.race([
        Promise.allSettled(remaining.map(({ done }) => done)),
        new Promise((resolve) => setTimeout(resolve, graceMs)),
      ]);
    }
    const survivors = records.filter(({ child }) => this.#children.has(child));
    if (survivors.length > 0) failures.push(new Error(`${survivors.length} supervised process group(s) survived SIGKILL`));
    if (failures.length > 0) throw new AggregateError(failures, "failed to stop supervised sample processes");
  }
}

async function readInputs(_options) {
  const [catalog, kit, packageJson, contract] = await Promise.all([
    readFile(CATALOG_PATH, "utf8").then(JSON.parse),
    readFile(KIT_PATH, "utf8").then(JSON.parse),
    readFile(PACKAGE_PATH, "utf8").then(JSON.parse),
    import("./sample-contract.mjs"),
  ]);
  await contract.validateCatalog(catalog, packageJson);
  const selection = contract.generateCiSelection(catalog);
  await validateSelection(selection, {
    packageScripts: packageJson.scripts,
    projectRoot: PROJECT_ROOT,
    expectedSelection: selection,
    deferGeneratedProjectionFreshness: true,
  });
  const validatedKit = await validateKit(kit, selection, packageJson.scripts, { projectRoot: PROJECT_ROOT });
  return { selection, catalog, packageJson, kit: validatedKit };
}
async function boundedTree(root, options = {}) {
  const output = [];
  let totalBytes = 0;
  const visit = async (directory) => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      const metadata = await lstat(absolute);
      if (metadata.isSymbolicLink()) fail(`symlink is forbidden in bounded artifact tree: ${absolute}`);
      if (metadata.isDirectory()) await visit(absolute);
      else if (metadata.isFile()) {
        totalBytes += metadata.size;
        output.push({ absolute, bytes: metadata.size });
        if (output.length > (options.maxFiles ?? MAX_PACKED_FILES) || totalBytes > (options.maxBytes ?? MAX_PACKED_BYTES)) {
          fail("bounded artifact tree exceeds file or byte limits");
        }
      } else fail(`unsupported artifact type: ${absolute}`);
    }
  };
  await visit(root);
  return output;
}

async function fileSha256(file) {
  return createHash("sha256").update(await readFile(file)).digest("hex");
}

async function preparePackedSdk(supervisor, root) {
  if (!root) fail("packed SDK preparation requires an isolated tooling root");
  // Packing is a consumer of the run-scoped SDK artifact, never a build
  // owner. Standalone callers get the same actionable preparation error as
  // Vitest; composed CI prepares once before entering packed mode.
  verifyPreparedSdkArtifact({ projectRoot: PROJECT_ROOT });
  const pack = path.join(root, "pack");
  const extract = path.join(root, "extract");
  await rm(root, { recursive: true, force: true });
  await mkdir(pack, { recursive: true });
  const result = await supervisor.run(
    ["npm", "pack", "--json", "--ignore-scripts", "--pack-destination", pack, PROJECT_ROOT],
    { echoOutput: false },
  );
  const start = result.stdout.indexOf("[");
  if (start < 0) fail("npm pack did not return JSON");
  const report = JSON.parse(result.stdout.slice(start));
  const filename = report.find((item) => item.name === "@honua/sdk-js")?.filename;
  if (typeof filename !== "string" || path.basename(filename) !== filename) fail("npm pack returned an unsafe filename");
  const tarballPath = path.join(pack, filename);
  if ((await stat(tarballPath)).size > 64 * 1024 * 1024) fail("packed SDK tarball exceeds size limit");
  const memberOutput = (await supervisor.run(["tar", "-tzf", tarballPath], { echoOutput: false })).stdout;
  const verboseOutput = (
    await supervisor.run(["tar", "--numeric-owner", "-tvzf", tarballPath], { echoOutput: false })
  ).stdout;
  validatePackedTarListings(memberOutput, verboseOutput);
  await mkdir(extract, { recursive: true });
  await supervisor.run([
    "tar",
    "-xzf",
    tarballPath,
    "-C",
    extract,
    "--no-same-owner",
    "--no-same-permissions",
    "--delay-directory-restore",
  ]);
  const sdkRoot = path.join(extract, "package");
  await boundedTree(sdkRoot);
  const manifest = JSON.parse(await readFile(path.join(sdkRoot, "package.json"), "utf8"));
  if (manifest.name !== "@honua/sdk-js") fail("packed SDK manifest identity mismatch");
  return { sdkRoot, manifest, tarballPath, tarballSha256: await fileSha256(tarballPath) };
}

function sdkEnvironment(mode, packed, additions = {}) {
  return {
    HONUA_SAMPLE_SDK_MODE: mode,
    ...(mode === "packed" ? { HONUA_SAMPLE_SDK_DIR: packed?.sdkRoot } : {}),
    ...additions,
  };
}

export function allowedLiveEnvironment(catalogSample) {
  const config = catalogSample?.data?.config;
  const classifications = catalogSample?.data?.configClassifications;
  if (!Array.isArray(config) || !Array.isArray(classifications)) fail("live evidence sample lacks configuration classifications");
  const byName = new Map(classifications.map((item) => [item.name, item]));
  return config.filter((name) => {
    const classification = byName.get(name);
    if (!classification) fail(`live evidence configuration is unclassified: ${name}`);
    return !(classification.exposure === "browser-public" && classification.valueKind === "credential");
  });
}

export function forwardedLiveCredentials(catalogSample) {
  const allowed = new Set(allowedLiveEnvironment(catalogSample));
  return (catalogSample?.data?.configClassifications ?? [])
    .filter((classification) => allowed.has(classification.name) && classification.valueKind === "credential")
    .map((classification) => ({ name: classification.name, value: process.env[classification.name] }))
    .filter(({ value }) => typeof value === "string" && value.length > 0);
}

export function assertCredentialFreeContent(bytes, credentials, label) {
  for (const credential of credentials) {
    if (bytes.includes(Buffer.from(credential.value))) fail(`${label} contains forwarded credential ${credential.name}`);
  }
}

export async function resolvePackedDeclaration(sdkRoot, target) {
  if (
    typeof target !== "string" ||
    !target.startsWith("./dist/") ||
    !target.endsWith(".d.ts") ||
    `./${path.posix.normalize(target.slice(2))}` !== target
  ) {
    fail(`packed SDK contains an unsafe declaration export: ${target}`);
  }
  const canonicalRoot = await realpath(sdkRoot);
  const candidate = path.resolve(canonicalRoot, target);
  const canonical = await realpath(candidate);
  const metadata = await lstat(candidate);
  if (
    !canonical.startsWith(`${canonicalRoot}${path.sep}`) ||
    !metadata.isFile() ||
    metadata.isSymbolicLink() ||
    metadata.size > 8 * 1024 * 1024
  ) {
    fail(`packed SDK declaration export is not a bounded contained regular file: ${target}`);
  }
  return canonical;
}

export async function resolvePackedRuntimeExport(sdkRoot, target) {
  if (
    typeof target !== "string" ||
    !target.startsWith("./dist/") ||
    `./${path.posix.normalize(target.slice(2))}` !== target
  ) {
    fail(`packed SDK contains an unsafe runtime export: ${target}`);
  }
  const canonicalRoot = await realpath(sdkRoot);
  const candidate = path.resolve(canonicalRoot, target);
  const canonical = await realpath(candidate);
  const metadata = await lstat(candidate);
  if (
    !canonical.startsWith(`${canonicalRoot}${path.sep}`) ||
    !metadata.isFile() ||
    metadata.isSymbolicLink() ||
    metadata.size > 16 * 1024 * 1024
  ) {
    fail(`packed SDK runtime export is not a bounded contained regular file: ${target}`);
  }
  return canonical;
}

const PACKED_APP_PLATFORM_DECLARATIONS = [
  ["@honua/app-platform/web-components", "./dist/src/web-components/index.d.ts"],
];

async function packedTypePaths(packed) {
  const paths = {};
  for (const [key, declaration] of Object.entries(packed.manifest.exports ?? {})) {
    const target = typeof declaration === "string" ? undefined : declaration.types;
    if (typeof target !== "string") continue;
    const canonical = await resolvePackedDeclaration(packed.sdkRoot, target);
    paths[key === "." ? "@honua/sdk-js" : `@honua/sdk-js/${key.slice(2)}`] = [canonical];
  }
  if (!paths["@honua/sdk-js"]) fail("packed SDK does not expose root declarations");
  for (const [specifier, target] of PACKED_APP_PLATFORM_DECLARATIONS) {
    try {
      paths[specifier] = [await resolvePackedDeclaration(PROJECT_ROOT, target)];
    } catch {
      // Optional split-package declaration not present in minimal synthetic test fixtures.
    }
  }
  return paths;
}

async function runPackedTypecheck(sample, kitSample, packed, supervisor, toolingRoot) {
  const sampleConfig = path.join(PROJECT_ROOT, kitSample.tsconfig);
  const configRoot = path.join(toolingRoot, "packed-typecheck");
  await mkdir(configRoot, { recursive: true });
  const configPath = path.join(configRoot, `${sample.id}.json`);
  await writeFile(
    configPath,
    `${JSON.stringify(
      {
        extends: path.relative(configRoot, sampleConfig).replaceAll(path.sep, "/"),
        compilerOptions: { baseUrl: PROJECT_ROOT, paths: await packedTypePaths(packed) },
      },
      null,
      2,
    )}\n`,
  );
  const result = await supervisor.run(["npx", "--no-install", "tsc", "-p", configPath, "--noEmit", "--listFiles"], {
    echoOutput: false,
  });
  if (!result.stdout.includes(`${packed.sdkRoot}${path.sep}dist${path.sep}src${path.sep}`)) {
    fail(`${sample.id}: packed typecheck did not resolve extracted SDK declarations`);
  }
  if (result.stdout.includes(`${PROJECT_ROOT}${path.sep}src${path.sep}`)) fail(`${sample.id}: packed typecheck leaked SDK source paths`);
}

async function executeAction(sample, action, context) {
  if (action === "dev") {
    const config = context.kitSample?.viteConfig ?? `${sample.sourcePath}/vite.config.ts`;
    await context.supervisor.run(["npx", "--no-install", "vite", "--config", config], {
      env: sdkEnvironment(context.mode, context.packed),
    });
    return;
  }
  const commands = commandsForAction(sample, action, context.kitSample);
  if (commands.length === 0 && action !== "verify") fail(`${sample.id} declares no ${action} command`);
  let packedTypechecked = false;
  for (const argv of commands) {
    if (context.mode === "packed" && classifySampleCommand(argv) === "typecheck") {
      if (!packedTypechecked) {
        await runPackedTypecheck(sample, context.kitSample, context.packed, context.supervisor, context.toolingRoot);
      }
      packedTypechecked = true;
    } else {
      const playwrightOutput = isPlaywrightCommand(argv)
        ? path.join(context.toolingRoot, "playwright", sample.id)
        : undefined;
      await context.supervisor.run(argv, {
        env: sdkEnvironment(context.mode, context.packed, {
          ...(playwrightOutput ? { HONUA_SAMPLE_PLAYWRIGHT_OUTPUT_DIR: playwrightOutput } : {}),
        }),
      });
    }
  }
}

function printList(samples, json) {
  if (json) {
    process.stdout.write(`${JSON.stringify(samples.map(({ id, track, validationProfile }) => ({ id, track, validationProfile })), null, 2)}\n`);
  } else {
    for (const sample of samples) process.stdout.write(`${sample.id}\t${sample.track}\t${sample.validationProfile}\n`);
  }
}

export async function main(argv = process.argv.slice(2)) {
  const options = parseRunnerArgs(argv);
  const inputs = await readInputs(options);
  const samples = selectSamples(inputs.selection, options, new Set(inputs.kit.keys()));
  if (options.sdkMode === "packed") {
    const unsupported = samples.filter((sample) => !inputs.kit.has(sample.id)).map((sample) => sample.id);
    if (unsupported.length > 0) fail(`packed mode is not declared by the shared kit for: ${unsupported.join(", ")}`);
  }
  if (options.action === "list") {
    printList(samples, options.json);
    return;
  }
  if (options.dryRun) {
    const plan = samples.map((sample) => ({
      sampleId: sample.id,
      action: options.action,
      sdkMode: options.sdkMode,
      commands:
        options.action === "dev"
          ? [["npx", "--no-install", "vite", "--config", inputs.kit.get(sample.id)?.viteConfig ?? `${sample.sourcePath}/vite.config.ts`]]
          : commandsForAction(sample, options.action, inputs.kit.get(sample.id)),
    }));
    process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
    return;
  }

  const supervisor = new ChildSupervisor();
  const toolingRoot = path.join(PROJECT_ROOT, ".tmp/sample-runner", randomUUID());
  const stop = (signal) => void supervisor.stop(signal).catch(() => {
    process.exitCode = 1;
  });
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    const packed =
      options.sdkMode === "packed"
        ? await preparePackedSdk(supervisor, path.join(toolingRoot, "packed-sdk"))
        : undefined;
    for (const sample of samples) {
      const catalogSample = inputs.catalog.samples.find((candidate) => candidate.id === sample.id);
      const context = {
        ...inputs,
        selection: inputs.selection,
        supervisor,
        packed,
        mode: options.sdkMode,
        toolingRoot,
        kitSample: inputs.kit.get(sample.id),
        catalogSample,
      };
      process.stdout.write(`sample ${options.action}: ${sample.id} (${options.sdkMode})\n`);
      await executeAction(sample, options.action, context);
    }
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    try {
      await supervisor.stop();
    } finally {
      await rm(toolingRoot, { recursive: true, force: true });
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
    process.exitCode = 1;
  });
}
