import type { ReplicaConflictPolicy } from "../replica-sync/types.js";
import {
  type OfflineReplayConflictPolicyRuleV1,
  requireHonourableOfflineReplayConflictPolicy,
} from "./conflict-resolution.js";
import {
  HonuaOfflineEditQueueError,
  MAX_OFFLINE_EDIT_LEASE_DURATION_MS,
  type OfflineEditQueue,
  type OfflineEditQueuePartition,
  type OfflineFeatureEdit,
  type OfflineQueuedEdit,
} from "./edit-queue.js";
import {
  type OfflineReplaySyncConflictBinding,
  type OfflineReplaySyncConflictProjectionV1,
  normalizeOfflineReplaySyncConflictBinding,
  projectOfflineReplaySyncConflict,
} from "./replay-conflict.js";
import type { OfflineEditConflictClass, OfflineEditPins } from "./replay-pins.js";
import {
  type OfflineEditReplayPreflight,
  type OfflineEditReplayPreflightVerdict,
  runOfflineEditReplayPreflight,
} from "./replay-preflight.js";

export const HONUA_OFFLINE_EDIT_REPLAY_VERSION = "1.0" as const;

const DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/;
const MAX_STRING_BYTES = 1024;
const encoder = new TextEncoder();
const OPTION_KEYS = new Set([
  "authorizationScopeDigest",
  "sourceId",
  "workerId",
  "limit",
  "leaseDurationMs",
  "signal",
  "replica",
  "conflictPolicy",
  "preflight",
]);
const COMMON_ACKNOWLEDGEMENT_KEYS = ["kind", "editId", "requestFingerprint", "idempotencyKey"] as const;
const APPLIED_ACKNOWLEDGEMENT_KEYS = new Set([...COMMON_ACKNOWLEDGEMENT_KEYS, "serverOperationId", "serverGeneration"]);
const RETRYABLE_ACKNOWLEDGEMENT_KEYS = new Set([...COMMON_ACKNOWLEDGEMENT_KEYS, "retryAt", "reasonCode"]);
const CONFLICTED_ACKNOWLEDGEMENT_KEYS = new Set([...COMMON_ACKNOWLEDGEMENT_KEYS, "conflictId", "serverGeneration"]);

export interface OfflineEditReplayIdentity {
  readonly editId: `sha256:${string}`;
  readonly requestFingerprint: `sha256:${string}`;
  readonly idempotencyKey: string;
}

export interface OfflineEditReplayRequest extends OfflineEditReplayIdentity {
  readonly version: typeof HONUA_OFFLINE_EDIT_REPLAY_VERSION;
  readonly sourceId: string;
  readonly edit: OfflineFeatureEdit;
  /** The edit's pins, so a transport that can send a conditional write on `baseVersion` does. */
  readonly pins?: OfflineEditPins;
}

export interface OfflineEditAppliedAcknowledgement extends OfflineEditReplayIdentity {
  readonly kind: "applied";
  readonly serverOperationId: string;
  readonly serverGeneration?: string;
}

export interface OfflineEditRetryableAcknowledgement extends OfflineEditReplayIdentity {
  readonly kind: "retryable";
  readonly retryAt: string;
  readonly reasonCode: string;
}

export interface OfflineEditConflictedAcknowledgement extends OfflineEditReplayIdentity {
  readonly kind: "conflicted";
  readonly conflictId: string;
  readonly serverGeneration?: string;
}

export type OfflineEditReplayAcknowledgement =
  | OfflineEditAppliedAcknowledgement
  | OfflineEditRetryableAcknowledgement
  | OfflineEditConflictedAcknowledgement;

export interface OfflineEditReplayTransportContext {
  readonly signal?: AbortSignal;
}

/**
 * Application-owned binding to a server mutation transport. Returned values
 * are treated as untrusted and validated before queue state changes.
 */
export type OfflineEditReplayTransport = (
  request: OfflineEditReplayRequest,
  context: OfflineEditReplayTransportContext,
) => unknown | Promise<unknown>;

