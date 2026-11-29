/**
 * Fresh authorization and remote-state checks a replay pass runs before it
 * lets a queued edit reach the mutation transport.
 *
 * An edit can sit in the queue for days. In that time the user's grants can
 * narrow, the source schema can change, and another writer can edit or delete
 * the same feature. A pass therefore asks the application, per edit and just
 * before delivery, what is true *now* — the authorization scope it holds, the
 * schema and plan the source serves, and the remote feature's version — and
 * compares that against what the edit was pinned to when it was queued:
 *
 * - a different authorization scope stops the pass; nothing is written under a
 *   scope the edit was not queued under, whether it is narrower or broader;
 * - schema drift, plan drift, a deleted remote feature, or a remote version
 *   past the pinned base becomes a durable conflict for review, so an
 *   overlapping remote edit is never overwritten by default.
 *
 * @experimental
 * @module
 */

import type { OfflineEditOperation, OfflineQueuedEdit } from "./edit-queue.js";
import {
  type OfflineEditConflictClass,
  type OfflineEditPins,
  isOfflineEditDigest,
  isOfflineEditVersionToken,
} from "./replay-pins.js";

/** What the application is asked to observe for one edit. Payload-free. */
export interface OfflineEditReplayPreflightRequest {
  readonly editId: `sha256:${string}`;
  readonly sourceId: string;
  readonly operation: OfflineEditOperation;
  readonly featureId?: string | number;
  readonly pins?: OfflineEditPins;
}

/** The remote feature as observed just now. */
export type OfflineEditRemoteFeatureObservation =
  | { readonly state: "present"; readonly version: string }
  | { readonly state: "absent" };

/**
 * What is true now, as the application established it for this request.
 *
 * `authorizationScopeDigest` must be derived from the exact credentials the
 * transport will send for this edit, not copied from the queue partition, so
 * an account switch between preflight and write cannot move the write. Members the
 * edit did not pin may be omitted; a pinned member that is omitted makes the
 * observation unusable, and the edit is not delivered.
 */
export interface OfflineEditReplayPreflightObservation {
  readonly authorizationScopeDigest: `sha256:${string}`;
  readonly schemaDigest?: `sha256:${string}`;
  readonly planDigest?: `sha256:${string}`;
  /** Required for an update or delete that pinned a base version. */
  readonly remote?: OfflineEditRemoteFeatureObservation;
}

export interface OfflineEditReplayPreflightContext {
  readonly signal?: AbortSignal;
}

/**
 * Application-owned observation step. Its return value is untrusted and
 * validated; a throw stops the pass without delivering the edit.
 */
export type OfflineEditReplayPreflight = (
  request: OfflineEditReplayPreflightRequest,
  context: OfflineEditReplayPreflightContext,
) => unknown | Promise<unknown>;

export type OfflineEditReplayPreflightVerdict =
  | { readonly kind: "proceed" }
  | { readonly kind: "stop"; readonly reason: OfflineEditReplayPreflightStopReason }
  | {
      readonly kind: "conflict";
      readonly conflictClass: OfflineEditConflictClass;
      /** The remote version observed, when the conflict concerns one. */
      readonly observedVersion?: string;
    };

export type OfflineEditReplayPreflightStopReason =
  /** The scope established now differs from the scope the edit was queued under. */
  | "authorization-changed"
  /** The observation was malformed or omitted a member the edit pinned. */
  | "invalid-preflight"
  /** The preflight threw or rejected. */
  | "preflight-failed"
  /** The pass signal aborted while the preflight ran. */
  | "cancelled";

const OBSERVATION_KEYS = new Set(["authorizationScopeDigest", "schemaDigest", "planDigest", "remote"]);
const STOP_INVALID = Object.freeze({ kind: "stop", reason: "invalid-preflight" } as const);
const PROCEED = Object.freeze({ kind: "proceed" } as const);

/** Ask the application for fresh state and judge the edit against it. */
export async function runOfflineEditReplayPreflight(
  preflight: OfflineEditReplayPreflight,
  edit: OfflineQueuedEdit,
  signal?: AbortSignal,
): Promise<OfflineEditReplayPreflightVerdict> {
  let observation: unknown;
  try {
    observation = await preflight(preflightRequest(edit), Object.freeze(signal === undefined ? {} : { signal }));
  } catch {
    return Object.freeze({ kind: "stop", reason: signal?.aborted ? "cancelled" : "preflight-failed" });
  }
  if (signal?.aborted) return Object.freeze({ kind: "stop", reason: "cancelled" });
  return assessOfflineEditReplayPreflight(edit, observation);
}

