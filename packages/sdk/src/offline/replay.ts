import {
  INDETERMINATE_EDIT,
  indeterminateEdit,
  indeterminateEditError,
  verifyReceipt,
  wasNotApplied,
} from "../edit-receipts.js";
import { HonuaValidationError, isHonuaError } from "../errors.js";
import { sourceAccess } from "../http.js";
import { untilCancelled } from "../server-description.js";
import type { EditResult, FeatureEdits, HonuaClient, HonuaSource } from "../types.js";
import { followAssignedIds, linkCreatedFeatures } from "./assigned-ids.js";
import { requireOwnSource } from "./owner.js";
import type { BatchRecord, BatchRecords, QueuedEditBatch } from "./queue-records.js";
import { createIdempotencyKey, mayBeForgotten } from "./queue-records.js";

const DEFAULT_ID_FIELD = "OBJECTID";

export type OfflineSourceResolver =
  | HonuaSource<any>
  | ((sourceId: string) => HonuaSource<any> | Promise<HonuaSource<any>>);

export interface ReplayOptions {
  readonly rollbackOnFailure?: boolean;
  readonly signal?: AbortSignal;
}

export interface ReplayedBatch {
  readonly batchId: string;
  readonly result: EditResult;
}

export type Replay = (
  resolveSource: OfflineSourceResolver,
  options?: ReplayOptions,
) => Promise<readonly ReplayedBatch[]>;

function rejectedRows(batch: QueuedEditBatch, result: EditResult): QueuedEditBatch | undefined {
  const { adds, updates, deletes } = batch.edits;
  const rows = [...result.adds, ...result.updates, ...result.deletes];
  if (rows.every((row) => row.success)) return;
  if (rows.every((row) => !row.success)) return batch;
  return {
    ...batch,
    id: createIdempotencyKey(),
    idempotencyKey: undefined,
    edits: {
      adds: adds?.filter((_, i) => !result.adds[i].success),
      updates: updates?.filter((_, i) => !result.updates[i].success),
      deletes: deletes?.filter((_, i) => !result.deletes[i].success),
    },
  };
}

/** Rows an unfinished batch still has to change. A later batch that touches one of them has to wait for it. */
function createHeldRows() {
  const ANY_ROW = "*";
  const held = new Map<string, Set<string>>();
  const touchedRows = ({ adds = [], updates = [], deletes = [] }: FeatureEdits): string[] => [
    ...adds.flatMap(({ id }) => (id === undefined ? [] : [`id:${id}`])),
    ...updates.map(({ id }) => (id === undefined ? ANY_ROW : `id:${id}`)),
    ...deletes.map((id) => `id:${id}`),
  ];
  return {
    hold({ sourceId, edits }: QueuedEditBatch) {
      held.set(sourceId, new Set([...(held.get(sourceId) ?? []), ...touchedRows(edits)]));
    },
    blocks({ sourceId, edits }: QueuedEditBatch): boolean {
      const rows = held.get(sourceId);
      const touched = touchedRows(edits);
      if (!rows?.size || !touched.length) return false;
      return rows.has(ANY_ROW) || touched.some((row) => row === ANY_ROW || rows.has(row));
    },
  };
}

/** The server or the storage cannot be reached with these credentials, so other batches would fail as well. */
function stopsReplay(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  return isHonuaError(error) && (error.retryable || ["auth", "aborted", "storage"].includes(error.kind));
}

interface ReplayedQueue {
  readonly client: HonuaClient;
  readonly records: BatchRecords;
  readonly storageKey: string;
}

interface RequestedReplay extends ReplayedQueue {
  readonly resolveSource: OfflineSourceResolver;
  readonly options: ReplayOptions;
}

interface ReplayRequest extends RequestedReplay {
  /** Let a resolver open its source, and the replays that start meanwhile finish. */
  readonly whileOpening: <T>(open: () => Promise<T> | T) => Promise<T>;
}

async function openSource(request: ReplayRequest, sourceId: string): Promise<HonuaSource<any>> {
  const { client, resolveSource, whileOpening } = request;
  const source =
    typeof resolveSource === "function" ? await whileOpening(() => resolveSource(sourceId)) : resolveSource;
  if (source.id !== sourceId) {
    throw new HonuaValidationError("Offline source ID mismatch. Reconcile legacy queue entries before replay.");
  }
  requireOwnSource(client, source);
  return source;
}

const isQueued = (records: BatchRecords, { key, batch }: BatchRecord) => records.read(key)?.id === batch.id;