export interface ReplayOfflineEditPassOptions extends OfflineEditQueuePartition {
  readonly workerId: string;
  /** Required, between 1 and 100 inclusive. */
  readonly limit: number;
  /** Required, positive, and no more than 24 hours. */
  readonly leaseDurationMs: number;
  readonly signal?: AbortSignal;
  /**
   * Replica identity for conflict projection. Supply it to have every
   * conflicted acknowledgement projected onto the shipped sync-conflict
   * contracts as {@link OfflineEditReplayItemReceipt.syncConflict}; omit it and
   * the pass behaves exactly as before. The SDK cannot derive a replica from a
   * queue partition, so an absent binding means no projection rather than a
   * guessed one.
   */
  readonly replica?: OfflineReplaySyncConflictBinding;
  /**
   * The replica's reconciliation policy. Required: there is no default, so no
   * pass falls into a conflict behaviour nobody chose.
   *
   * `client-wins` and `last-writer-wins` need a server to decide the outcome,
   * so the pass refuses before it claims anything, naming the policy
   * (`HonuaOfflineConflictAdjudicationError`). `manual` retains conflicts for
   * review and `server-wins` closes each conflict against the local edit and
   * abandons it. See `OFFLINE_REPLAY_CONFLICT_POLICIES` and
   * `docs/offline-regions.md`.
   */
  readonly conflictPolicy: ReplicaConflictPolicy;
  /**
   * Fresh authorization and remote-state observation, run for every claimed
   * edit before the transport. Required: a pass never delivers an edit on the
   * strength of the authorization it was queued under. See
   * {@link OfflineEditReplayPreflight}.
   */
  readonly preflight: OfflineEditReplayPreflight;
}

/** What a declared policy did to one conflicted edit. */
export type OfflineEditReplayConflictPolicyOutcome =
  /** The edit is still `conflicted` and awaiting review. */
  | "retained-for-review"
  /** The conflict was closed against the local edit, which is now `cancelled`. */
  | "discarded-local-edit"
  /**
   * The conflict is durably recorded but the policy transition did not land —
   * a concurrent writer moved the record first. The conflict stays open, and
   * the pass says so instead of implying the policy was applied.
   */
  | "not-applied";

export interface OfflineEditReplayConflictPolicyReceiptV1 {
  readonly policy: ReplicaConflictPolicy;
  readonly outcome: OfflineEditReplayConflictPolicyOutcome;
}

export type OfflineEditReplayUnacknowledgedReason =
  | "authorization-changed"
  | "cancelled"
  | "identity-mismatch"
  | "invalid-acknowledgement"
  | "invalid-preflight"
  | "lease-expired"
  | "missing-lease"
  | "preflight-failed"
  | "repeated-claim"
  | "transition-rejected"
  | "transport-threw";

export interface OfflineEditReplayItemReceipt {
  readonly editId: `sha256:${string}`;
  readonly outcome: "applied" | "retryable" | "conflicted" | "unacknowledged";
  readonly reasonCode?: OfflineEditReplayUnacknowledgedReason;
  /** Present when the preflight, not the server, held the edit back as a conflict. */
  readonly conflictClass?: OfflineEditConflictClass;
  /**
   * Present only for a `conflicted` outcome when the pass was given a replica
   * binding. It carries either the projected sync conflict or a typed refusal —
   * never a partially guessed contract object. When a policy closed the
   * conflict, the projection is of the resolved record, so its `status` and
   * `localResolution` describe what the policy actually did.
   */
  readonly syncConflict?: OfflineReplaySyncConflictProjectionV1;
  /** Present for every `conflicted` outcome. A refused policy never reaches a receipt: the pass throws first. */
  readonly conflictPolicy?: OfflineEditReplayConflictPolicyReceiptV1;
}

export interface OfflineEditReplayPassReceipt {
  readonly version: typeof HONUA_OFFLINE_EDIT_REPLAY_VERSION;
  readonly claimedCount: number;
  readonly invokedCount: number;
  readonly appliedCount: number;
  readonly retryableCount: number;
  readonly conflictedCount: number;
  readonly unacknowledgedCount: number;
  readonly stoppedReason?: "cancelled";
  readonly outcomes: readonly OfflineEditReplayItemReceipt[];
}