/** Pure judgement of one queued edit against one untrusted observation. */
export function assessOfflineEditReplayPreflight(
  edit: OfflineQueuedEdit,
  observation: unknown,
): OfflineEditReplayPreflightVerdict {
  const observed = captureObservation(observation);
  if (!observed) return STOP_INVALID;
  if (observed.authorizationScopeDigest !== edit.authorizationScopeDigest) {
    return Object.freeze({ kind: "stop", reason: "authorization-changed" });
  }
  const pins = edit.pins;
  if (pins && observed.schemaDigest === undefined) return STOP_INVALID;
  if (pins && observed.schemaDigest !== pins.schemaDigest) return conflict("schema-drift");
  if (pins?.planDigest !== undefined) {
    if (observed.planDigest === undefined) return STOP_INVALID;
    if (observed.planDigest !== pins.planDigest) return conflict("plan-drift");
  }
  return assessRemote(edit, observed.remote);
}

function assessRemote(
  edit: OfflineQueuedEdit,
  remote: OfflineEditRemoteFeatureObservation | undefined,
): OfflineEditReplayPreflightVerdict {
  if (edit.edit.operation === "add") return PROCEED;
  const baseVersion = edit.pins?.baseVersion;
  if (remote === undefined) return baseVersion === undefined ? PROCEED : STOP_INVALID;
  if (remote.state === "absent") return conflict("remote-deleted");
  if (baseVersion === undefined || remote.version === baseVersion) return PROCEED;
  if (remote.version === acceptedRemoteVersion(edit)) return PROCEED;
  return conflict("remote-modified", remote.version);
}

/** The remote version a reviewer already chose to write over, if the last resolution kept the local edit. */
function acceptedRemoteVersion(edit: OfflineQueuedEdit): string | undefined {
  const resolution = edit.conflictResolution;
  return resolution?.choice === "accept-client" ? resolution.acceptedRemoteVersion : undefined;
}

function conflict(
  conflictClass: OfflineEditConflictClass,
  observedVersion?: string,
): OfflineEditReplayPreflightVerdict {
  return Object.freeze({
    kind: "conflict",
    conflictClass,
    ...(observedVersion === undefined ? {} : { observedVersion }),
  });
}

function preflightRequest(edit: OfflineQueuedEdit): OfflineEditReplayPreflightRequest {
  return Object.freeze({
    editId: edit.id,
    sourceId: edit.sourceId,
    operation: edit.edit.operation,
    ...(edit.edit.featureId === undefined ? {} : { featureId: edit.edit.featureId }),
    ...(edit.pins === undefined ? {} : { pins: edit.pins }),
  });
}

function captureObservation(value: unknown): OfflineEditReplayPreflightObservation | undefined {
  const record = dataRecord(value);
  if (!record || Object.keys(record).some((key) => !OBSERVATION_KEYS.has(key))) return undefined;
  const { authorizationScopeDigest, schemaDigest, planDigest } = record;
  if (!isOfflineEditDigest(authorizationScopeDigest)) return undefined;
  if (schemaDigest !== undefined && !isOfflineEditDigest(schemaDigest)) return undefined;
  if (planDigest !== undefined && !isOfflineEditDigest(planDigest)) return undefined;
  const remote = record.remote === undefined ? undefined : captureRemote(record.remote);
  if (record.remote !== undefined && !remote) return undefined;
  return {
    authorizationScopeDigest,
    ...(schemaDigest === undefined ? {} : { schemaDigest }),
    ...(planDigest === undefined ? {} : { planDigest }),
    ...(remote === undefined ? {} : { remote }),
  };
}

function captureRemote(value: unknown): OfflineEditRemoteFeatureObservation | undefined {
  const record = dataRecord(value);
  if (!record) return undefined;
  if (record.state === "absent" && Object.keys(record).length === 1) return { state: "absent" };
  const keys = Object.keys(record);
  if (record.state !== "present" || keys.length !== 2 || !isOfflineEditVersionToken(record.version)) return undefined;
  return { state: "present", version: record.version };
}

/** Own data properties only; an accessor is never invoked. */
function dataRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return undefined;
  if (Object.getOwnPropertySymbols(value).length > 0) return undefined;
  const record: Record<string, unknown> = Object.create(null);
  for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
    if (!("value" in descriptor)) return undefined;
    record[key] = descriptor.value;
  }
  return record;
}
