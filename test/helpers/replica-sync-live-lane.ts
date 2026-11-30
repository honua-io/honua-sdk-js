/**
 * Opt-in gate for the GeoServices replica-sync live lane.
 *
 * The lane needs a deployment with the server's `sync.offline` experimental
 * capability enabled — see `docs/replica-sync.md` for the prerequisites. It is
 * deliberately not a PR gate, and absence of a flagged deployment is recorded as
 * a named non-execution, never as an implicit pass.
 *
 * Observing a deployment is read-only; resolving a conflict writes to it.
 * Enabling the lane must never imply consent to write, so the mutation switch is
 * independent of the enable switch.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import type { ReplicaSyncTransportConformanceReportV1 } from "../../src/replica-sync/index.js";

export const REPLICA_SYNC_LIVE_ENABLE_ENV = "HONUA_REPLICA_SYNC_LIVE_ENABLED";
export const REPLICA_SYNC_LIVE_BASE_URL_ENV = "HONUA_REPLICA_SYNC_LIVE_BASE_URL";
export const REPLICA_SYNC_LIVE_SERVICE_ENV = "HONUA_REPLICA_SYNC_LIVE_SERVICE_ID";
export const REPLICA_SYNC_LIVE_UNSUPPORTED_SERVICE_ENV = "HONUA_REPLICA_SYNC_LIVE_UNSUPPORTED_SERVICE_ID";
export const REPLICA_SYNC_LIVE_MUTATE_ENV = "HONUA_REPLICA_SYNC_LIVE_MUTATE";
export const REPLICA_SYNC_LIVE_API_KEY_ENV = "HONUA_REPLICA_SYNC_LIVE_API_KEY";
export const REPLICA_SYNC_LIVE_BEARER_ENV = "HONUA_REPLICA_SYNC_LIVE_BEARER_TOKEN";
export const REPLICA_SYNC_LIVE_REPORT_ENV = "HONUA_REPLICA_SYNC_LIVE_REPORT_PATH";
export const REPLICA_SYNC_LIVE_DEFAULT_REPORT_PATH = "test-results/replica-sync-live/report.json";
export const REPLICA_SYNC_LIVE_EVIDENCE_KIND = "honua.replica-sync-live-evidence";

export type ReplicaSyncLiveEnv = Record<string, string | undefined>;

export type ReplicaSyncLivePlan =
  | {
      readonly executed: false;
      readonly reason: "live-lane-disabled" | "missing-base-url" | "missing-service-id";
    }
  | {
      readonly executed: true;
      readonly baseUrl: string;
      readonly serviceId: string;
      readonly unsupportedServiceId?: string;
      readonly mutate: boolean;
    };

function isTrue(value: string | undefined): boolean {
  return /^(?:1|true)$/iu.test(value ?? "");
}

export function isReplicaSyncLiveEnabled(env: ReplicaSyncLiveEnv = process.env): boolean {
  return isTrue(env[REPLICA_SYNC_LIVE_ENABLE_ENV]);
}

/** Resolve the lane's configuration, or say precisely why it cannot run. */
export function planReplicaSyncLiveLane(env: ReplicaSyncLiveEnv = process.env): ReplicaSyncLivePlan {
  if (!isReplicaSyncLiveEnabled(env)) return { executed: false, reason: "live-lane-disabled" };
  const baseUrl = env[REPLICA_SYNC_LIVE_BASE_URL_ENV];
  if (baseUrl === undefined || baseUrl.length === 0) return { executed: false, reason: "missing-base-url" };
  const serviceId = env[REPLICA_SYNC_LIVE_SERVICE_ENV];
  if (serviceId === undefined || serviceId.length === 0) return { executed: false, reason: "missing-service-id" };
  const unsupportedServiceId = env[REPLICA_SYNC_LIVE_UNSUPPORTED_SERVICE_ENV];
  return {
    executed: true,
    baseUrl,
    serviceId,
    ...(unsupportedServiceId === undefined || unsupportedServiceId.length === 0 ? {} : { unsupportedServiceId }),
    mutate: isTrue(env[REPLICA_SYNC_LIVE_MUTATE_ENV]),
  };
}

/**
 * The retained account of one enabled live run. A skipped case fails the run:
 * a case that could not reach a verdict on the deployment is missing
 * evidence, and green must mean every selected case executed and passed.
 * Credentials are never written; the deployment is named by origin and
 * service ids only.
 */
export interface ReplicaSyncLiveEvidence {
  readonly kind: typeof REPLICA_SYNC_LIVE_EVIDENCE_KIND;
  readonly recordedAt: string;
  readonly outcome: "passed" | "failed" | "not-executed";
  readonly reason?: string;
  readonly deployment?: {
    readonly origin: string;
    readonly serviceId: string;
    readonly unsupportedServiceId?: string;
    readonly mutate: boolean;
  };
  readonly conformance?: ReplicaSyncTransportConformanceReportV1;
}

export function replicaSyncLiveEvidence(
  plan: ReplicaSyncLivePlan,
  conformance: ReplicaSyncTransportConformanceReportV1 | undefined,
  recordedAt: Date = new Date(),
): ReplicaSyncLiveEvidence {
  const at = recordedAt.toISOString();
  if (!plan.executed) {
    return { kind: REPLICA_SYNC_LIVE_EVIDENCE_KIND, recordedAt: at, outcome: "not-executed", reason: plan.reason };
  }
  const deployment = {
    origin: new URL(plan.baseUrl).origin,
    serviceId: plan.serviceId,
    ...(plan.unsupportedServiceId === undefined ? {} : { unsupportedServiceId: plan.unsupportedServiceId }),
    mutate: plan.mutate,
  };
  const failure = liveFailure(conformance);
  return {
    kind: REPLICA_SYNC_LIVE_EVIDENCE_KIND,
    recordedAt: at,
    outcome: failure === undefined ? "passed" : "failed",
    ...(failure === undefined ? {} : { reason: failure }),
    deployment,
    ...(conformance === undefined ? {} : { conformance }),
  };
}

function liveFailure(conformance: ReplicaSyncTransportConformanceReportV1 | undefined): string | undefined {
  if (conformance === undefined) return "conformance-did-not-complete";
  if (conformance.total === 0) return "no-cases-executed";
  if (conformance.failed > 0) return "cases-failed";
  if (conformance.skipped > 0) return "cases-skipped";
  return undefined;
}

/** Write the evidence where the lane's artifact upload picks it up. */
export function writeReplicaSyncLiveEvidence(
  evidence: ReplicaSyncLiveEvidence,
  env: ReplicaSyncLiveEnv = process.env,
): string {
  const target = resolve(env[REPLICA_SYNC_LIVE_REPORT_ENV] || REPLICA_SYNC_LIVE_DEFAULT_REPORT_PATH);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, `${JSON.stringify(evidence, null, 2)}\n`);
  return target;
}

/** Every conformance case that reaches a verdict without writing to the deployment. */
export const REPLICA_SYNC_LIVE_READ_ONLY_CASES: readonly string[] = [
  "capabilities-are-explicit",
  "unsupported-sync-is-a-typed-refusal",
  "replica-listing-is-well-formed",
  "replica-listing-paginates-with-a-cursor",
  "unknown-replica-is-replica-not-found",
  "conflict-listing-is-well-formed",
  "conflict-detail-carries-three-way-state",
  "unknown-conflict-is-conflict-not-found",
  "conflict-detail-round-trips-its-summary",
  "resolution-options-are-declared",
];