interface NormalizedReplayOptions extends OfflineEditQueuePartition {
  readonly workerId: string;
  readonly limit: number;
  readonly leaseDurationMs: number;
  readonly signal?: AbortSignal;
  readonly replica?: OfflineReplaySyncConflictBinding;
  readonly policy: OfflineReplayConflictPolicyRuleV1;
  readonly preflight: OfflineEditReplayPreflight;
}

class AcknowledgementError extends Error {
  public constructor(public readonly code: "identity-mismatch" | "invalid-acknowledgement") {
    super(code);
    this.name = "AcknowledgementError";
  }
}

/** Claim and replay one bounded, deterministic queue pass. */
export async function replayOfflineEditPass(
  queue: OfflineEditQueue,
  transport: OfflineEditReplayTransport,
  options: ReplayOfflineEditPassOptions,
): Promise<OfflineEditReplayPassReceipt> {
  if (!queue || typeof queue.claimReady !== "function") {
    invalid("queue must implement OfflineEditQueue.", "queue");
  }
  if (typeof transport !== "function") invalid("transport must be a function.", "transport");
  const normalized = captureOptions(options);
  if (normalized.signal?.aborted) return createReceipt([], 0, "cancelled");

  const pass: ReplayPass = { queue, transport, options: normalized, touchedEditIds: new Set() };
  const outcomes: OfflineEditReplayItemReceipt[] = [];
  let invokedCount = 0;
  let stoppedReason: "cancelled" | undefined;
  while (outcomes.length < normalized.limit) {
    if (normalized.signal?.aborted) {
      stoppedReason = "cancelled";
      break;
    }
    const queued = await claimNext(pass);
    if (!queued) break;
    const step = await replayClaimed(pass, queued);
    outcomes.push(step.receipt);
    if (step.invoked) invokedCount += 1;
    if (step.stop) {
      stoppedReason = step.receipt.reasonCode === "cancelled" ? "cancelled" : undefined;
      break;
    }
  }
  return createReceipt(outcomes, invokedCount, stoppedReason);
}

interface ReplayPass {
  readonly queue: OfflineEditQueue;
  readonly transport: OfflineEditReplayTransport;
  readonly options: NormalizedReplayOptions;
  readonly touchedEditIds: Set<string>;
}

interface ReplayStep {
  readonly receipt: OfflineEditReplayItemReceipt;
  readonly stop: boolean;
  /** Whether the transport was called for this edit. */
  readonly invoked: boolean;
}

type Delivery =
  | {
      readonly kind: "unacknowledged";
      readonly reason: OfflineEditReplayUnacknowledgedReason;
      readonly invoked: boolean;
    }
  | {
      readonly kind: "acknowledged";
      readonly acknowledgement: OfflineEditReplayAcknowledgement;
      readonly conflictClass?: OfflineEditConflictClass;
      readonly invoked: boolean;
    };

async function claimNext(pass: ReplayPass): Promise<OfflineQueuedEdit | undefined> {
  const { options } = pass;
  const [queued] = (
    await pass.queue.claimReady({
      authorizationScopeDigest: options.authorizationScopeDigest,
      sourceId: options.sourceId,
      workerId: options.workerId,
      limit: 1,
      leaseDurationMs: options.leaseDurationMs,
    })
  ).slice(0, 1);
  return queued;
}

