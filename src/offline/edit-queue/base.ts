import { cancelRecord, resolveConflictRecord } from "./transitions.js";
import type {
  CancelOfflineEditInput,
  ClaimOfflineEditsOptions,
  EnqueueOfflineEditInput,
  ListOfflineEditsOptions,
  MarkOfflineEditAppliedInput,
  MarkOfflineEditConflictedInput,
  MarkOfflineEditRetryInput,
  NormalizedQueueOptions,
  OfflineEditEnqueueResult,
  OfflineEditQueue,
  OfflineEditQueuePartition,
  OfflineEditQueueStateCounts,
  OfflineQueuedEdit,
  PruneTerminalOfflineEditsOptions,
  ResolveOfflineEditConflictInput,
} from "./types.js";

export interface QueueTransitionRequest {
  readonly editId: string;
  readonly leaseToken: string;
  readonly state: "applied" | "retryable" | "conflicted";
  readonly outcome: MarkOfflineEditAppliedInput | MarkOfflineEditRetryInput | MarkOfflineEditConflictedInput;
}

/** Shared transition-routing base for memory and IndexedDB offline edit queues. */
export abstract class BaseOfflineEditQueue implements OfflineEditQueue {
  public abstract enqueue(input: EnqueueOfflineEditInput): Promise<OfflineEditEnqueueResult>;
  public abstract get(editId: string, partition: OfflineEditQueuePartition): Promise<OfflineQueuedEdit | undefined>;
  public abstract list(options: ListOfflineEditsOptions): Promise<readonly OfflineQueuedEdit[]>;
  public abstract countByState(partition: OfflineEditQueuePartition): Promise<OfflineEditQueueStateCounts>;
  public abstract claimReady(options: ClaimOfflineEditsOptions): Promise<readonly OfflineQueuedEdit[]>;
  public abstract pruneTerminal(options: PruneTerminalOfflineEditsOptions): Promise<readonly `sha256:${string}`[]>;

  public async markApplied(
    editId: string,
    leaseToken: string,
    outcome: MarkOfflineEditAppliedInput = {},
  ): Promise<OfflineQueuedEdit> {
    return this.applyTransition({ editId, leaseToken, state: "applied", outcome });
  }

  public async markRetry(
    editId: string,
    leaseToken: string,
    outcome: MarkOfflineEditRetryInput,
  ): Promise<OfflineQueuedEdit> {
    return this.applyTransition({ editId, leaseToken, state: "retryable", outcome });
  }

  public async markConflicted(
    editId: string,
    leaseToken: string,
    outcome: MarkOfflineEditConflictedInput,
  ): Promise<OfflineQueuedEdit> {
    return this.applyTransition({ editId, leaseToken, state: "conflicted", outcome });
  }

  public async cancel(
    editId: string,
    partition: OfflineEditQueuePartition,
    outcome: CancelOfflineEditInput,
  ): Promise<OfflineQueuedEdit> {
    return this.mutatePartitionRecord(editId, partition, (current, options) => cancelRecord(current, outcome, options));
  }

  public async resolveConflict(
    editId: string,
    partition: OfflineEditQueuePartition,
    resolution: ResolveOfflineEditConflictInput,
  ): Promise<OfflineQueuedEdit> {
    return this.mutatePartitionRecord(editId, partition, (current, options) =>
      resolveConflictRecord(current, resolution, options),
    );
  }

  protected abstract applyTransition(input: QueueTransitionRequest): Promise<OfflineQueuedEdit>;

  protected abstract mutatePartitionRecord(
    editId: string,
    partition: OfflineEditQueuePartition,
    mutate: (current: OfflineQueuedEdit, options: NormalizedQueueOptions) => OfflineQueuedEdit,
  ): Promise<OfflineQueuedEdit>;
}
