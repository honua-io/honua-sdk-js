import {
  inspectStoredOfflineEdit,
  inspectStoredOfflineEditMetadata,
  inspectStoredOfflineEditTombstone,
  sameMetadata,
} from "./recovery-inspect.js";
import {
  DEFAULT_OFFLINE_EDIT_QUEUE_MAX_RECOVERY_BYTES,
  DEFAULT_OFFLINE_EDIT_QUEUE_MAX_RECOVERY_RECORDS,
  HONUA_OFFLINE_EDIT_QUEUE_RECOVERY_KIND,
  HONUA_OFFLINE_EDIT_QUEUE_RECOVERY_VERSION,
  HonuaOfflineEditQueueError,
  type OfflineEditQueueDiscardReason,
  type OfflineEditQueueMetadata,
  type OfflineEditQueueRecoveryLimits,
  type OfflineEditQueueRecoveryPlanV1,
  type OfflineEditQueueRecoveryRowsV1,
  type OfflineEditQueueRecoveryV1,
  type OfflineEditQueueRepairReason,
  type OfflineEditQueueStoredRecord,
  type OfflineEditQueueTombstone,
  type OfflineQueuedEdit,
} from "./types.js";
import { deepFreeze, fail, metadataFor, tightenedPositive } from "./validation.js";

export {
  inspectStoredOfflineEdit,
  inspectStoredOfflineEditMetadata,
  inspectStoredOfflineEditTombstone,
} from "./recovery-inspect.js";

// --- Persisted-record validation and recovery --------------------------------
//
// The queue is the durable source of retry, lease, dependency, conflict, and
// audit state for the whole local-first write path. Nothing persisted is
// trusted on the way back in: every read path validates the record's version,
// identity, state, and timing fields before the record can be leased,
// transitioned, or replayed.
//
// Two rules bound what validation may look at. It never reads an
// `edit.attributes` or `edit.geometry` *value* — only whether the key is
// present, which is what the delete-shape rule needs — and no message, count, or
// report ever echoes a payload.

/** Depth ceiling for byte accounting only; validation never descends a payload. */
const RECOVERY_MEASURE_DEPTH = 64;