/** Stop before a batch is sent that can be applied already without the server knowing its key. */
function requireKnownOutcome({ key, batch }: BatchRecord, records: BatchRecords): void {
  if (batch.needsReconciliation) indeterminateEdit();
  if (!batch.mayBeApplied || !mayBeForgotten(batch.firstSentAt ?? batch.createdAt)) return;
  records.replace(key, { ...batch, needsReconciliation: true });
  throw indeterminateEditError(
    "A batch had no answer for so long that the server may not recognise it. Look for its rows there, remove it from the queue by its id, and queue again what is missing.",
  );
}

async function sendBatch(source: HonuaSource<any>, record: BatchRecord, { records, options }: ReplayRequest) {
  const { key, batch } = record;
  const { mayBeApplied, createdAt, firstSentAt = mayBeApplied ? createdAt : new Date().toISOString() } = batch;
  // Stored first, because the page can close before an answer arrives.
  records.replace(key, { ...batch, mayBeApplied: true, firstSentAt });
  try {
    const receipt = await source.applyEdits(structuredClone(batch.edits), {
      rollbackOnFailure: options.rollbackOnFailure ?? true,
      idempotencyKey: batch.idempotencyKey ?? batch.id,
      signal: options.signal,
    });
    return verifyReceipt(batch.edits, receipt);
  } catch (error) {
    if (!isQueued(records, record)) throw error;
    if (isHonuaError(error) && error.code === INDETERMINATE_EDIT)
      records.replace(key, { ...batch, needsReconciliation: true });
    else if (!mayBeApplied && wasNotApplied(error)) records.replace(key, batch);
    throw error;
  }
}

/** Send a batch and keep the rows that the server rejected in the queue. */
async function replayBatch(found: BatchRecord, request: ReplayRequest): Promise<ReplayedBatch | undefined> {
  const { key } = found;
  const { records } = request;
  requireKnownOutcome(found, records);
  const source = await openSource(request, found.batch.sourceId);
  // Read before the edits are sent, so that a failure leaves them as unsent.
  const idField =
    (await sourceAccess(source)?.readIdField?.(found.batch.edits, request.options.signal)) ?? DEFAULT_ID_FIELD;
  // A replay that ran meanwhile can have changed the batch, or left only its rejected rows.
  const batch = records.read(key);
  if (!batch) return;
  const record = { key, batch };
  requireKnownOutcome(record, records);
  const result = await sendBatch(source, record, request);
  const assignedIds = linkCreatedFeatures(record, result, { records, idField });
  const replayed = { batchId: batch.id, result };
  if (!isQueued(records, record)) return replayed;
  const unfinished = result.committed ? rejectedRows(batch, result) : batch;
  const remaining = unfinished && followAssignedIds(unfinished, assignedIds);
  if (!remaining) records.remove(key);
  else records.replace(key, { ...remaining, mayBeApplied: undefined, firstSentAt: undefined });
  return replayed;
}

async function drain(request: ReplayRequest): Promise<readonly ReplayedBatch[]> {
  const { records, resolveSource, options } = request;
  const results: ReplayedBatch[] = [];
  const failures: unknown[] = [];
  const visited = new Set<string>();
  const heldRows = createHeldRows();
  const accepts = (sourceId: string) => typeof resolveSource === "function" || resolveSource.id === sourceId;
  const nextKey = () => records.keys().find((key) => !visited.has(key));

  for (let key = nextKey(); key !== undefined; key = nextKey()) {
    visited.add(key);
    const batch = records.read(key);
    if (!batch || !accepts(batch.sourceId)) continue;
    if (heldRows.blocks(batch)) {
      heldRows.hold(batch);
      continue;
    }
    try {
      const replayed = await replayBatch({ key, batch }, request);
      if (replayed) results.push(replayed);
    } catch (error) {
      if (stopsReplay(error, options.signal)) throw error;
      failures.push(error);
    }
    const unfinished = records.read(key);
    if (unfinished) heldRows.hold(unfinished);
  }
  if (failures.length) throw failures[0];
  return results;
}

/** Replay from one tab at a time, so two tabs that come online together do not send the same batch twice. */
function withReplayLock<T>(storageKey: string, options: ReplayOptions, run: () => Promise<T>): Promise<T> {
  const locks = globalThis.navigator?.locks;
  if (!locks) return run();
  return locks.request(`${storageKey}:replay`, { signal: options.signal }, run) as Promise<T>;
}