async function replayClaimed(pass: ReplayPass, queued: OfflineQueuedEdit): Promise<ReplayStep> {
  if (pass.options.signal?.aborted) return stopStep(queued.id, "cancelled");
  if (pass.touchedEditIds.has(queued.id)) return stopStep(queued.id, "repeated-claim");
  const leaseToken = queued.lease?.token;
  if (!leaseToken) return stopStep(queued.id, "missing-lease");
  pass.touchedEditIds.add(queued.id);
  const delivery = await deliver(pass, queued);
  const { invoked } = delivery;
  if (delivery.kind === "unacknowledged") return { ...stopStep(queued.id, delivery.reason), invoked };
  let conflicted: OfflineQueuedEdit | undefined;
  try {
    conflicted = await recordAcknowledgement(pass.queue, { queued, leaseToken, delivery });
  } catch {
    return { ...stopStep(queued.id, "transition-rejected"), invoked };
  }
  // Both run outside the transition guard on purpose: the durable conflict
  // write has already succeeded, so neither a policy that cannot land nor a
  // projection refusal may be reported as a rejected transition.
  const policy = conflicted === undefined ? undefined : await applyConflictPolicy(pass, conflicted);
  const resolved = policy?.record ?? conflicted;
  const replica = pass.options.replica;
  const syncConflict =
    resolved === undefined || replica === undefined
      ? undefined
      : projectOfflineReplaySyncConflict({ edit: resolved, replica });
  const receipt = deepFreeze({
    editId: queued.id,
    outcome: delivery.acknowledgement.kind,
    ...(delivery.conflictClass === undefined ? {} : { conflictClass: delivery.conflictClass }),
    ...(syncConflict === undefined ? {} : { syncConflict }),
    ...(policy === undefined ? {} : { conflictPolicy: policy.receipt }),
  });
  return { receipt, stop: false, invoked };
}

/** Fresh checks first; the transport is reached only when they all hold. */
async function deliver(pass: ReplayPass, queued: OfflineQueuedEdit): Promise<Delivery> {
  const { signal } = pass.options;
  const leaseDeadline = performance.now() + pass.options.leaseDurationMs;
  const verdict = await runOfflineEditReplayPreflight(pass.options.preflight, queued, signal);
  if (verdict.kind === "stop") return { kind: "unacknowledged", reason: verdict.reason, invoked: false };
  // A preflight that outlived the lease may race a worker that reclaimed the edit.
  if (performance.now() >= leaseDeadline) return { kind: "unacknowledged", reason: "lease-expired", invoked: false };
  if (verdict.kind === "conflict") return preflightConflict(queued, verdict);
  let rawAcknowledgement: unknown;
  try {
    rawAcknowledgement = await pass.transport(replayRequest(queued), transportContext(signal));
  } catch {
    const reason = signal?.aborted === true ? "cancelled" : "transport-threw";
    return { kind: "unacknowledged", reason, invoked: true };
  }
  try {
    const acknowledgement = captureAcknowledgement(rawAcknowledgement, queued);
    return { kind: "acknowledged", acknowledgement, invoked: true };
  } catch (error) {
    const reason = error instanceof AcknowledgementError ? error.code : "invalid-acknowledgement";
    return { kind: "unacknowledged", reason, invoked: true };
  }
}

function preflightConflict(
  queued: OfflineQueuedEdit,
  verdict: Extract<OfflineEditReplayPreflightVerdict, { kind: "conflict" }>,
): Delivery {
  const acknowledgement: OfflineEditConflictedAcknowledgement = {
    kind: "conflicted",
    editId: queued.id,
    requestFingerprint: queued.requestFingerprint,
    idempotencyKey: queued.idempotencyKey,
    conflictId: `preflight:${verdict.conflictClass}:${queued.id}:${queued.attemptCount}`,
    ...(verdict.observedVersion === undefined ? {} : { serverGeneration: verdict.observedVersion }),
  };
  return { kind: "acknowledged", acknowledgement, conflictClass: verdict.conflictClass, invoked: false };
}

async function recordAcknowledgement(
  queue: OfflineEditQueue,
  input: {
    readonly queued: OfflineQueuedEdit;
    readonly leaseToken: string;
    readonly delivery: Extract<Delivery, { kind: "acknowledged" }>;
  },
): Promise<OfflineQueuedEdit | undefined> {
  const { queued, leaseToken, delivery } = input;
  const acknowledgement = delivery.acknowledgement;
  const serverGeneration =
    acknowledgement.kind === "retryable" || acknowledgement.serverGeneration === undefined
      ? {}
      : { serverGeneration: acknowledgement.serverGeneration };
  if (acknowledgement.kind === "applied") {
    await queue.markApplied(queued.id, leaseToken, {
      serverOperationId: acknowledgement.serverOperationId,
      ...serverGeneration,
    });
    return undefined;
  }
  if (acknowledgement.kind === "retryable") {
    const { retryAt, reasonCode } = acknowledgement;
    await queue.markRetry(queued.id, leaseToken, { retryAt, reasonCode });
    return undefined;
  }
  return queue.markConflicted(queued.id, leaseToken, {
    conflictId: acknowledgement.conflictId,
    ...serverGeneration,
    ...(delivery.conflictClass === undefined ? {} : { conflictClass: delivery.conflictClass }),
  });
}

