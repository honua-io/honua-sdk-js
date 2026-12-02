import { type HonuaErrorCode, HonuaSdkError } from "../../core/error-envelope.js";
import type { OfflineEditConflictClass, OfflineEditPins } from "../replay-pins.js";

export const HONUA_OFFLINE_EDIT_QUEUE_VERSION = "1.0" as const;
export const DEFAULT_OFFLINE_EDIT_QUEUE_MAX_EDITS = 10_000;
export const DEFAULT_OFFLINE_EDIT_QUEUE_MAX_PAYLOAD_BYTES = 1024 * 1024;
export const DEFAULT_OFFLINE_EDIT_QUEUE_MAX_AUDIT_EVENTS = 128;
export const DEFAULT_OFFLINE_EDIT_QUEUE_MAX_DEPENDENCIES = 256;
export const MAX_OFFLINE_EDIT_LEASE_DURATION_MS = 24 * 60 * 60 * 1000;

export const EDIT_ID_PATTERN = /^sha256:[a-f0-9]{64}$/;
export const DATABASE_VERSION = 2;
export const EDIT_STORE = "edits";
export const METADATA_STORE = "edit-metadata";
export const TOMBSTONE_STORE = "edit-tombstones";
export const PARTITION_ORDER_INDEX = "partition-order";
export const PARTITION_STATE_ORDER_INDEX = "partition-state-order";
export const DEPENDENCY_INDEX = "dependency";
export const encoder = new TextEncoder();
export const FEATURE_EDIT_KEYS = new Set(["operation", "featureId", "attributes", "geometry"]);
export const PARTITION_KEYS = ["authorizationScopeDigest", "sourceId"] as const;
export const ENQUEUE_KEYS = new Set([...PARTITION_KEYS, "idempotencyKey", "edit", "dependencyIds", "pins"]);
export const CLAIM_KEYS = new Set([...PARTITION_KEYS, "workerId", "limit", "leaseDurationMs"]);
export const LIST_KEYS = new Set([...PARTITION_KEYS, "limit"]);
export const PRUNE_KEYS = new Set([...PARTITION_KEYS, "terminalBefore", "limit"]);
export const APPLIED_KEYS = new Set(["serverOperationId", "serverGeneration"]);
export const RETRY_KEYS = new Set(["retryAt", "reasonCode"]);
export const CONFLICT_KEYS = new Set(["conflictId", "serverGeneration", "conflictClass"]);
export const CANCEL_KEYS = new Set(["reasonCode"]);
export const RESOLVE_CONFLICT_KEYS = new Set(["conflictId", "choice", "resolvedBy", "note", "acceptedRemoteVersion"]);

export type OfflineEditJsonValue =
  | null
  | boolean
  | number
  | string
  | readonly OfflineEditJsonValue[]
  | { readonly [key: string]: OfflineEditJsonValue };

export type OfflineEditOperation = "add" | "update" | "delete";
export type OfflineQueuedEditState = "pending" | "leased" | "retryable" | "applied" | "conflicted" | "cancelled";

export const QUEUE_STATES = [
  "pending",
  "leased",
  "retryable",
  "applied",
  "conflicted",
  "cancelled",
] as const satisfies readonly OfflineQueuedEditState[];

export function emptyStateCounts(): Record<OfflineQueuedEditState, number> {
  return { pending: 0, leased: 0, retryable: 0, applied: 0, conflicted: 0, cancelled: 0 };
}

export function isTerminal(state: OfflineQueuedEditState): state is "applied" | "conflicted" | "cancelled" {
  return state === "applied" || state === "conflicted" || state === "cancelled";
}

export interface OfflineFeatureEdit {
  readonly operation: OfflineEditOperation;
  readonly featureId?: string | number;
  readonly attributes?: Readonly<Record<string, OfflineEditJsonValue>>;
  readonly geometry?: OfflineEditJsonValue;
}

export interface EnqueueOfflineEditInput {
  /** Precomputed authorization partition digest. Raw credentials are not accepted. */
  readonly authorizationScopeDigest: `sha256:${string}`;
  readonly sourceId: string;
  /** Opaque non-secret identity sent unchanged to the replay transport. */
  readonly idempotencyKey: string;
  readonly edit: OfflineFeatureEdit;
  /** Queue edit IDs returned by earlier enqueue operations. */
  readonly dependencyIds?: readonly `sha256:${string}`[];
  /** Schema, plan, and base version the edit was authored against; part of its request fingerprint. */
  readonly pins?: OfflineEditPins;
}

