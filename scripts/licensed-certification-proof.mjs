#!/usr/bin/env node
// Probes the licensed-release target's license endpoint and writes the
// honua.licensed-certification-proof/v1 receipt. Every refusal message is a
// fixed sentence: no response body, license field, header or key reaches
// stdout, stderr or the receipt beyond the identity fields the receipt names.
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

export const LICENSE_PATH = "/api/v1/admin/license";
const REQUIRED_ENTITLEMENT = "streaming.feature-subscriptions";
const LICENSED_EDITIONS = ["Pro", "Enterprise"];
const PROBE_TIMEOUT_MS = 30_000;

export class LicensedCertificationRefusal extends Error {
  constructor(message) {
    super(message);
    this.name = "LicensedCertificationRefusal";
  }
}

function refuse(message) {
  throw new LicensedCertificationRefusal(message);
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

const UTC_TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,7})?(?:Z|[+-]\d{2}:\d{2})$/;

export function parseStrictTimestamp(value) {
  const match = typeof value === "string" ? UTC_TIMESTAMP.exec(value) : null;
  if (!match) return Number.NaN;
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
  const calendar = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  const isRealDate =
    calendar.getUTCFullYear() === year &&
    calendar.getUTCMonth() === month - 1 &&
    calendar.getUTCDate() === day &&
    calendar.getUTCHours() === hour &&
    calendar.getUTCMinutes() === minute &&
    calendar.getUTCSeconds() === second;
  return isRealDate ? Date.parse(value) : Number.NaN;
}

function requireUnexpiredLicense(data, now) {
  if (data.validationState === "Expired") refuse("Licensed certification refuses an expired license.");
  if (data.validationState !== "Valid" || data.isValid !== true) {
    refuse("Licensed certification requires a configured, valid license.");
  }
  const expiresAt = parseStrictTimestamp(data.expiresAt);
  if (Number.isNaN(expiresAt)) refuse("Licensed certification requires a license with an expiry timestamp.");
  if (expiresAt <= now.getTime()) refuse("Licensed certification refuses an expired license.");
}

function requireLicensedEntitlement(data) {
  if (!LICENSED_EDITIONS.includes(data.edition)) {
    refuse("Licensed certification requires Pro or Enterprise edition.");
  }
  if (typeof data.licenseId !== "string" || !data.licenseId.trim()) {
    refuse("Licensed certification requires a nonempty server licenseId.");
  }
  if (data.issuedAt != null && Number.isNaN(parseStrictTimestamp(data.issuedAt))) {
    refuse("Licensed certification requires issuedAt to be absent or a valid timestamp.");
  }
  const entitlement = Array.isArray(data.entitlements)
    ? data.entitlements.find((candidate) => candidate?.key === REQUIRED_ENTITLEMENT)
    : undefined;
  if (entitlement?.isActive !== true) {
    refuse(`Licensed certification requires active ${REQUIRED_ENTITLEMENT} entitlement.`);
  }
}

export function buildLicensedCertificationProof(envelope, now = new Date()) {
  const data = envelope?.data;
  if (envelope?.success !== true || !data || typeof data !== "object") {
    refuse("Licensed certification requires a successful license response.");
  }
  requireUnexpiredLicense(data, now);
  requireLicensedEntitlement(data);
  const licenseIdentity = {
    license_id: data.licenseId.trim(),
    edition: data.edition,
    issued_at: data.issuedAt ?? null,
    validation_state: data.validationState,
  };
  const entitlement = { key: REQUIRED_ENTITLEMENT, active: true };
  const fingerprint = createHash("sha256")
    .update(canonicalJson({ license_identity: licenseIdentity, entitlement }))
    .digest("hex");
  return {
    schema: "honua.licensed-certification-proof/v1",
    verification: "live-server-capability-probe-v1",
    policy_revision: "honua-pro-feature-subscriptions-v1",
    deployment_target: "licensed-release",
    checked_at: now.toISOString(),
    license_identity: licenseIdentity,
    entitlement,
    license_fingerprint: `sha256:${fingerprint}`,
  };
}

async function fetchLicenseEnvelope(baseUrl, apiKey) {
  let response;
  try {
    response = await fetch(`${baseUrl.replace(/\/+$/, "")}${LICENSE_PATH}`, {
      headers: { "X-API-Key": apiKey, Accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
  } catch {
    refuse("Licensed certification could not reach the license endpoint.");
  }
  if (!response.ok) refuse(`Licensed certification license endpoint returned HTTP ${response.status}.`);
  try {
    return await response.json();
  } catch {
    refuse("Licensed certification license response is not valid JSON.");
  }
}

export async function writeLicensedCertificationProof({ baseUrl, apiKey, outFile, now = () => new Date() }) {
  if (!baseUrl) refuse("Licensed certification requires HONUA_INTEGRATION_BASE_URL.");
  if (!apiKey) refuse("Licensed certification requires HONUA_INTEGRATION_API_KEY.");
  const proof = buildLicensedCertificationProof(await fetchLicenseEnvelope(baseUrl, apiKey), now());
  mkdirSync(path.dirname(outFile), { recursive: true });
  writeFileSync(outFile, `${JSON.stringify(proof, null, 2)}\n`, { mode: 0o600 });
  return proof;
}

function parseOutFile(argv) {
  const index = argv.indexOf("--out");
  if (index === -1 || !argv[index + 1]) refuse("Usage: licensed-certification-proof.mjs --out <receipt path>");
  return argv[index + 1];
}

async function main() {
  const outFile = parseOutFile(process.argv.slice(2));
  const proof = await writeLicensedCertificationProof({
    baseUrl: process.env.HONUA_INTEGRATION_BASE_URL,
    apiKey: process.env.HONUA_INTEGRATION_API_KEY,
    outFile,
  });
  process.stdout.write(`Licensed certification proof written to ${outFile} (${proof.license_fingerprint}).\n`);
}

if (process.argv[1]?.endsWith("licensed-certification-proof.mjs")) {
  main().catch((error) => {
    const message =
      error instanceof LicensedCertificationRefusal ? error.message : "Licensed certification probe failed unexpectedly.";
    process.stderr.write(`::error::${message}\n`);
    process.exitCode = 1;
  });
}
