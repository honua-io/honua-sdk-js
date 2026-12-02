/**
 * Backward-compatible barrel for the Honua offline edit queue.
 *
 * Implementations live in focused submodules under `./edit-queue/`:
 * - `./edit-queue/types.js` (constants, error types, public interfaces)
 * - `./edit-queue/memory.js` (`MemoryOfflineEditQueue`, `createMemoryOfflineEditQueue`)
 * - `./edit-queue/indexeddb.js` (`IndexedDbOfflineEditQueue`, `createIndexedDbOfflineEditQueue`)
 * - `./edit-queue/recovery.js` (stored-record inspection and recovery planning)
 * - `./edit-queue/transitions.js` & `./edit-queue/validation.js` (queue state machine & input validation)
 *
 * @module
 */

export { IndexedDbOfflineEditQueue, createIndexedDbOfflineEditQueue } from "./edit-queue/indexeddb.js";
export { MemoryOfflineEditQueue, createMemoryOfflineEditQueue } from "./edit-queue/memory.js";
export {
  inspectStoredOfflineEdit,
  inspectStoredOfflineEditMetadata,
  inspectStoredOfflineEditTombstone,
  planOfflineEditQueueRecovery,
} from "./edit-queue/recovery.js";
export {
  DEFAULT_OFFLINE_EDIT_QUEUE_MAX_AUDIT_EVENTS,
  DEFAULT_OFFLINE_EDIT_QUEUE_MAX_DEPENDENCIES,
  DEFAULT_OFFLINE_EDIT_QUEUE_MAX_EDITS,
  DEFAULT_OFFLINE_EDIT_QUEUE_MAX_PAYLOAD_BYTES,
  DEFAULT_OFFLINE_EDIT_QUEUE_MAX_RECOVERY_BYTES,
  DEFAULT_OFFLINE_EDIT_QUEUE_MAX_RECOVERY_RECORDS,
  HONUA_OFFLINE_EDIT_QUEUE_RECOVERY_KIND,
  HONUA_OFFLINE_EDIT_QUEUE_RECOVERY_VERSION,
  HONUA_OFFLINE_EDIT_QUEUE_VERSION,
  HonuaOfflineEditQueueError,
  MAX_OFFLINE_EDIT_LEASE_DURATION_MS,
} from "./edit-queue/types.js";
export type {
  CancelOfflineEditInput,
  ClaimOfflineEditsOptions,
  EnqueueOfflineEditInput,
  IndexedDbOfflineEditQueueOptions,
  ListOfflineEditsOptions,
  MarkOfflineEditAppliedInput,
  MarkOfflineEditConflictedInput,
  MarkOfflineEditRetryInput,
  OfflineEditAppliedOutcome,
  OfflineEditAuditEvent,
  OfflineEditAuditEventKind,
  OfflineEditCancellationOutcome,
  OfflineEditConflictOutcome,
  OfflineEditConflictResolutionAcknowledgement,
  OfflineEditConflictResolutionChoice,
  OfflineEditConflictResolutionDisposition,
  OfflineEditConflictResolutionOutcome,
  OfflineEditEnqueueResult,
  OfflineEditJsonValue,
  OfflineEditLease,
  OfflineEditOperation,
  OfflineEditQueue,
  OfflineEditQueueDiscardReason,
  OfflineEditQueueErrorCode,
  OfflineEditQueueInspection,
  OfflineEditQueueMetadata,
  OfflineEditQueueOptions,
  OfflineEditQueuePartition,
  OfflineEditQueueRecoveryLimits,
  OfflineEditQueueRecoveryPlanV1,
  OfflineEditQueueRecoveryRowsV1,
  OfflineEditQueueRecoveryV1,
  OfflineEditQueueRepairReason,
  OfflineEditQueueStateCounts,
  OfflineEditQueueStoredRecord,
  OfflineEditQueueTombstone,
  OfflineEditRetry,
  OfflineFeatureEdit,
  OfflineQueuedEdit,
  OfflineQueuedEditState,
  PruneTerminalOfflineEditsOptions,
  ResolveOfflineEditConflictInput,
} from "./edit-queue/types.js";
