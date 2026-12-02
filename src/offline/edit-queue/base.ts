import type {
  CancelOfflineEditInput,
  ClaimOfflineEditsOptions,
  EnqueueOfflineEditInput,
  ListOfflineEditsOptions,
  MarkOfflineEditAppliedInput,
  MarkOfflineEditConflictedInput,
  MarkOfflineEditRetryInput,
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
  public abstract cancel(
    editId: string,
    partition: OfflineEditQueuePartition,
    outcome: CancelOfflineEditInput,
  ): Promise<OfflineQueuedEdit>;
  public abstract resolveConflict(
    editId: string,
    partition: OfflineEditQueuePartition,
    resolution: ResolveOfflineEditConflictInput,
  ): Promise<OfflineQueuedEdit>;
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

  protected abstract applyTransition(input: QueueTransitionRequest): Promise<OfflineQueuedEdit>;
}
