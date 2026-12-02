import { type HonuaErrorCode, HonuaSdkError } from "../../core/error-envelope.js";
import type { OfflineEditPins } from "../replay-pins.js";
import type {
  OfflineEditQueuePartition,
  OfflineFeatureEdit,
  OfflineQueuedEdit,
  OfflineQueuedEditState,
} from "./types.js";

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
 * `orphaned-metadata` is an index row whose referenced edit is absent.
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
