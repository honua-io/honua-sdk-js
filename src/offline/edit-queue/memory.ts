import {
  cancelRecord,
  claimRecords,
  enqueueRecord,
  hasActiveDependent,
  normalizeOptions,
  prepareEdit,
  resolveConflictRecord,
  terminalPruneCandidates,
  transitionRecord,
} from "./transitions.js";
import {
  type CancelOfflineEditInput,
  type ClaimOfflineEditsOptions,
  type EnqueueOfflineEditInput,
  type ListOfflineEditsOptions,
  type MarkOfflineEditAppliedInput,
  type MarkOfflineEditConflictedInput,
  type MarkOfflineEditRetryInput,
  type NormalizedQueueOptions,
  type OfflineEditEnqueueResult,
  type OfflineEditQueue,
  type OfflineEditQueueOptions,
  type OfflineEditQueuePartition,
  type OfflineEditQueueStateCounts,
  type OfflineEditQueueTombstone,
  type OfflineQueuedEdit,
  type PruneTerminalOfflineEditsOptions,
  type ResolveOfflineEditConflictInput,
  emptyStateCounts,
} from "./types.js";
import {
  captureListOptions,
  capturePartition,
  capturePruneOptions,
  copy,
  deepFreeze,
  fail,
  matchesPartition,
  rejectPrunedIdentity,
  requiredId,
  sortedRecords,
  timestamp,
  tombstoneFor,
} from "./validation.js";

/** Deterministic in-memory implementation for tests and non-persistent hosts. */
export class MemoryOfflineEditQueue implements OfflineEditQueue {
  readonly #records = new Map<string, OfflineQueuedEdit>();
  readonly #tombstones = new Map<string, OfflineEditQueueTombstone>();
  readonly #options: NormalizedQueueOptions;

  public constructor(options: OfflineEditQueueOptions = {}) {
    this.#options = normalizeOptions(options);
  }

  public async enqueue(input: EnqueueOfflineEditInput): Promise<OfflineEditEnqueueResult> {
    const prepared = await prepareEdit(input, this.#options);
    rejectPrunedIdentity(this.#tombstones.get(prepared.id), prepared);
    const result = enqueueRecord({
      records: [...this.#records.values()],
      tombstones: this.#tombstones,
      prepared,
      now: timestamp(this.#options.now),
      options: this.#options,
    });
    if (result.record) this.#records.set(result.record.id, result.record);
    return copy(result.result);
  }

  public async get(editId: string, partition: OfflineEditQueuePartition): Promise<OfflineQueuedEdit | undefined> {
    const record = this.#records.get(requiredId(editId, "editId"));
    const normalized = capturePartition(partition, "partition");
    return record && matchesPartition(record, normalized) ? copy(record) : undefined;
  }

  public async list(options: ListOfflineEditsOptions): Promise<readonly OfflineQueuedEdit[]> {
    const { partition, limit } = captureListOptions(options);
    return copy(
      sortedRecords([...this.#records.values()].filter((record) => matchesPartition(record, partition))).slice(
        0,
        limit,
      ),
    );
  }

  public async countByState(partition: OfflineEditQueuePartition): Promise<OfflineEditQueueStateCounts> {
    const normalized = capturePartition(partition, "partition");
    const counts = emptyStateCounts();
    for (const record of this.#records.values()) {
      if (matchesPartition(record, normalized)) counts[record.state] += 1;
    }
    return Object.freeze(counts);
  }

  public async claimReady(options: ClaimOfflineEditsOptions): Promise<readonly OfflineQueuedEdit[]> {
    const result = claimRecords(
      { records: [...this.#records.values()], tombstones: this.#tombstones },
      options,
      this.#options,
    );
    for (const record of result.changed) this.#records.set(record.id, record);
    return copy(result.claimed);
  }

  public async markApplied(
    editId: string,
    leaseToken: string,
    outcome: MarkOfflineEditAppliedInput = {},
  ): Promise<OfflineQueuedEdit> {
    return this.#transition({ editId, leaseToken, state: "applied", outcome });
  }

  public async markRetry(
    editId: string,
    leaseToken: string,
    outcome: MarkOfflineEditRetryInput,
  ): Promise<OfflineQueuedEdit> {
    return this.#transition({ editId, leaseToken, state: "retryable", outcome });
  }

  public async markConflicted(
    editId: string,
    leaseToken: string,
    outcome: MarkOfflineEditConflictedInput,
  ): Promise<OfflineQueuedEdit> {
    return this.#transition({ editId, leaseToken, state: "conflicted", outcome });
  }

  public async cancel(
    editId: string,
    partition: OfflineEditQueuePartition,
    outcome: CancelOfflineEditInput,
  ): Promise<OfflineQueuedEdit> {
    const id = requiredId(editId, "editId");
    const normalized = capturePartition(partition, "partition");
    const current = this.#records.get(id);
    if (!current || !matchesPartition(current, normalized)) {
      fail("edit-not-found", `Offline edit "${id}" was not found.`, { editId: id });
    }
    const updated = cancelRecord(current, outcome, this.#options);
    this.#records.set(id, updated);
    return copy(updated);
  }

  public async resolveConflict(
    editId: string,
    partition: OfflineEditQueuePartition,
    resolution: ResolveOfflineEditConflictInput,
  ): Promise<OfflineQueuedEdit> {
    const id = requiredId(editId, "editId");
    const normalized = capturePartition(partition, "partition");
    const current = this.#records.get(id);
    if (!current || !matchesPartition(current, normalized)) {
      fail("edit-not-found", `Offline edit "${id}" was not found.`, { editId: id });
    }
    const updated = resolveConflictRecord(current, resolution, this.#options);
    this.#records.set(id, updated);
    return copy(updated);
  }

  public async pruneTerminal(options: PruneTerminalOfflineEditsOptions): Promise<readonly `sha256:${string}`[]> {
    const normalized = capturePruneOptions(options);
    const prunedAt = timestamp(this.#options.now);
    const records = [...this.#records.values()];
    const removed: `sha256:${string}`[] = [];
    for (const record of terminalPruneCandidates(records, normalized)) {
      if (hasActiveDependent(records, record.id)) continue;
      this.#tombstones.set(record.id, tombstoneFor(record, prunedAt));
      this.#records.delete(record.id);
      removed.push(record.id);
      if (removed.length === normalized.limit) break;
    }
    return deepFreeze(removed);
  }

  #transition(input: {
    readonly editId: string;
    readonly leaseToken: string;
    readonly state: "applied" | "retryable" | "conflicted";
    readonly outcome: MarkOfflineEditAppliedInput | MarkOfflineEditRetryInput | MarkOfflineEditConflictedInput;
  }): OfflineQueuedEdit {
    const id = requiredId(input.editId, "editId");
    const current = this.#records.get(id);
    if (!current) fail("edit-not-found", `Offline edit "${id}" was not found.`, { editId: id });
    const updated = transitionRecord({
      record: current,
      leaseToken: input.leaseToken,
      state: input.state,
      input: input.outcome,
      options: this.#options,
    });
    this.#records.set(id, updated);
    return copy(updated);
  }
}

export function createMemoryOfflineEditQueue(options: OfflineEditQueueOptions = {}): MemoryOfflineEditQueue {
  return new MemoryOfflineEditQueue(options);
}