export interface OfflineEditLease {
  readonly token: string;
  readonly workerId: string;
  readonly expiresAt: string;
}

export interface OfflineEditRetry {
  readonly retryAt: string;
  readonly reasonCode: string;
}

export interface OfflineEditAppliedOutcome {
  readonly appliedAt: string;
  readonly serverOperationId?: string;
  readonly serverGeneration?: string;
}

export interface OfflineEditConflictOutcome {
  readonly conflictId: string;
  readonly detectedAt: string;
  readonly serverGeneration?: string;
  readonly conflictClass?: OfflineEditConflictClass;
}

export interface OfflineEditCancellationOutcome {
  readonly cancelledAt: string;
  readonly reasonCode: string;
}

/**
 * How a reviewer closed a conflict, in the queue's own spelling.
 *
 * The three members are exactly the members of the shipped
 * `ConflictResolutionChoice` the queue can act on without a server. `merge` is
 * absent on purpose: a merged value would have to replace the edit's payload,
 * and the edit's identity is a digest of that payload, so recording a merge
 * here would silently rewrite an idempotency identity the transport has
 * already used. The offline conflict-resolution surface refuses `merge` rather
 * than accepting one it cannot honour.
 */
export type OfflineEditConflictResolutionChoice = "accept-client" | "accept-server" | "discard";

/** What the resolution did to the durable edit. */
export type OfflineEditConflictResolutionDisposition =
  /** The local edit stands and returns to `pending` for another delivery attempt. */
  | "requeued"
  /** The local edit is abandoned; the record is terminal. */
  | "discarded";

/**
 * Delivery status of a locally recorded resolution.
 *
 * The single member is the honest one: a resolution recorded through this queue
 * is durable *local* state, and only a server can acknowledge it. No code path
 * in this build produces any other value, and none may until a transport exists
 * that can carry a resolution to a server and read its answer back.
 */
export type OfflineEditConflictResolutionAcknowledgement = "unacknowledged-by-server";

/**
 * The closure of one conflict, recorded against the edit that raised it.
 *
 * It carries the closed conflict's identity and timing — `conflictId`,
 * `detectedAt`, `serverGeneration` — because the `conflict` outcome itself is
 * cleared by the transition: a record must not claim to be both conflicted and
 * resolved. The audit history keeps the ordered account; this member is the
 * current outcome slot, exactly as `applied` and `cancellation` are.
 */
export interface OfflineEditConflictResolutionOutcome {
  readonly conflictId: string;
  /** Carried from the conflict this resolution closed. */
  readonly detectedAt: string;
  /** Carried from the conflict this resolution closed, when it named one. */
  readonly serverGeneration?: string;
  readonly conflictClass?: OfflineEditConflictClass;
  readonly choice: OfflineEditConflictResolutionChoice;
  readonly disposition: OfflineEditConflictResolutionDisposition;
  readonly acknowledgement: OfflineEditConflictResolutionAcknowledgement;
  readonly resolvedAt: string;
  /** Opaque non-secret reviewer identity; screened before it is persisted. */
  readonly resolvedBy?: string;
  /** Reviewer note; screened before it is persisted. */
  readonly note?: string;
  /** For `accept-client`: the remote version the reviewer saw and chose to write over. */
  readonly acceptedRemoteVersion?: string;
}

export type OfflineEditAuditEventKind =
  | "enqueued"
  | "claimed"
  | "lease-reclaimed"
  | "retry-scheduled"
  | "applied"
  | "conflicted"
  | "conflict-resolved"
  | "cancelled";

export interface OfflineEditAuditEvent {
  readonly sequence: number;
  readonly kind: OfflineEditAuditEventKind;
  readonly at: string;
  readonly attempt: number;
  readonly workerId?: string;
  readonly reasonCode?: string;
  readonly conflictId?: string;
  readonly serverOperationId?: string;
  readonly serverGeneration?: string;
  /** Present on `conflict-resolved`: how the reviewer closed the conflict. */
  readonly resolutionChoice?: OfflineEditConflictResolutionChoice;
}