function stopStep(editId: `sha256:${string}`, reason: OfflineEditReplayUnacknowledgedReason): ReplayStep {
  return { receipt: unacknowledged(editId, reason), stop: true, invoked: false };
}

/**
 * Carry out the declared policy on one freshly conflicted edit.
 *
 * `manual` decides nothing, so there is nothing to do beyond saying so. `server-wins` closes the
 * conflict against the local edit through the queue's own reviewed-resolution
 * transition, so a policy-driven closure and a reviewer-driven one leave
 * identical durable state and identical audit history.
 */
async function applyConflictPolicy(
  pass: ReplayPass,
  conflicted: OfflineQueuedEdit,
): Promise<{ readonly receipt: OfflineEditReplayConflictPolicyReceiptV1; readonly record?: OfflineQueuedEdit }> {
  const { queue, options } = pass;
  const policy = options.policy;
  if (policy.action !== "discard-local-edit" || policy.choice === undefined || !conflicted.conflict) {
    return { receipt: Object.freeze({ policy: policy.policy, outcome: "retained-for-review" }) };
  }
  try {
    const record = await queue.resolveConflict(
      conflicted.id,
      { authorizationScopeDigest: options.authorizationScopeDigest, sourceId: options.sourceId },
      { conflictId: conflicted.conflict.conflictId, choice: policy.choice },
    );
    return { receipt: Object.freeze({ policy: policy.policy, outcome: "discarded-local-edit" }), record };
  } catch {
    // The conflict is durably recorded; the policy simply did not land, and the
    // receipt says that rather than implying the local edit was abandoned.
    return { receipt: Object.freeze({ policy: policy.policy, outcome: "not-applied" }) };
  }
}

function captureOptions(value: ReplayOfflineEditPassOptions): NormalizedReplayOptions {
  const record = optionRecord(value);
  for (const key of Object.keys(record)) {
    if (!OPTION_KEYS.has(key)) invalid(`options.${key} is not allowed.`, `options.${key}`);
  }
  const authorizationScopeDigest = optionDigest(record.authorizationScopeDigest, "options.authorizationScopeDigest");
  const sourceId = optionString(record.sourceId, "options.sourceId");
  const workerId = optionString(record.workerId, "options.workerId");
  const limit = boundedInteger(record.limit, "options.limit", 100);
  const leaseDurationMs = boundedInteger(
    record.leaseDurationMs,
    "options.leaseDurationMs",
    MAX_OFFLINE_EDIT_LEASE_DURATION_MS,
  );
  const signal = record.signal;
  if (signal !== undefined && !isAbortSignal(signal)) {
    invalid("options.signal must be an AbortSignal.", "options.signal");
  }
  const replica =
    record.replica === undefined
      ? undefined
      : normalizeOfflineReplaySyncConflictBinding(record.replica, "options.replica");
  // Refused before the first claim: a pass either honours the policy it was
  // given for every conflict it meets, or it does nothing at all.
  const policy = requireHonourableOfflineReplayConflictPolicy(record.conflictPolicy, "options.conflictPolicy");
  const preflight = record.preflight;
  if (typeof preflight !== "function") invalid("options.preflight must be a function.", "options.preflight");
  return {
    authorizationScopeDigest,
    sourceId,
    workerId,
    limit,
    leaseDurationMs,
    ...(signal === undefined ? {} : { signal }),
    ...(replica === undefined ? {} : { replica }),
    policy,
    preflight: preflight as OfflineEditReplayPreflight,
  };
}

