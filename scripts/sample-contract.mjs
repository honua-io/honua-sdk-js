#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { loadCapabilityKeyList } from "./lib/capability-key-list.mjs";

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const Ajv2020 = require("ajv/dist/2020").default;
const addFormats = require("ajv-formats").default;
const ts = require("typescript");

const JSON_SCHEMA_VALIDATORS = new Map();
const CATALOG_PATH = "samples/catalog.v2.json";
const CATALOG_SCHEMA_PATH = "samples/contract/v2/schemas/sample-catalog.schema.json";
const CAPABILITY_CROSSWALK_PATH = "config/capability-crosswalk.v1.json";
// The sample runner derives the selection from the catalog on every run; this
// copy is an inspection aid and stays out of the committed tree.
const CI_SELECTION_PATH = ".artifacts/sample-ci-selection.v2.json";
const RETIRED_COMMITTED_CI_SELECTION_PATH = "samples/dist/sample-ci-selection.v2.json";
const CI_SELECTION_SCHEMA_PATH = "samples/contract/v2/schemas/sample-ci-selection.schema.json";
const COMMITTED_SITE_PROJECTION_PATHS = [
  "samples/dist/honua-site-samples.v2.json",
  "samples/dist/honua-site-samples.v3.json",
  "samples/dist/honua-site-samples.v4.json",
];
const SITE_CONSUMER_HANDOFF_V2_PATH = "samples/dist/honua-site-consumer-handoff.v2.json";
const SITE_CONSUMER_HANDOFF_V2_SCHEMA_PATH = "samples/contract/v2/schemas/site-consumer-handoff.v2.schema.json";
const SITE_CONSUMER_FIXTURE_V4_PATH = "samples/contract/v2/consumer-fixtures/honua-site-consumer.v4.json";
const SITE_CONSUMER_FIXTURE_V4_SCHEMA_PATH = "samples/contract/v2/schemas/site-consumer-fixture.v4.schema.json";
const SITE_PROJECTION_SCHEMA_BY_FORMAT = new Map([
  [
    "honua.site.sdk-sample-projection.v2",
    { schemaVersion: 2, schemaPath: "samples/contract/v2/schemas/site-projection.schema.json" },
  ],
  [
    "honua.site.sdk-sample-projection.v3",
    { schemaVersion: 3, schemaPath: "samples/contract/v2/schemas/site-projection.v3.schema.json" },
  ],
  [
    "honua.site.sdk-sample-projection.v4",
    { schemaVersion: 4, schemaPath: "samples/contract/v2/schemas/site-projection.v4.schema.json" },
  ],
]);

const RESERVED_GOLDEN_JOURNEY_IDS = [
  "first-map",
  "service-explorer",
  "planning-permitting",
  "incident-operations",
  "imagery-terrain",
  "cloud-native-analysis",
  "arcgis-migration",
];

const CREDENTIAL_QUERY_PARAMETER_SET = new Set([
  "access_key",
  "access_token",
  "api_key",
  "apikey",
  "auth_token",
  "bearer",
  "bearer_token",
  "client_secret",
  "id_token",
  "jwt",
  "key",
  "password",
  "private_key",
  "refresh_token",
  "secret",
  "session_token",
  "token",
]);