export interface OfflineQueuedEdit {
  readonly version: typeof HONUA_OFFLINE_EDIT_QUEUE_VERSION;
  readonly id: `sha256:${string}`;
  readonly requestFingerprint: `sha256:${string}`;
  readonly authorizationScopeDigest: `sha256:${string}`;
  readonly sourceId: string;
  readonly idempotencyKey: string;
  readonly edit: OfflineFeatureEdit;
  readonly dependencyIds: readonly `sha256:${string}`[];
  readonly pins?: OfflineEditPins;
  readonly state: OfflineQueuedEditState;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly attemptCount: number;
  readonly lease?: OfflineEditLease;
  readonly retry?: OfflineEditRetry;
  readonly applied?: OfflineEditAppliedOutcome;
  readonly conflict?: OfflineEditConflictOutcome;
  /**
   * The closure of the record's most recent conflict. Never present together
   * with `conflict`: opening a new conflict clears it, and closing a conflict
   * clears `conflict`, so the record always says exactly one of "conflicted"
   * and "resolved". The ordered account of both lives in `audit`.
   */
  readonly conflictResolution?: OfflineEditConflictResolutionOutcome;
  readonly cancellation?: OfflineEditCancellationOutcome;
  readonly audit: readonly OfflineEditAuditEvent[];
}

export interface OfflineEditEnqueueResult {
  readonly status: "enqueued" | "duplicate";
  readonly edit: OfflineQueuedEdit;
}

export interface OfflineEditQueuePartition {
  readonly authorizationScopeDigest: `sha256:${string}`;
  readonly sourceId: string;
}

/** Complete, unbounded partition totals for every queue state. */
export type OfflineEditQueueStateCounts = Readonly<Record<OfflineQueuedEditState, number>>;

export interface ClaimOfflineEditsOptions extends OfflineEditQueuePartition {
  readonly workerId: string;
  readonly limit: number;
  readonly leaseDurationMs: number;
}

export interface ListOfflineEditsOptions extends OfflineEditQueuePartition {
  /** Defaults to 100 and cannot exceed 100. */
  readonly limit?: number;
}

export interface PruneTerminalOfflineEditsOptions extends OfflineEditQueuePartition {
  /** Remove terminal records updated at or before this normalized timestamp. */
  readonly terminalBefore: string;
  /** Defaults to 100 and cannot exceed 100. */
  readonly limit?: number;
}

export interface MarkOfflineEditAppliedInput {
  readonly serverOperationId?: string;
  readonly serverGeneration?: string;
}

export interface MarkOfflineEditRetryInput {
  readonly retryAt: string;
  readonly reasonCode: string;
}

export interface MarkOfflineEditConflictedInput {
  readonly conflictId: string;
  readonly serverGeneration?: string;
  readonly conflictClass?: OfflineEditConflictClass;
}

export interface CancelOfflineEditInput {
  readonly reasonCode: string;
}

export interface ResolveOfflineEditConflictInput {
  /**
   * The conflict being closed. It must equal the conflict the record actually
   * carries, so a stale review cannot close a conflict the queue has since
   * replaced with a newer one.
   */
  readonly conflictId: string;
  readonly choice: OfflineEditConflictResolutionChoice;
  /** Opaque non-secret reviewer identity. Screened before it is persisted. */
  readonly resolvedBy?: string;
  /** Reviewer note. Screened before it is persisted. */
  readonly note?: string;
  readonly acceptedRemoteVersion?: string;
}

export interface OfflineEditQueue {
  enqueue(input: EnqueueOfflineEditInput): Promise<OfflineEditEnqueueResult>;
  get(editId: string, partition: OfflineEditQueuePartition): Promise<OfflineQueuedEdit | undefined>;
  list(options: ListOfflineEditsOptions): Promise<readonly OfflineQueuedEdit[]>;
  /**
   * Exact partition totals for every state. `list` is bounded to 100 records
   * and has no cursor, so it cannot be counted; anything that must be truthful
   * about how much work exists has to read these totals instead.
   */
  countByState(partition: OfflineEditQueuePartition): Promise<OfflineEditQueueStateCounts>;
  claimReady(options: ClaimOfflineEditsOptions): Promise<readonly OfflineQueuedEdit[]>;
  markApplied(editId: string, leaseToken: string, outcome?: MarkOfflineEditAppliedInput): Promise<OfflineQueuedEdit>;
  markRetry(editId: string, leaseToken: string, outcome: MarkOfflineEditRetryInput): Promise<OfflineQueuedEdit>;
  markConflicted(
    editId: string,
    leaseToken: string,
    outcome: MarkOfflineEditConflictedInput,
  ): Promise<OfflineQueuedEdit>;
  /** Retire unleased work that cannot proceed, such as a dependent of a conflicted edit. */
  cancel(
    editId: string,
    partition: OfflineEditQueuePartition,
    outcome: CancelOfflineEditInput,
  ): Promise<OfflineQueuedEdit>;
  /**
   * Close a conflicted edit's conflict with a reviewed choice.
   *
   * Unleased, like `cancel`: the conflict transition already released the
   * lease, and the reviewer is not the replay worker. `accept-client` requeues
   * the edit as `pending`; `accept-server` and `discard` abandon it as
   * `cancelled`. Either way the conflict leaves the record, so no later pass
   * re-surfaces it, and the resolution is recorded as unacknowledged by any
   * server.
   */
  resolveConflict(
    editId: string,
    partition: OfflineEditQueuePartition,
    resolution: ResolveOfflineEditConflictInput,
  ): Promise<OfflineQueuedEdit>;
  pruneTerminal(options: PruneTerminalOfflineEditsOptions): Promise<readonly `sha256:${string}`[]>;
}

