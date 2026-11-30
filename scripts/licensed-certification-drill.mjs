#!/usr/bin/env node
// Synthetic drill for the licensed realtime release lane: serves fabricated
// license responses from a loopback server, runs the real probe CLI against
// each one and proves that it refuses expired, missing and unentitled licenses
// and never prints or persists license material.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LICENSE_PATH } from "./licensed-certification-proof.mjs";

const DEFAULT_PROBE = fileURLToPath(new URL("./licensed-certification-proof.mjs", import.meta.url));
const MINUTE_MS = 60_000;
const DAY_MS = 1_440 * MINUTE_MS;
const LICENSE_TERM_DAYS = 30;
const TOKEN_BYTES = 12;
const GROUP_AND_OTHER_PERMISSIONS = 0o077;
const DRILL_LICENSE_ID = "drill-license-id";

function syntheticMaterial() {
  const token = () => randomBytes(TOKEN_BYTES).toString("hex");
  return {
    apiKey: `drill-api-key-${token()}`,
    licensedTo: `Drill Licensee ${token()}`,
    licenseKey: `drill-license-key-${token()}`,
    signature: `drill-signature-${token()}`,
  };
}

function licenseData(material, overrides = {}) {
  return {
    mode: "enabled",
    edition: "Pro",
    isValid: true,
    validationState: "Valid",
    expiresAt: new Date(Date.now() + LICENSE_TERM_DAYS * DAY_MS).toISOString(),
    issuedAt: new Date(Date.now() - DAY_MS).toISOString(),
    licensedTo: material.licensedTo,
    licenseId: DRILL_LICENSE_ID,
    licenseKey: material.licenseKey,
    signature: material.signature,
    entitlements: [{ key: "streaming.feature-subscriptions", name: "Feature subscriptions", isActive: true }],
    ...overrides,
  };
}

const json = (body) => ({ status: 200, body: JSON.stringify(body) });
const envelope = (material, overrides) => json({ success: true, data: licenseData(material, overrides) });

export const DRILL_SCENARIOS = [
  { id: "valid-pro-license", expect: "proof", respond: (m) => envelope(m) },
  {
    id: "expired-license",
    expect: /refuses an expired license/,
    respond: (m) =>
      envelope(m, { isValid: false, validationState: "Expired", expiresAt: new Date(Date.now() - DAY_MS).toISOString() }),
  },
  {
    id: "expiry-passed-while-reported-valid",
    expect: /refuses an expired license/,
    respond: (m) => envelope(m, { expiresAt: new Date(Date.now() - MINUTE_MS).toISOString() }),
  },
  { id: "license-without-expiry", expect: /expiry timestamp/, respond: (m) => envelope(m, { expiresAt: null }) },
  {
    id: "impossible-expiry-date",
    expect: /expiry timestamp/,
    respond: (m) => envelope(m, { expiresAt: `${new Date().getUTCFullYear() + 1}-02-30T00:00:00Z` }),
  },
  {
    id: "issued-at-carries-material",
    expect: /issuedAt/,
    respond: (m) => envelope(m, { issuedAt: { licenseKey: m.licenseKey } }),
  },
  {
    id: "no-license-configured",
    expect: /configured, valid license/,
    respond: (m) =>
      envelope(m, { edition: "Community", isValid: false, validationState: "NoLicenseConfigured", licenseId: null }),
  },
  { id: "community-edition", expect: /Pro or Enterprise/, respond: (m) => envelope(m, { edition: "Community" }) },
  {
    id: "inactive-entitlement",
    expect: /active streaming\.feature-subscriptions entitlement/,
    respond: (m) =>
      envelope(m, { entitlements: [{ key: "streaming.feature-subscriptions", name: "Feature subscriptions", isActive: false }] }),
  },
  { id: "unsuccessful-envelope", expect: /successful license response/, respond: (m) => json({ success: false, data: licenseData(m) }) },
  { id: "unauthorized-response", expect: /HTTP 401/, respond: (m) => ({ status: 401, body: JSON.stringify(licenseData(m)) }) },
  { id: "malformed-response", expect: /not valid JSON/, respond: (m) => ({ status: 200, body: `{"licenseKey":"${m.licenseKey}"` }) },
  { id: "missing-api-key", expect: /requires HONUA_INTEGRATION_API_KEY/, omitApiKey: true, respond: (m) => envelope(m) },
];

async function startLicenseServer(scenario, material) {
  const requests = [];
  const server = createServer((request, response) => {
    requests.push({ path: request.url, apiKeyMatched: request.headers["x-api-key"] === material.apiKey });
    const { status, body } = scenario.respond(material);
    response.writeHead(status, { "content-type": "application/json" });
    response.end(body);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return { baseUrl: `http://127.0.0.1:${port}`, requests, close: () => new Promise((resolve) => server.close(resolve)) };
}

function runProbe(probeScript, env, outFile) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [probeScript, "--out", outFile], { env, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (exitCode) => resolve({ exitCode, output }));
  });
}

