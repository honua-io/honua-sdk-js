/**
 * Live lane for the GeoServices replica-sync transport.
 *
 * The lane is opt-in because it needs a deployment with the server's
 * `sync.offline` experimental capability enabled — see `docs/replica-sync.md`
 * for the deployment prerequisites. It is deliberately NOT a PR gate: absence of
 * a flagged deployment is recorded as absence, never as a pass. An enabled run
 * writes its evidence to `HONUA_REPLICA_SYNC_LIVE_REPORT_PATH` (default
 * `test-results/replica-sync-live/report.json`) and fails unless every selected
 * case executed and passed.
 */

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { HonuaClient } from "../src/core/client.js";
import {
  type ReplicaSyncTransportConformanceReportV1,
  createGeoServicesReplicaSyncTransport,
  runReplicaSyncTransportConformance,
} from "../src/replica-sync/index.js";
import {
  REPLICA_SYNC_LIVE_API_KEY_ENV,
  REPLICA_SYNC_LIVE_BASE_URL_ENV,
  REPLICA_SYNC_LIVE_BEARER_ENV,
  REPLICA_SYNC_LIVE_ENABLE_ENV,
  REPLICA_SYNC_LIVE_READ_ONLY_CASES,
  REPLICA_SYNC_LIVE_REPORT_ENV,
  REPLICA_SYNC_LIVE_SERVICE_ENV,
  type ReplicaSyncLivePlan,
  isReplicaSyncLiveEnabled,
  planReplicaSyncLiveLane,
  replicaSyncLiveEvidence,
  writeReplicaSyncLiveEvidence,
} from "./helpers/replica-sync-live-lane.js";

describe("replica-sync live lane gate", () => {
  it("stays off unless explicitly enabled", () => {
    expect(planReplicaSyncLiveLane({})).toEqual({ executed: false, reason: "live-lane-disabled" });
    expect(planReplicaSyncLiveLane({ [REPLICA_SYNC_LIVE_ENABLE_ENV]: "false" })).toEqual({
      executed: false,
      reason: "live-lane-disabled",
    });
  });

  it("records a missing deployment as non-execution rather than a pass", () => {
    expect(planReplicaSyncLiveLane({ [REPLICA_SYNC_LIVE_ENABLE_ENV]: "true" })).toEqual({
      executed: false,
      reason: "missing-base-url",
    });
    expect(
      planReplicaSyncLiveLane({
        [REPLICA_SYNC_LIVE_ENABLE_ENV]: "true",
        [REPLICA_SYNC_LIVE_BASE_URL_ENV]: "https://example.invalid",
      }),
    ).toEqual({ executed: false, reason: "missing-service-id" });
  });

  it("does not read enabling the lane as consent to write", () => {
    // Observing a deployment is read-only; resolving a conflict writes to it.
    expect(
      planReplicaSyncLiveLane({
        [REPLICA_SYNC_LIVE_ENABLE_ENV]: "true",
        [REPLICA_SYNC_LIVE_BASE_URL_ENV]: "https://example.invalid",
        [REPLICA_SYNC_LIVE_SERVICE_ENV]: "parcels",
      }),
    ).toMatchObject({ executed: true, mutate: false });
  });
});

const executedPlan = {
  executed: true,
  baseUrl: "https://example.invalid/honua/",
  serviceId: "parcels",
  mutate: false,
} as const;

function conformance(statuses: readonly ("passed" | "failed" | "skipped")[]) {
  const cases = statuses.map((status, index) => ({ name: `case-${index}`, status }));
  const count = (status: string) => cases.filter((entry) => entry.status === status).length;
  return {
    kind: "honua.replica-sync-transport-conformance",
    version: "1.0",
    total: cases.length,
    passed: count("passed"),
    failed: count("failed"),
    skipped: count("skipped"),
    cases,
  } as const;
}