/** Stateful accounting tracker for startup recovery and on-read record validation. */
export class RecoveryTracker {
  #records = 0;
  #bytes = 0;
  readonly #maxRecords: number;
  readonly #maxBytes: number;
  #inspected = 0;
  #discarded = 0;
  #repaired = 0;
  readonly #discardedByReason: Record<OfflineEditQueueDiscardReason, number> = {
    "foreign-version": 0,
    "corrupt-record": 0,
    "credential-screened": 0,
    "orphaned-metadata": 0,
  };
  readonly #repairedByReason: Record<OfflineEditQueueRepairReason, number> = {
    "restored-metadata": 0,
  };

  public constructor(limits: OfflineEditQueueRecoveryLimits = {}) {
    this.#maxRecords = tightenedPositive(
      limits.maxRecords,
      DEFAULT_OFFLINE_EDIT_QUEUE_MAX_RECOVERY_RECORDS,
      "recovery.maxRecords",
    );
    this.#maxBytes = tightenedPositive(
      limits.maxBytes,
      DEFAULT_OFFLINE_EDIT_QUEUE_MAX_RECOVERY_BYTES,
      "recovery.maxBytes",
    );
  }

  public plan(rows: OfflineEditQueueRecoveryRowsV1): OfflineEditQueueRecoveryPlanV1 {
    const { live, deleteEditKeys } = this.#inspectEditRows(rows.edits);
    const { deleteMetadataKeys, putMetadata } = this.#reconcileMetadataRows(rows.metadata, live);
    const deleteTombstoneKeys = this.#inspectTombstoneRows(rows.tombstones);
    return {
      report: this.toReport("open"),
      deleteEditKeys,
      deleteMetadataKeys,
      deleteTombstoneKeys,
      putMetadata,
    };
  }

  /**
   * Read one persisted edit, counting rather than trusting a record that fails
   * validation. Returns `undefined` for a record that must not be acted on.
   */
  public readEdit(value: unknown, id: string): OfflineQueuedEdit | undefined {
    if (value === undefined) return undefined;
    this.#inspected += 1;
    const inspection = inspectStoredOfflineEdit(value);
    if (inspection.status === "invalid" || inspection.record.id !== id) {
      this.#discard(inspection.status === "invalid" ? inspection.reason : "corrupt-record");
      return undefined;
    }
    return inspection.record;
  }

  public readTombstone(value: unknown): OfflineEditQueueTombstone | undefined {
    if (value === undefined) return undefined;
    this.#inspected += 1;
    const inspection = inspectStoredOfflineEditTombstone(value);
    if (inspection.status === "invalid") {
      this.#discard(inspection.reason);
      return undefined;
    }
    return inspection.record;
  }

  public readMetadata(value: unknown): OfflineEditQueueMetadata | undefined {
    if (value === undefined) return undefined;
    this.#inspected += 1;
    const inspection = inspectStoredOfflineEditMetadata(value);
    if (inspection.status === "invalid") {
      this.#discard(inspection.reason);
      return undefined;
    }
    return inspection.record;
  }

  public toReport(operation: "open" | "read"): OfflineEditQueueRecoveryV1 {
    return deepFreeze({
      kind: HONUA_OFFLINE_EDIT_QUEUE_RECOVERY_KIND,
      version: HONUA_OFFLINE_EDIT_QUEUE_RECOVERY_VERSION,
      operation,
      inspectedRecords: this.#inspected,
      discardedRecords: this.#discarded,
      repairedRecords: this.#repaired,
      discardedByReason: { ...this.#discardedByReason },
      repairedByReason: { ...this.#repairedByReason },
      error: new HonuaOfflineEditQueueError(
        "record-unreadable",
        `Offline edit queue recovery discarded ${this.#discarded} unreadable record(s) and repaired ${this.#repaired}.`,
      ),
    });
  }

  public emit(
    onRecovery: ((report: OfflineEditQueueRecoveryV1) => void) | undefined,
    operation: "open" | "read",
  ): void {
    if (!onRecovery || this.#discarded + this.#repaired === 0) return;
    onRecovery(this.toReport(operation));
  }

  #inspectEditRows(editRows: OfflineEditQueueRecoveryRowsV1["edits"]): {
    readonly live: Map<string, OfflineQueuedEdit>;
    readonly deleteEditKeys: string[];
  } {
    const live = new Map<string, OfflineQueuedEdit>();
    const deleteEditKeys: string[] = [];
    for (const row of editRows) {
      this.#charge(row);
      const inspection = inspectStoredOfflineEdit(row.value);
      if (inspection.status === "invalid" || inspection.record.id !== row.key) {
        deleteEditKeys.push(row.key);
        this.#discard(inspection.status === "invalid" ? inspection.reason : "corrupt-record");
        continue;
      }
      live.set(inspection.record.id, inspection.record);
    }
    return { live, deleteEditKeys };
  }

  #reconcileMetadataRows(
    metadataRows: OfflineEditQueueRecoveryRowsV1["metadata"],
    live: Map<string, OfflineQueuedEdit>,
  ): { readonly deleteMetadataKeys: string[]; readonly putMetadata: OfflineEditQueueMetadata[] } {
    const deleteMetadataKeys: string[] = [];
    const putMetadata: OfflineEditQueueMetadata[] = [];
    const indexed = new Set<string>();
    for (const row of metadataRows) {
      this.#charge(row);
      const inspection = inspectStoredOfflineEditMetadata(row.value);
      if (inspection.status === "invalid" || inspection.record.id !== row.key) {
        deleteMetadataKeys.push(row.key);
        this.#discard(inspection.status === "invalid" ? inspection.reason : "corrupt-record");
        continue;
      }
      const edit = live.get(inspection.record.id);
      if (!edit) {
        deleteMetadataKeys.push(row.key);
        this.#discard("orphaned-metadata");
        continue;
      }
      indexed.add(edit.id);
      if (!sameMetadata(inspection.record, metadataFor(edit))) {
        putMetadata.push(metadataFor(edit));
        this.#recordMetadataRepair();
      }
    }
    for (const edit of live.values()) {
      if (!indexed.has(edit.id)) {
        putMetadata.push(metadataFor(edit));
        this.#recordMetadataRepair();
      }
    }
    return { deleteMetadataKeys, putMetadata };
  }

  #inspectTombstoneRows(tombstoneRows: OfflineEditQueueRecoveryRowsV1["tombstones"]): string[] {
    const deleteTombstoneKeys: string[] = [];
    for (const row of tombstoneRows) {
      this.#charge(row);
      const inspection = inspectStoredOfflineEditTombstone(row.value);
      if (inspection.status === "invalid" || inspection.record.id !== row.key) {
        deleteTombstoneKeys.push(row.key);
        this.#discard(inspection.status === "invalid" ? inspection.reason : "corrupt-record");
      }
    }
    return deleteTombstoneKeys;
  }

  #charge(row: OfflineEditQueueStoredRecord): void {
    this.#records += 1;
    this.#inspected += 1;
    if (this.#records > this.#maxRecords) {
      fail("queue-limit-exceeded", `Offline edit queue recovery exceeded ${this.#maxRecords} records.`);
    }
    this.#measureBytes(row.value, 0);
    if (this.#bytes > this.#maxBytes) {
      fail("queue-limit-exceeded", `Offline edit queue recovery exceeded ${this.#maxBytes} bytes.`);
    }
  }

  #discard(reason: OfflineEditQueueDiscardReason): void {
    this.#discarded += 1;
    this.#discardedByReason[reason] += 1;
  }

  #recordMetadataRepair(): void {
    this.#repaired += 1;
    this.#repairedByReason["restored-metadata"] += 1;
  }

  /**
   * Accumulate an approximate persisted size with an explicit ceiling, so a
   * damaged or hostile database cannot make recovery scan unboundedly.
   */
  #measureBytes(value: unknown, depth: number): void {
    if (this.#bytes > this.#maxBytes || depth > RECOVERY_MEASURE_DEPTH) return;
    if (typeof value === "string") {
      this.#bytes += value.length * 2 + 2;
      return;
    }
    if (value === null || typeof value !== "object") {
      this.#bytes += 8;
      return;
    }
    if (ArrayBuffer.isView(value)) {
      this.#bytes += value.byteLength;
      return;
    }
    this.#bytes += 2;
    if (Array.isArray(value)) {
      this.#measureArrayBytes(value, depth + 1);
      return;
    }
    for (const key of Object.keys(value)) {
      this.#bytes += key.length * 2 + 3;
      this.#measureBytes((value as Record<string, unknown>)[key], depth + 1);
      if (this.#bytes > this.#maxBytes) return;
    }
  }

  #measureArrayBytes(items: readonly unknown[], depth: number): void {
    for (const entry of items) {
      this.#measureBytes(entry, depth);
      if (this.#bytes > this.#maxBytes) return;
    }
  }
}

/**
 * Plan one bounded recovery pass over every persisted row.
 *
 * Pure and deterministic, so the same rows always produce the same mutation
 * set, and so a healthy database plans nothing at all.
 */
export function planOfflineEditQueueRecovery(
  rows: OfflineEditQueueRecoveryRowsV1,
  limits: OfflineEditQueueRecoveryLimits = {},
): OfflineEditQueueRecoveryPlanV1 {
  return new RecoveryTracker(limits).plan(rows);
}