const isSameRequest = (a: RequestedReplay, b: RequestedReplay): boolean =>
  a.resolveSource === b.resolveSource &&
  a.options.signal === b.options.signal &&
  (a.options.rollbackOnFailure ?? true) === (b.options.rollbackOnFailure ?? true);

const circularWait = () =>
  new HonuaValidationError(
    "This replay waits for the resolver of another replay. A resolver that waited for it would never end. Replay again when that one has finished.",
    { code: "honua.offline.circular_replay" },
  );

/** Replays that run one after another. */
interface Line {
  last: Promise<void>;
}

interface UnfinishedReplay {
  readonly request: RequestedReplay;
  readonly line: Line;
  readonly done: ReturnType<Replay>;
  hasStarted: boolean;
}

/** The lines in which replays wait. The last one is that of the resolver at work, or the only one. */
function createLines() {
  const lines: Line[] = [{ last: Promise.resolve() }];
  /** The replays whose resolvers open a source now. Each one runs in a replay that the one before it can wait for. */
  const opening: RequestedReplay[] = [];
  let isAsking = false;
  /** Whether a resolver runs inside the replay of the given one, and so has to end before it. */
  const isOuter = ({ resolveSource }: RequestedReplay) =>
    opening.slice(0, -1).some((outer) => outer.resolveSource === resolveSource);

  const startOpening = <T>(open: () => Promise<T> | T) => {
    isAsking = true;
    try {
      return open();
    } finally {
      isAsking = false;
    }
  };
  return {
    current: () => lines[lines.length - 1],
    isOpening: () => lines.length > 1,
    /** Whether a resolver asks, before its first await, for a replay that goes on only after that resolver. */
    isAskedFromWithin: (request: RequestedReplay) =>
      isAsking && (isOuter(request) || opening.some((other) => isSameRequest(other, request))),
    /** Whether the replay goes on only after a resolver that another replay runs, and that may be the caller. */
    waitsForAnother: isOuter,
    async whileOpening<T>(request: RequestedReplay, open: () => Promise<T> | T): Promise<T> {
      const line: Line = { last: Promise.resolve() };
      lines.push(line);
      opening.push(request);
      try {
        return await startOpening(open);
      } finally {
        for (let ended: Promise<void> | undefined; ended !== line.last; ) {
          ended = line.last;
          await ended;
        }
        // Without a pause after the check, or a replay could join the line that nothing waits for any more.
        lines.pop();
        opening.pop();
      }
    },
  };
}

/**
 * Replays with other sources or options run one after another. A repeated call shares the replay under way. A resolver
 * may wait for another replay: while it opens its source, its own replay sends nothing and lets that one run. After an
 * await of its own it must not wait for the same replay again, because that call cannot be told from one by the page.
 * While two resolvers are at work, one inside the other, a call for the replay of the outer one is refused.
 */
export function createReplay(queue: ReplayedQueue): Replay {
  const unfinished: UnfinishedReplay[] = [];
  const lines = createLines();

  // Register the replay before its resolver runs: the resolver can call flush() itself.
  return (resolveSource, options = {}) => {
    const request = { ...queue, resolveSource, options };
    // A resolver that waited for its own replay would never end. That replay goes on after the resolver.
    if (lines.isAskedFromWithin(request)) return Promise.resolve([]);
    if (lines.waitsForAnother(request)) return Promise.reject(circularWait());
    const line = lines.current();
    // One that waits in an earlier line starts only after the resolver at work, which may be the caller.
    const isShared = (other: UnfinishedReplay) => other.line === line || other.hasStarted;
    const same = unfinished.find((other) => isShared(other) && isSameRequest(other.request, request));
    if (same) return same.done;
    const needsLock = queue.records.shared && !lines.isOpening();
    const run = () => {
      replay.hasStarted = true;
      return drain({ ...request, whileOpening: (open) => lines.whileOpening(request, open) });
    };
    const start = () => (needsLock ? withReplayLock(queue.storageKey, options, run) : run());
    const done = untilCancelled(line.last, options.signal).then(start);
    const replay: UnfinishedReplay = { request, line, done, hasStarted: false };
    const finish = () => {
      unfinished.splice(unfinished.indexOf(replay), 1);
    };
    // A cancelled replay can end before the one that it waited for. Results are not kept for the next replay.
    const earlier = line.last;
    line.last = done.then(finish, finish).then(() => earlier);
    unfinished.push(replay);
    return replay.done;
  };
}