function replayRequest(queued: OfflineQueuedEdit): OfflineEditReplayRequest {
  return deepFreeze({
    version: HONUA_OFFLINE_EDIT_REPLAY_VERSION,
    editId: queued.id,
    requestFingerprint: queued.requestFingerprint,
    idempotencyKey: queued.idempotencyKey,
    sourceId: queued.sourceId,
    edit: queued.edit,
    ...(queued.pins === undefined ? {} : { pins: effectivePins(queued.pins, queued) }),
  });
}

/** After a keep-local decision the write is conditional on the remote version the reviewer accepted. */
function effectivePins(pins: OfflineEditPins, queued: OfflineQueuedEdit): OfflineEditPins {
  const resolution = queued.conflictResolution;
  const accepted = resolution?.choice === "accept-client" ? resolution.acceptedRemoteVersion : undefined;
  return accepted === undefined ? pins : { ...pins, baseVersion: accepted };
}

function transportContext(signal: AbortSignal | undefined): OfflineEditReplayTransportContext {
  return Object.freeze(signal === undefined ? {} : { signal });
}

function captureAcknowledgement(value: unknown, queued: OfflineQueuedEdit): OfflineEditReplayAcknowledgement {
  const record = dataRecord(value, "acknowledgement");
  const kind = record.kind;
  if (kind === "applied") {
    allowedKeys(record, APPLIED_ACKNOWLEDGEMENT_KEYS, "acknowledgement");
    const identity = acknowledgementIdentity(record, queued);
    return deepFreeze({
      kind,
      ...identity,
      serverOperationId: normalizedString(record.serverOperationId, "acknowledgement.serverOperationId"),
      ...(record.serverGeneration === undefined
        ? {}
        : { serverGeneration: normalizedString(record.serverGeneration, "acknowledgement.serverGeneration") }),
    });
  }
  if (kind === "retryable") {
    allowedKeys(record, RETRYABLE_ACKNOWLEDGEMENT_KEYS, "acknowledgement");
    const identity = acknowledgementIdentity(record, queued);
    return deepFreeze({
      kind,
      ...identity,
      retryAt: normalizedTimestamp(record.retryAt, "acknowledgement.retryAt"),
      reasonCode: normalizedString(record.reasonCode, "acknowledgement.reasonCode"),
    });
  }
  if (kind === "conflicted") {
    allowedKeys(record, CONFLICTED_ACKNOWLEDGEMENT_KEYS, "acknowledgement");
    const identity = acknowledgementIdentity(record, queued);
    return deepFreeze({
      kind,
      ...identity,
      conflictId: normalizedString(record.conflictId, "acknowledgement.conflictId"),
      ...(record.serverGeneration === undefined
        ? {}
        : { serverGeneration: normalizedString(record.serverGeneration, "acknowledgement.serverGeneration") }),
    });
  }
  throw new AcknowledgementError("invalid-acknowledgement");
}

function acknowledgementIdentity(
  record: Record<string, unknown>,
  queued: OfflineQueuedEdit,
): OfflineEditReplayIdentity {
  const identity = {
    editId: digest(record.editId, "acknowledgement.editId"),
    requestFingerprint: digest(record.requestFingerprint, "acknowledgement.requestFingerprint"),
    idempotencyKey: normalizedString(record.idempotencyKey, "acknowledgement.idempotencyKey"),
  };
  if (
    identity.editId !== queued.id ||
    identity.requestFingerprint !== queued.requestFingerprint ||
    identity.idempotencyKey !== queued.idempotencyKey
  ) {
    throw new AcknowledgementError("identity-mismatch");
  }
  return identity;
}

function createReceipt(
  outcomes: readonly OfflineEditReplayItemReceipt[],
  invokedCount: number,
  stoppedReason?: "cancelled",
): OfflineEditReplayPassReceipt {
  return deepFreeze({
    version: HONUA_OFFLINE_EDIT_REPLAY_VERSION,
    claimedCount: outcomes.length,
    invokedCount,
    appliedCount: outcomes.filter((outcome) => outcome.outcome === "applied").length,
    retryableCount: outcomes.filter((outcome) => outcome.outcome === "retryable").length,
    conflictedCount: outcomes.filter((outcome) => outcome.outcome === "conflicted").length,
    unacknowledgedCount: outcomes.filter((outcome) => outcome.outcome === "unacknowledged").length,
    ...(stoppedReason === undefined ? {} : { stoppedReason }),
    outcomes: [...outcomes],
  });
}