describe("replica-sync live evidence", () => {
  it("fails a run in which any case was skipped", () => {
    const evidence = replicaSyncLiveEvidence(executedPlan, conformance(["passed", "skipped"]));
    expect(evidence).toMatchObject({ outcome: "failed", reason: "cases-skipped" });
  });

  it("passes only when every selected case executed and passed", () => {
    expect(replicaSyncLiveEvidence(executedPlan, conformance(["passed", "passed"])).outcome).toBe("passed");
    expect(replicaSyncLiveEvidence(executedPlan, conformance([])).reason).toBe("no-cases-executed");
    expect(replicaSyncLiveEvidence(executedPlan, undefined).reason).toBe("conformance-did-not-complete");
  });

  it("names the deployment by origin and never records credentials", () => {
    const evidence = replicaSyncLiveEvidence(executedPlan, conformance(["passed"]));
    expect(evidence.deployment).toEqual({ origin: "https://example.invalid", serviceId: "parcels", mutate: false });
    expect(JSON.stringify(evidence)).not.toMatch(/apiKey|bearer|token/iu);
  });

  it("persists the evidence where the lane uploads it", () => {
    const directory = mkdtempSync(join(tmpdir(), "replica-sync-live-"));
    const target = join(directory, "nested", "report.json");
    const evidence = replicaSyncLiveEvidence({ executed: false, reason: "missing-base-url" }, undefined);
    expect(writeReplicaSyncLiveEvidence(evidence, { [REPLICA_SYNC_LIVE_REPORT_ENV]: target })).toBe(target);
    expect(JSON.parse(readFileSync(target, "utf8"))).toMatchObject({
      outcome: "not-executed",
      reason: "missing-base-url",
    });
    rmSync(directory, { recursive: true, force: true });
  });
});

const plan = planReplicaSyncLiveLane();

/**
 * Enabling the lane is a request for evidence. A misconfigured enabled lane
 * fails here instead of skipping the live suite and reporting green.
 */
describe.runIf(isReplicaSyncLiveEnabled())("replica-sync live conformance", () => {
  it("passes the shared transport conformance suite against a flagged deployment", async () => {
    let report: ReplicaSyncTransportConformanceReportV1 | undefined;
    try {
      if (plan.executed) report = await runLiveConformance(plan);
    } finally {
      writeReplicaSyncLiveEvidence(replicaSyncLiveEvidence(plan, report));
    }
    expect(plan, "the lane is enabled but cannot run").toMatchObject({ executed: true });
    for (const entry of report?.cases ?? []) {
      expect(entry, `${entry.name}: ${entry.detail ?? ""}`).toMatchObject({ status: "passed" });
    }
    expect(replicaSyncLiveEvidence(plan, report).outcome).toBe("passed");
  });
});

function runLiveConformance(executed: Extract<ReplicaSyncLivePlan, { executed: true }>) {
  const client = new HonuaClient({
    baseUrl: executed.baseUrl,
    ...(process.env[REPLICA_SYNC_LIVE_API_KEY_ENV] === undefined
      ? {}
      : { apiKey: process.env[REPLICA_SYNC_LIVE_API_KEY_ENV] }),
    ...(process.env[REPLICA_SYNC_LIVE_BEARER_ENV] === undefined
      ? {}
      : { bearerToken: process.env[REPLICA_SYNC_LIVE_BEARER_ENV] }),
  });
  return runReplicaSyncTransportConformance({
    label: "geoservices-live",
    datasetId: executed.serviceId,
    ...(executed.unsupportedServiceId === undefined ? {} : { unsupportedDatasetId: executed.unsupportedServiceId }),
    createTransport: () => createGeoServicesReplicaSyncTransport({ client, serviceId: executed.serviceId }),
    // A mutating lane is a separate, explicit opt-in.
    ...(executed.mutate ? {} : { only: REPLICA_SYNC_LIVE_READ_ONLY_CASES }),
  });
}