function invariant(condition, message) {
  if (!condition) throw new Error(message);
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function stableJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function gitSha() {
  return execFileSync("git", ["rev-parse", "HEAD"], { cwd: PROJECT_ROOT, encoding: "utf8" }).trim();
}

function assertRelativePath(value, label) {
  invariant(typeof value === "string" && value.length > 0, `${label} must be a non-empty path`);
  invariant(!path.isAbsolute(value) && !value.includes(".."), `${label} must stay inside the repository`);
}

async function pathExists(relativePath) {
  try {
    await stat(path.join(PROJECT_ROOT, relativePath));
    return true;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

async function walkFiles(relativeDirectory) {
  const results = [];
  const visit = async (currentDirectory) => {
    const entries = await readdir(path.join(PROJECT_ROOT, currentDirectory), { withFileTypes: true });
    for (const entry of entries) {
      const childRelative = path.posix.join(currentDirectory, entry.name);
      if (entry.isDirectory()) {
        await visit(childRelative);
      } else if (entry.isFile()) {
        results.push(childRelative);
      }
    }
  };
  await visit(relativeDirectory);
  return results.sort();
}

function propertyName(nameNode) {
  if (ts.isStringLiteral(nameNode) || ts.isNumericLiteral(nameNode) || ts.isIdentifier(nameNode)) {
    return nameNode.text;
  }
  return undefined;
}

function checkDuplicateObjectProperties(node, sourceFile, label) {
  if (!ts.isObjectLiteralExpression(node)) return;
  const seen = new Map();
  for (const property of node.properties) {
    const key = propertyName(property.name);
    if (key === undefined) continue;
    const { line } = sourceFile.getLineAndCharacterOfPosition(property.name.getStart(sourceFile));
    const firstLine = seen.get(key);
    invariant(
      firstLine === undefined,
      `${label}:${line + 1}: duplicate JSON property "${key}" (first declared at line ${firstLine})`,
    );
    seen.set(key, line + 1);
  }
}

export function parseJsonDocument(source, label = "JSON document") {
  invariant(typeof source === "string", `${label} must be text`);
  const value = JSON.parse(source);
  const sourceFile = ts.parseJsonText(label, source);
  const visit = (node) => {
    checkDuplicateObjectProperties(node, sourceFile, label);
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return value;
}

async function readJson(relativePath) {
  return parseJsonDocument(await readFile(path.join(PROJECT_ROOT, relativePath), "utf8"), relativePath);
}

async function validateJsonSchema(value, schemaPath) {
  let validate = JSON_SCHEMA_VALIDATORS.get(schemaPath);
  if (!validate) {
    const schema = await readJson(schemaPath);
    const ajv = new Ajv2020({ allErrors: true, strict: false });
    addFormats(ajv);
    validate = ajv.compile(schema);
    JSON_SCHEMA_VALIDATORS.set(schemaPath, validate);
  }
  if (validate(value)) return;
  const details = (validate.errors ?? []).map((error) => `${error.instancePath || "/"} ${error.message}`).join("; ");
  throw new Error(`${schemaPath}: JSON Schema validation failed: ${details}`);
}

function isCredentialQueryParameter(name) {
  const normalized = name
    .normalize("NFKC")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return [...CREDENTIAL_QUERY_PARAMETER_SET].some(
    (candidate) => normalized === candidate || normalized.endsWith(`_${candidate}`),
  );
}

function validateSensitiveString(value, label) {
  for (const match of value.matchAll(/https?:\/\/[^\s"'<>]+/gu)) {
    let url;
    try {
      url = new URL(match[0]);
    } catch {
      continue;
    }
    invariant(!url.username && !url.password, `${label} URL must not contain embedded credentials`);
    for (const parameter of url.searchParams.keys()) {
      invariant(
        !isCredentialQueryParameter(parameter),
        `${label} URL contains forbidden credential query parameter ${parameter}`,
      );
    }
  }
}

function validateSensitiveMetadata(value, label) {
  const seen = new WeakSet();
  const visit = (current) => {
    if (typeof current === "string") {
      validateSensitiveString(current, label);
      return;
    }
    if (!current || typeof current !== "object" || seen.has(current)) return;
    seen.add(current);
    if (Array.isArray(current)) {
      for (const item of current) visit(item);
      return;
    }
    for (const [key, entry] of Object.entries(current)) {
      validateSensitiveString(key, label);
      visit(entry);
    }
  };
  visit(value);
}

function parseDateTime(value, label) {
  invariant(
    typeof value === "string" &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
      !Number.isNaN(Date.parse(value)),
    `${label} must be an RFC 3339 date-time`,
  );
  return Date.parse(value);
}

function deriveCapabilityKeys(capabilitySlugs, crosswalk) {
  const keys = new Set();
  for (const slug of capabilitySlugs) {
    const entry = crosswalk.crosswalk[slug];
    invariant(entry !== undefined, `capability slug "${slug}" has no config/capability-crosswalk.v1.json entry`);
    if (entry.internalOnly) continue;
    for (const key of entry.capabilityKeys) keys.add(key);
  }
  return [...keys].sort();
}

async function validateCatalogSample(sample, context) {
  assertRelativePath(sample.sourcePath, `${sample.id}.sourcePath`);
  const derivedKeys = deriveCapabilityKeys(sample.capabilities, context.crosswalk);
  for (const key of sample.capabilityKeys ?? []) {
    invariant(context.canonicalKeys.has(key), `${sample.id}: unknown capabilityKey ${key}`);
  }
  invariant(
    JSON.stringify(sample.capabilityKeys ?? []) === JSON.stringify(derivedKeys),
    `${sample.id}: capabilityKeys drifted from capability crosswalk`,
  );
  if (context.verifyCheckout) {
    invariant(await pathExists(sample.sourcePath), `${sample.id}: missing sourcePath ${sample.sourcePath}`);
    invariant(await pathExists(sample.docsPath), `${sample.id}: missing docsPath ${sample.docsPath}`);
  }
  if (!context.scripts) return;
  for (const command of sample.validation) {
    const npmMatch = /^npm run ([a-z0-9][a-z0-9:_-]*)$/.exec(command);
    if (npmMatch) {
      invariant(Boolean(context.scripts[npmMatch[1]]), `${sample.id}: unknown package script ${npmMatch[1]}`);
    }
  }
}

export async function validateCatalog(catalog, packageJson, options = {}) {
  await validateJsonSchema(catalog, CATALOG_SCHEMA_PATH);
  invariant(catalog.format === "honua.sdk.sample-catalog.v2", "catalog format must be v2");
  invariant(catalog.schemaVersion === 2, "catalog schemaVersion must be 2");
  const journeyIds = catalog.goldenJourneys.map((journey) => journey.id);
  invariant(
    JSON.stringify(journeyIds) === JSON.stringify(RESERVED_GOLDEN_JOURNEY_IDS),
    "goldenJourneys must preserve the canonical seven journey IDs in order",
  );

  const crosswalk = await readJson(CAPABILITY_CROSSWALK_PATH);
  const { keys: canonicalKeys } = await loadCapabilityKeyList();
  const context = {
    crosswalk,
    canonicalKeys,
    verifyCheckout: options.verifyCheckout !== false,
    scripts: packageJson?.scripts ?? null,
  };
  const seenIds = new Set();
  for (const sample of catalog.samples) {
    invariant(!seenIds.has(sample.id), `duplicate sample id: ${sample.id}`);
    seenIds.add(sample.id);
    await validateCatalogSample(sample, context);
  }
  return catalog;
}

export function generateCiSelection(catalog) {
  const profiles = catalog.qualityProfiles.map((profile) => ({
    id: profile.id,
    gates: structuredClone(profile.gates),
    sampleIds: catalog.samples.filter((sample) => sample.validationProfile === profile.id).map((sample) => sample.id),
  }));
  const profileById = new Map(catalog.qualityProfiles.map((profile) => [profile.id, profile]));
  return {
    format: "honua.sdk.sample-ci-selection.v2",
    schemaVersion: 2,
    catalog: { format: catalog.format, schemaVersion: catalog.schemaVersion },
    goldenJourneys: structuredClone(catalog.goldenJourneys),
    profiles,
    samples: catalog.samples.map((sample) => ({
      id: sample.id,
      sourcePath: sample.sourcePath,
      track: sample.track,
      ...(sample.journeyId ? { journeyId: sample.journeyId } : {}),
      supportTier: sample.supportTier,
      validationProfile: sample.validationProfile,
      gates: structuredClone(profileById.get(sample.validationProfile).gates),
      commandPlan: {
        validation: { execution: "automatic", commands: [...sample.validation] },
        fixtureEvidence: { execution: "orchestrated", commands: [...sample.evidence.fixture.commands] },
        liveEvidence: { execution: "scheduled-only", commands: [...sample.evidence.live.commands] },
      },
      liveEvidence: {
        mode: sample.evidence.live.mode,
        ...(sample.evidence.live.targetMode ? { targetMode: sample.evidence.live.targetMode } : {}),
        status: sample.evidence.live.status,
        ...(sample.evidence.live.evidencePath ? { evidencePath: sample.evidence.live.evidencePath } : {}),
        ...(sample.evidence.live.expiresAt ? { expiresAt: sample.evidence.live.expiresAt } : {}),
      },
    })),
  };
}

export async function validateSiteProjection(projection) {
  validateSensitiveMetadata(projection, "site projection");
  const contract = SITE_PROJECTION_SCHEMA_BY_FORMAT.get(projection?.format);
  invariant(
    contract !== undefined && projection?.schemaVersion === contract.schemaVersion,
    `unsupported site projection ${JSON.stringify(projection?.format)} schemaVersion ${JSON.stringify(projection?.schemaVersion)}`,
  );
  await validateJsonSchema(projection, contract.schemaPath);
}

export async function validateCiSelection(selection) {
  await validateJsonSchema(selection, CI_SELECTION_SCHEMA_PATH);
}

export async function buildBrowserArtifactManifest({ artifacts, gitCommit = gitSha() }) {
  const packageJson = await readJson("package.json");
  const packageLock = await readFile(path.join(PROJECT_ROOT, "package-lock.json"));
  invariant(typeof gitCommit === "string" && /^[a-f0-9]{40}$/.test(gitCommit), "gitCommit must be a 40-character SHA");
  invariant(Array.isArray(artifacts) && artifacts.length > 0, "at least one browser artifact is required");
  const files = [];
  for (const artifact of [...artifacts].sort((left, right) => left.path.localeCompare(right.path))) {
    assertRelativePath(artifact.path, "artifact.path");
    const bytes = await readFile(path.join(PROJECT_ROOT, artifact.path));
    files.push({
      path: artifact.path,
      entrypoint: artifact.entrypoint,
      mediaType: artifact.mediaType ?? "text/javascript",
      bytes: bytes.byteLength,
      integrity: `sha256-${createHash("sha256").update(bytes).digest("base64")}`,
      sha256: sha256(bytes),
    });
  }
  const inputPaths = [
    "package.json",
    "package-lock.json",
    "scripts/build-browser-bundle.mjs",
    ...(await walkFiles("src")),
  ];
  const inputs = [];
  for (const inputPath of inputPaths.sort()) {
    const bytes = await readFile(path.join(PROJECT_ROOT, inputPath));
    inputs.push({ path: inputPath, sha256: sha256(bytes) });
  }
  return {
    format: "honua.sdk.browser-artifacts.v1",
    schemaVersion: 1,
    package: { name: packageJson.name, version: packageJson.version, gitCommit },
    build: {
      command: "npm run build:browser",
      node: packageJson.engines.node,
      lockfileSha256: sha256(packageLock),
      inputs,
    },
    compatibility: {
      exports: ["./browser"],
      browsers: packageJson.browserslist,
      peers: Object.fromEntries(
        Object.entries(packageJson.peerDependencies ?? {}).sort(([left], [right]) => left.localeCompare(right)),
      ),
      optionalPeers: Object.keys(packageJson.peerDependenciesMeta ?? {})
        .filter((name) => packageJson.peerDependenciesMeta[name]?.optional)
        .sort(),
    },
    files,
  };
}

export async function verifyBrowserArtifactManifest(manifest) {
  invariant(manifest.format === "honua.sdk.browser-artifacts.v1", "artifact manifest format must be v1");
  invariant(manifest.schemaVersion === 1, "artifact manifest schemaVersion must be 1");
  invariant(/^[a-f0-9]{40}$/.test(manifest.package.gitCommit), "artifact manifest gitCommit is invalid");
  const packageJson = await readJson("package.json");
  invariant(manifest.package.name === packageJson.name, "artifact package name drift");
  invariant(manifest.package.version === packageJson.version, "artifact package version drift");
  invariant(manifest.build.command === "npm run build:browser", "artifact build command drift");
  const packageLock = await readFile(path.join(PROJECT_ROOT, "package-lock.json"));
  invariant(manifest.build.lockfileSha256 === sha256(packageLock), "artifact lockfile digest drift");
  for (const input of manifest.build.inputs) {
    const bytes = await readFile(path.join(PROJECT_ROOT, input.path));
    invariant(sha256(bytes) === input.sha256, `${input.path}: build input digest drift`);
  }
  const expectedPeers = Object.fromEntries(
    Object.entries(packageJson.peerDependencies ?? {}).sort(([left], [right]) => left.localeCompare(right)),
  );
  invariant(JSON.stringify(manifest.compatibility.peers) === JSON.stringify(expectedPeers), "artifact peer compatibility drift");
  invariant(new Set(manifest.files.map((file) => file.path)).size === manifest.files.length, "artifact paths must be unique");
  for (const file of manifest.files) {
    const bytes = await readFile(path.join(PROJECT_ROOT, file.path));
    invariant(bytes.byteLength === file.bytes, `${file.path}: byte length drift`);
    invariant(sha256(bytes) === file.sha256, `${file.path}: SHA-256 drift`);
    invariant(
      `sha256-${createHash("sha256").update(bytes).digest("base64")}` === file.integrity,
      `${file.path}: SRI drift`,
    );
  }
}

function validateEvidenceEndpoint(endpointValue) {
  if (endpointValue === null) return;
  let endpoint;
  try {
    endpoint = new URL(endpointValue);
  } catch {
    throw new Error("evidence source.endpoint must be an absolute URL");
  }
  invariant(["http:", "https:"].includes(endpoint.protocol), "evidence source.endpoint must use HTTP(S)");
  invariant(!endpoint.username && !endpoint.password, "evidence source.endpoint must not contain credentials");
  invariant(!endpoint.hash, "evidence source.endpoint must not contain a fragment");
  for (const parameter of endpoint.searchParams.keys()) {
    invariant(
      !isCredentialQueryParameter(parameter),
      `evidence source.endpoint contains forbidden credential query parameter ${parameter}`,
    );
  }
}

export function validateEvidenceEnvelope(evidence, options = {}) {
  invariant(evidence.format === "honua.sdk.sample-evidence.v1", "evidence format must be v1");
  invariant(evidence.schemaVersion === 1, "evidence schemaVersion must be 1");
  invariant(["fixture", "live"].includes(evidence.lane), "evidence lane must be fixture or live");
  invariant(
    ["executed", "failed", "skipped", "credential-unavailable"].includes(evidence.status),
    "evidence status is invalid",
  );
  invariant(typeof evidence.sampleId === "string", "evidence sampleId is required");
  const observedAt = parseDateTime(evidence.observedAt, "evidence observedAt");
  const validationTime = options.now === undefined ? Date.now() : parseDateTime(options.now, "evidence validation time");
  const maxFutureSkewSeconds = options.maxFutureSkewSeconds ?? 300;
  invariant(
    Number.isInteger(maxFutureSkewSeconds) && maxFutureSkewSeconds >= 0 && maxFutureSkewSeconds <= 300,
    "evidence maxFutureSkewSeconds must be between 0 and 300",
  );
  invariant(
    observedAt <= validationTime + maxFutureSkewSeconds * 1000,
    `evidence observedAt is more than ${maxFutureSkewSeconds} seconds in the future`,
  );
  invariant(
    ["none", "anonymous", "api-key", "bearer", "oauth", "host-mediated"].includes(evidence.authMode),
    "evidence authMode is invalid",
  );
  invariant(evidence.sdk?.package === "@honua/sdk-js", "evidence sdk.package is invalid");
  invariant(typeof evidence.sdk?.version === "string", "evidence sdk.version is required");
  invariant(
    evidence.sdk?.gitCommit === null || /^[a-f0-9]{40}$/.test(evidence.sdk?.gitCommit),
    "evidence sdk.gitCommit must be null or a full reported source revision",
  );
  invariant(typeof evidence.source?.provider === "string", "evidence source.provider is required");
  invariant(typeof evidence.source?.identity === "string", "evidence source.identity is required");
  validateEvidenceEndpoint(evidence.source?.endpoint ?? null);
  invariant(typeof evidence.semantics?.operation === "string", "evidence semantics.operation is required");
  invariant(Array.isArray(evidence.artifacts), "evidence artifacts must be an array");
  if (evidence.status === "executed") {
    invariant(typeof evidence.semantics?.outcome === "string", "executed evidence requires semantic outcome");
    invariant(typeof evidence.timing?.totalMs === "number" && evidence.timing.totalMs >= 0, "executed evidence requires timing");
  } else {
    invariant(typeof evidence.reason === "string" && evidence.reason.length > 0, "non-executed evidence requires a reason");
  }
  return evidence;
}

async function assertFileDigestBinding(reference, label) {
  assertRelativePath(reference.path, `${label}.path`);
  const bytes = await readFile(path.join(PROJECT_ROOT, reference.path));
  invariant(bytes.byteLength === reference.bytes, `${label}: byte length drift for ${reference.path}`);
  invariant(sha256(bytes) === reference.sha256, `${label}: SHA-256 drift for ${reference.path}`);
  if (reference.schemaPath) {
    assertRelativePath(reference.schemaPath, `${label}.schemaPath`);
    const schemaBytes = await readFile(path.join(PROJECT_ROOT, reference.schemaPath));
    invariant(
      schemaBytes.byteLength === reference.schemaBytes,
      `${label}: schema byte length drift for ${reference.schemaPath}`,
    );
    invariant(
      sha256(schemaBytes) === reference.schemaSha256,
      `${label}: schema SHA-256 drift for ${reference.schemaPath}`,
    );
  }
}

export async function verifyCommittedSiteProjections() {
  invariant(
    !(await pathExists(RETIRED_COMMITTED_CI_SELECTION_PATH)),
    `${RETIRED_COMMITTED_CI_SELECTION_PATH} is retired and must not be committed; scripts/sample-runner.mjs derives CI selection from ${CATALOG_PATH}`,
  );
  for (const projectionPath of COMMITTED_SITE_PROJECTION_PATHS) {
    const projection = await readJson(projectionPath);
    await validateSiteProjection(projection);
  }
  const handoffV2 = await readJson(SITE_CONSUMER_HANDOFF_V2_PATH);
  await validateJsonSchema(handoffV2, SITE_CONSUMER_HANDOFF_V2_SCHEMA_PATH);
  await assertFileDigestBinding(handoffV2.inputs.siteProjection, "honua-site-consumer-handoff.v2.inputs.siteProjection");
  const consumerFixtureV4 = await readJson(SITE_CONSUMER_FIXTURE_V4_PATH);
  await validateJsonSchema(consumerFixtureV4, SITE_CONSUMER_FIXTURE_V4_SCHEMA_PATH);
  await assertFileDigestBinding(consumerFixtureV4.input, "honua-site-consumer.v4.input");
}

async function runCheck() {
  const catalog = await readJson(CATALOG_PATH);
  const packageJson = await readJson("package.json");
  await validateCatalog(catalog, packageJson);
  await validateCiSelection(generateCiSelection(catalog));
  await verifyCommittedSiteProjections();
  process.stdout.write(
    `Verified ${catalog.samples.length} SDK and docs examples, seven reserved journey IDs, and ${catalog.siteMappings.length} honua.io routes (${catalog.format})\n`,
  );
}

async function runArtifacts(args) {
  let output = "dist/browser/honua-sdk.browser-artifacts.v1.json";
  let gitCommit = gitSha();
  const artifacts = [];
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === "--output") output = args[++index];
    else if (args[index] === "--git-sha") gitCommit = args[++index];
    else if (args[index] === "--artifact") {
      const [artifactPath, entrypoint] = (args[++index] ?? "").split("=");
      artifacts.push({ path: artifactPath, entrypoint });
    } else throw new Error(`Unknown artifacts argument: ${args[index]}`);
  }
  const defaults = [
    { path: "dist/browser/honua-sdk.esm.js", entrypoint: "./browser:import" },
    { path: "dist/browser/honua-sdk.min.js", entrypoint: "browser" },
  ];
  const manifest = await buildBrowserArtifactManifest({
    artifacts: artifacts.length > 0 ? artifacts : defaults,
    gitCommit,
  });
  await verifyBrowserArtifactManifest(manifest);
  await mkdir(path.dirname(path.join(PROJECT_ROOT, output)), { recursive: true });
  await writeFile(path.join(PROJECT_ROOT, output), stableJson(manifest), "utf8");
  process.stdout.write(`Wrote verified browser artifact manifest to ${output}\n`);
}

async function main(argv) {
  const [command = "check", ...args] = argv;
  if (command === "check") {
    invariant(args.length === 0, "check does not accept arguments");
    await runCheck();
    return;
  }
  if (command === "write-ci-selection") {
    invariant(args.length === 0, "write-ci-selection does not accept arguments");
    const catalog = await readJson(CATALOG_PATH);
    const selection = generateCiSelection(catalog);
    await validateCiSelection(selection);
    await mkdir(path.dirname(path.join(PROJECT_ROOT, CI_SELECTION_PATH)), { recursive: true });
    await writeFile(path.join(PROJECT_ROOT, CI_SELECTION_PATH), stableJson(selection), "utf8");
    process.stdout.write(`Projected ${selection.samples.length} samples to ${CI_SELECTION_PATH}\n`);
    return;
  }
  if (command === "artifacts") {
    await runArtifacts(args);
    return;
  }
  throw new Error(`Unknown command: ${command}`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write(`sample contract failed: ${error instanceof Error ? error.stack : String(error)}\n`);
    process.exitCode = 1;
  });
}