function unacknowledged(
  editId: `sha256:${string}`,
  reasonCode: OfflineEditReplayUnacknowledgedReason,
): OfflineEditReplayItemReceipt {
  return deepFreeze({ editId, outcome: "unacknowledged", reasonCode });
}

function dataRecord(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    acknowledgementInvalid(`${path} must be a plain data object.`);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    acknowledgementInvalid(`${path} must use a safe prototype.`);
  }
  if (Object.getOwnPropertySymbols(value).length > 0) {
    acknowledgementInvalid(`${path} cannot contain symbol keys.`);
  }
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const record: Record<string, unknown> = Object.create(null);
  for (const [key, descriptor] of Object.entries(descriptors)) {
    if (!("value" in descriptor)) acknowledgementInvalid(`${path}.${key} must be a data property.`);
    record[key] = descriptor.value;
  }
  return record;
}

function optionRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    invalid("options must be a plain data object.", "options");
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    invalid("options must use a safe prototype.", "options");
  }
  if (Object.getOwnPropertySymbols(value).length > 0) {
    invalid("options cannot contain symbol keys.", "options");
  }
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const record: Record<string, unknown> = Object.create(null);
  for (const [key, descriptor] of Object.entries(descriptors)) {
    if (!("value" in descriptor)) invalid(`options.${key} must be a data property.`, `options.${key}`);
    record[key] = descriptor.value;
  }
  return record;
}

function allowedKeys(record: Record<string, unknown>, allowed: ReadonlySet<string>, path: string): void {
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) acknowledgementInvalid(`${path}.${key} is not allowed.`);
  }
}

function normalizedString(value: unknown, path: string): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > MAX_STRING_BYTES ||
    value.trim() !== value ||
    encoder.encode(value).byteLength > MAX_STRING_BYTES
  ) {
    acknowledgementInvalid(`${path} must be a normalized non-empty string of at most 1024 UTF-8 bytes.`);
  }
  return value;
}

function optionString(value: unknown, path: string): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > MAX_STRING_BYTES ||
    value.trim() !== value ||
    encoder.encode(value).byteLength > MAX_STRING_BYTES
  ) {
    invalid(`${path} must be a normalized non-empty string of at most 1024 UTF-8 bytes.`, path);
  }
  return value;
}

function optionDigest(value: unknown, path: string): `sha256:${string}` {
  const result = optionString(value, path);
  if (!DIGEST_PATTERN.test(result)) invalid(`${path} must be a lowercase SHA-256 digest.`, path);
  return result as `sha256:${string}`;
}

function digest(value: unknown, path: string): `sha256:${string}` {
  const result = normalizedString(value, path);
  if (!DIGEST_PATTERN.test(result)) acknowledgementInvalid(`${path} must be a lowercase SHA-256 digest.`);
  return result as `sha256:${string}`;
}

function normalizedTimestamp(value: unknown, path: string): string {
  const result = normalizedString(value, path);
  const time = Date.parse(result);
  if (!Number.isFinite(time) || new Date(time).toISOString() !== result) {
    acknowledgementInvalid(`${path} must be a normalized ISO timestamp.`);
  }
  return result;
}

function boundedInteger(value: unknown, path: string, maximum: number): number {
  if (!Number.isSafeInteger(value) || (value as number) <= 0 || (value as number) > maximum) {
    invalid(`${path} must be a positive safe integer no greater than ${maximum}.`, path);
  }
  return value as number;
}

function isAbortSignal(value: unknown): value is AbortSignal {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as AbortSignal).aborted === "boolean" &&
    typeof (value as AbortSignal).addEventListener === "function"
  );
}

function acknowledgementInvalid(message: string): never {
  void message;
  throw new AcknowledgementError("invalid-acknowledgement");
}

function invalid(message: string, path: string): never {
  throw new HonuaOfflineEditQueueError("invalid-edit", message, { path });
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const child of Object.values(value)) deepFreeze(child);
  return value;
}