export type OfflineEditQueueErrorCode =
  | "invalid-edit"
  | "idempotency-conflict"
  | "edit-pruned"
  | "dependency-not-found"
  | "edit-not-found"
  | "invalid-transition"
  | "lease-mismatch"
  | "lease-expired"
  | "queue-limit-exceeded"
  /** A persisted record failed validation on read and was not trusted into a replay. */
  | "record-unreadable"
  | "store-failed";

export class HonuaOfflineEditQueueError extends HonuaSdkError {
  public readonly name = "HonuaOfflineEditQueueError";

  public constructor(
    public readonly reason: OfflineEditQueueErrorCode,
    message: string,
    options: { readonly cause?: unknown; readonly editId?: string; readonly path?: string } = {},
  ) {
    super(editQueueSdkCode(reason), message, {
      ...(options.cause === undefined ? {} : { cause: options.cause }),
      context: { reasonCode: reason },
    });
    this.editId = options.editId;
    this.path = options.path;
  }

  public readonly editId?: string;
  public readonly path?: string;
}

/** Stable discriminator and version for edit-queue recovery reports. */
export const HONUA_OFFLINE_EDIT_QUEUE_RECOVERY_KIND = "honua.offline-edit-queue-recovery" as const;
export const HONUA_OFFLINE_EDIT_QUEUE_RECOVERY_VERSION = 1 as const;

/** Ceilings on one recovery pass. Callers may tighten them, never raise them. */
export const DEFAULT_OFFLINE_EDIT_QUEUE_MAX_RECOVERY_RECORDS = 100_000;
export const DEFAULT_OFFLINE_EDIT_QUEUE_MAX_RECOVERY_BYTES = 64 * 1024 * 1024;

/**
 * Why a persisted record was refused. `foreign-version` is a record this build
 * cannot interpret; `corrupt-record` is one whose identity, state, or timing
 * fields do not hold together; `credential-screened` is one whose persisted
 * partition identity is shaped like a secret or a request reference;
 * `orphaned-metadata` is an index row whose edit no longer exists.
 */
export type OfflineEditQueueDiscardReason =
  | "foreign-version"
  | "corrupt-record"
  | "credential-screened"
  | "orphaned-metadata";

/** A record that was repaired rather than lost. */
export type OfflineEditQueueRepairReason = "restored-metadata";

/**
 * Structured, payload-free account of one recovery pass.
 *
 * Counts and reason codes only: identities are digests, and no `edit.attributes`
 * or `edit.geometry` value is read, copied, or reported. `error` carries the
 * same envelope every other queue failure uses, so a host routes a discard
 * through its existing offline error path.
 */
export interface OfflineEditQueueRecoveryV1 {
  readonly kind: typeof HONUA_OFFLINE_EDIT_QUEUE_RECOVERY_KIND;
  readonly version: typeof HONUA_OFFLINE_EDIT_QUEUE_RECOVERY_VERSION;
  /** `open` is the startup pass; `read` is a record refused between passes. */
  readonly operation: "open" | "read";
  readonly inspectedRecords: number;
  readonly discardedRecords: number;
  readonly repairedRecords: number;
  readonly discardedByReason: Readonly<Record<OfflineEditQueueDiscardReason, number>>;
  readonly repairedByReason: Readonly<Record<OfflineEditQueueRepairReason, number>>;
  readonly error: HonuaOfflineEditQueueError;
}

/** One persisted row paired with the key it is stored under. */
export interface OfflineEditQueueStoredRecord {
  readonly key: string;
  readonly value: unknown;
}

