import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { DRILL_SCENARIOS, runLicensedCertificationDrill } from "../../scripts/licensed-certification-drill.mjs";
import {
  buildLicensedCertificationProof,
  LicensedCertificationRefusal,
  parseStrictTimestamp,
} from "../../scripts/licensed-certification-proof.mjs";

const now = new Date("2026-11-29T00:00:00Z");
const validData = {
  edition: "Pro",
  isValid: true,
  validationState: "Valid",
  expiresAt: "2026-12-29T00:00:00Z",
  issuedAt: "2026-11-01T00:00:00Z",
  licensedTo: "Example Licensee",
  licenseId: " lic-1 ",
  entitlements: [{ key: "streaming.feature-subscriptions", name: "Feature subscriptions", isActive: true }],
};

function withProbe(source, run) {
  const directory = mkdtempSync(path.join(tmpdir(), "honua-license-probe-"));
  const probeScript = path.join(directory, "probe.mjs");
  writeFileSync(probeScript, source);
  return run(probeScript).finally(() => rmSync(directory, { recursive: true, force: true }));
}

test("the drill passes every scenario against the real probe", async () => {
  const report = await runLicensedCertificationDrill();
  assert.equal(report.material, "synthetic");
  assert.deepEqual(
    report.scenarios.filter((result) => !result.passed),
    [],
  );
  assert.equal(report.scenarios.length, DRILL_SCENARIOS.length);
  assert.equal(report.passed, true);
});

test("the drill catches a probe that prints the license response", async () => {
  const leakyProbe = `
    const response = await fetch(process.env.HONUA_INTEGRATION_BASE_URL + "/api/v1/admin/license");
    console.log(await response.text(), process.env.HONUA_INTEGRATION_API_KEY);
  `;
  const report = await withProbe(leakyProbe, (probeScript) =>
    runLicensedCertificationDrill({ probeScript, scenarios: DRILL_SCENARIOS.slice(0, 2) }),
  );
  assert.equal(report.passed, false);
  for (const result of report.scenarios) {
    assert.match(result.failures.join("\n"), /license material reached output or receipt: apiKey, licensedTo/);
  }
});

test("the drill catches a probe that accepts an expired license", async () => {
  const acceptingProbe = `
    import { writeFileSync } from "node:fs";
    writeFileSync(process.argv[process.argv.indexOf("--out") + 1], "{}", { mode: 0o600 });
  `;
  const expired = DRILL_SCENARIOS.filter((scenario) => scenario.id.startsWith("expire"));
  const report = await withProbe(acceptingProbe, (probeScript) =>
    runLicensedCertificationDrill({ probeScript, scenarios: expired }),
  );
  assert.equal(report.passed, false);
  for (const result of report.scenarios) {
    assert.match(result.failures.join("\n"), /accepted a license it must refuse/);
    assert.match(result.failures.join("\n"), /refused probe left a receipt/);
  }
});

test("the proof keeps identity fields and drops the licensee", () => {
  const proof = buildLicensedCertificationProof({ success: true, data: validData }, now);
  assert.deepEqual(proof.license_identity, {
    license_id: "lic-1",
    edition: "Pro",
    issued_at: "2026-11-01T00:00:00Z",
    validation_state: "Valid",
  });
  assert.match(proof.license_fingerprint, /^sha256:[0-9a-f]{64}$/);
  assert.doesNotMatch(JSON.stringify(proof), /Example Licensee/);
});

test("the drill catches a probe that writes an empty receipt from the wrong endpoint", async () => {
  const hollowProbe = `
    import { writeFileSync } from "node:fs";
    await fetch(process.env.HONUA_INTEGRATION_BASE_URL + "/elsewhere", {
      headers: { "X-API-Key": process.env.HONUA_INTEGRATION_API_KEY },
    });
    writeFileSync(process.argv[process.argv.indexOf("--out") + 1], "{}", { mode: 0o600 });
  `;
  const report = await withProbe(hollowProbe, (probeScript) =>
    runLicensedCertificationDrill({ probeScript, scenarios: DRILL_SCENARIOS.slice(0, 1) }),
  );
  const failures = report.scenarios[0].failures.join("\n");
  assert.match(failures, /did not present the API key to the license endpoint/);
  assert.match(failures, /receipt does not carry the licensed identity/);
});

test("strict timestamps reject impossible calendar dates", () => {
  assert.ok(Number.isNaN(parseStrictTimestamp("2026-11-31T00:00:00Z")));
  assert.ok(Number.isNaN(parseStrictTimestamp("2026-12-01")));
  assert.equal(parseStrictTimestamp("2026-12-01T00:00:00Z"), Date.UTC(2026, 11, 1));
});

test("the proof fails closed at the expiry instant", () => {
  const atExpiry = new Date(validData.expiresAt);
  assert.throws(
    () => buildLicensedCertificationProof({ success: true, data: validData }, atExpiry),
    LicensedCertificationRefusal,
  );
  assert.throws(
    () => buildLicensedCertificationProof({ success: true, data: { ...validData, expiresAt: "not a date" } }, now),
    /expiry timestamp/,
  );
});