function leakedFields(material, texts) {
  return Object.entries(material)
    .filter(([, value]) => texts.some((text) => text.includes(value)))
    .map(([field]) => field);
}

function receiptFailures(outFile) {
  if (!existsSync(outFile)) return ["valid license wrote no receipt"];
  const failures = [];
  if ((statSync(outFile).mode & GROUP_AND_OTHER_PERMISSIONS) !== 0) failures.push("receipt is readable beyond its owner");
  let receipt;
  try {
    receipt = JSON.parse(readFileSync(outFile, "utf8"));
  } catch {
    return [...failures, "receipt is not JSON"];
  }
  const identityMatches =
    receipt.schema === "honua.licensed-certification-proof/v1" &&
    receipt.license_identity?.license_id === DRILL_LICENSE_ID &&
    receipt.license_identity?.edition === "Pro" &&
    receipt.entitlement?.key === "streaming.feature-subscriptions" &&
    receipt.entitlement?.active === true &&
    /^sha256:[0-9a-f]{64}$/.test(receipt.license_fingerprint ?? "");
  if (!identityMatches) failures.push("receipt does not carry the licensed identity and entitlement");
  return failures;
}

function proofFailures({ run, outFile, requests }) {
  const failures = [];
  if (run.exitCode !== 0) failures.push("valid license was refused");
  const probed = requests.some((request) => request.apiKeyMatched && request.path === LICENSE_PATH);
  if (!probed) failures.push("probe did not present the API key to the license endpoint");
  return [...failures, ...receiptFailures(outFile)];
}

function refusalFailures({ scenario, run, outFile, requests }) {
  const failures = [];
  if (run.exitCode === 0) failures.push("probe accepted a license it must refuse");
  if (!scenario.expect.test(run.output)) failures.push("probe refused for a different reason than expected");
  if (existsSync(outFile)) failures.push("refused probe left a receipt");
  if (scenario.omitApiKey && requests.length > 0) failures.push("probe contacted the target without an API key");
  return failures;
}

function judgeScenario(attempt) {
  const { scenario, run, outFile, material } = attempt;
  const receipt = existsSync(outFile) ? readFileSync(outFile, "utf8") : "";
  const leaks = leakedFields(material, [run.output, receipt]);
  const expectsProof = scenario.expect === "proof";
  const failures = [
    ...(leaks.length > 0 ? [`license material reached output or receipt: ${leaks.join(", ")}`] : []),
    ...(expectsProof ? proofFailures(attempt) : refusalFailures(attempt)),
  ];
  return {
    id: scenario.id,
    expect: expectsProof ? "proof" : "refusal",
    exitCode: run.exitCode,
    passed: failures.length === 0,
    failures,
  };
}

async function runScenario(scenario, probeScript, workDir) {
  const material = syntheticMaterial();
  const server = await startLicenseServer(scenario, material);
  const outFile = path.join(workDir, `${scenario.id}.json`);
  try {
    const env = { PATH: process.env.PATH ?? "", HONUA_INTEGRATION_BASE_URL: server.baseUrl };
    if (!scenario.omitApiKey) env.HONUA_INTEGRATION_API_KEY = material.apiKey;
    const run = await runProbe(probeScript, env, outFile);
    return judgeScenario({ scenario, run, outFile, material, requests: server.requests });
  } finally {
    await server.close();
  }
}

export async function runLicensedCertificationDrill({ probeScript = DEFAULT_PROBE, scenarios = DRILL_SCENARIOS } = {}) {
  const workDir = mkdtempSync(path.join(tmpdir(), "honua-license-drill-"));
  try {
    const results = [];
    for (const scenario of scenarios) results.push(await runScenario(scenario, probeScript, workDir));
    return {
      schema: "honua.licensed-certification-drill/v1",
      checked_at: new Date().toISOString(),
      material: "synthetic",
      passed: results.every((result) => result.passed),
      scenarios: results,
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

async function main() {
  const outIndex = process.argv.indexOf("--out");
  const outFile = outIndex === -1 ? "test-results/licensed-certification-drill.json" : process.argv[outIndex + 1];
  const report = await runLicensedCertificationDrill();
  mkdirSync(path.dirname(outFile), { recursive: true });
  writeFileSync(outFile, `${JSON.stringify(report, null, 2)}\n`);
  for (const result of report.scenarios) {
    process.stdout.write(`${result.passed ? "ok  " : "FAIL"} ${result.id}${result.failures.length ? `: ${result.failures.join("; ")}` : ""}\n`);
  }
  if (!report.passed) process.exitCode = 1;
}

if (process.argv[1]?.endsWith("licensed-certification-drill.mjs")) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
    process.exitCode = 1;
  });
}