export interface OfflineEditQueueRecoveryRowsV1 {
  readonly edits: readonly OfflineEditQueueStoredRecord[];
  readonly metadata: readonly OfflineEditQueueStoredRecord[];
  readonly tombstones: readonly OfflineEditQueueStoredRecord[];
}

export interface OfflineEditQueueRecoveryLimits {
  readonly maxRecords?: number;
  readonly maxBytes?: number;
}

/** Deterministic mutation set a recovery pass applies in one transaction. */
export interface OfflineEditQueueRecoveryPlanV1 {
  readonly report: OfflineEditQueueRecoveryV1;
  readonly deleteEditKeys: readonly string[];
  readonly deleteMetadataKeys: readonly string[];
  readonly deleteTombstoneKeys: readonly string[];
  readonly putMetadata: readonly OfflineEditQueueMetadata[];
}

/** Result of validating one persisted row before it is trusted. */
export type OfflineEditQueueInspection<T> =
  | { readonly status: "valid"; readonly record: T }
  | { readonly status: "invalid"; readonly reason: OfflineEditQueueDiscardReason };

export interface OfflineEditQueueOptions {
  readonly now?: () => Date;
  readonly createLeaseToken?: () => string;
  readonly maxEdits?: number;
  readonly maxPayloadBytes?: number;
  readonly maxAuditEvents?: number;
  readonly maxDependencies?: number;
}

export interface IndexedDbOfflineEditQueueOptions extends OfflineEditQueueOptions {
  /** Defaults to `honua-offline-edit-queue`. Names are origin-scoped. */
  readonly name?: string;
  readonly indexedDB?: IDBFactory;
  /** Ceilings on the startup recovery pass. */
  readonly recovery?: OfflineEditQueueRecoveryLimits;
  /** Receives every discard and repair. Must not throw. */
  readonly onRecovery?: (report: OfflineEditQueueRecoveryV1) => void;
}

export interface PreparedEdit {
  readonly id: `sha256:${string}`;
  readonly requestFingerprint: `sha256:${string}`;
  readonly authorizationScopeDigest: `sha256:${string}`;
  readonly sourceId: string;
  readonly idempotencyKey: string;
  readonly edit: OfflineFeatureEdit;
  readonly dependencyIds: readonly `sha256:${string}`[];
  readonly pins?: OfflineEditPins;
}

/** Compact index row projected from an edit; carries no payload. */
export interface OfflineEditQueueMetadata extends OfflineEditQueuePartition {
  readonly id: `sha256:${string}`;
  readonly state: OfflineQueuedEditState;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly dependencyIds: readonly `sha256:${string}`[];
  readonly retryAt?: string;
  readonly leaseExpiresAt?: string;
}

/** Identity-only record of a pruned edit; exists so it cannot be re-enqueued. */
export interface OfflineEditQueueTombstone extends OfflineEditQueuePartition {
  readonly id: `sha256:${string}`;
  readonly requestFingerprint: `sha256:${string}`;
  readonly prunedAt: string;
  readonly terminalState: "applied" | "conflicted" | "cancelled";
}

export type OfflineEditDependencyEvidence =
  | Pick<OfflineQueuedEdit, "id" | "authorizationScopeDigest" | "sourceId" | "state">
  | OfflineEditQueueMetadata
  | OfflineEditQueueTombstone;

export interface QueueStores {
  readonly edits: IDBObjectStore;
  readonly metadata: IDBObjectStore;
  readonly tombstones: IDBObjectStore;
}

export interface NormalizedQueueOptions {
  readonly now: () => Date;
  readonly createLeaseToken: () => string;
  readonly maxEdits: number;
  readonly maxPayloadBytes: number;
  readonly maxAuditEvents: number;
  readonly maxDependencies: number;
}

export interface NormalizedClaimOptions extends OfflineEditQueuePartition {
  readonly workerId: string;
  readonly limit: number;
  readonly leaseDurationMs: number;
  readonly now: Date;
}

export interface NormalizedPruneOptions extends OfflineEditQueuePartition {
  readonly terminalBefore: string;
  readonly terminalBeforeMs: number;
  readonly limit: number;
}

export interface JsonCaptureBudget {
  nodes: number;
  bytes: number;
  readonly maxBytes: number;
}

function editQueueSdkCode(code: OfflineEditQueueErrorCode): HonuaErrorCode {
  if (code === "store-failed") return "offline.storage.failure";
  if (code === "lease-mismatch" || code === "lease-expired") return "offline.storage.concurrent";
  return "offline.replica-sync.validation";
}
