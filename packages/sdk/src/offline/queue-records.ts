import { LOOKS_LIKE_SERVER_ID } from "../edit-batches.js";
import type { FeatureEdits } from "../types.js";
import { HonuaOfflineStorageError, type OfflineStorageLike, type RecordStore, createRecordStore } from "./storage.js";

export interface QueuedEditBatch<P extends Record<string, unknown> = Record<string, unknown>> {
  readonly id: string;
  /** Sent with every attempt to apply this batch. Defaults to `id`. */
  readonly idempotencyKey?: string;
  readonly sourceId: string;
  readonly edits: FeatureEdits<P>;
  readonly createdAt: string;
  /** Check the server state and remove this batch manually before replaying any outstanding rows. */
  readonly needsReconciliation?: boolean;
  /** It is being sent, or an attempt got no answer, so the server may hold its changes. */
  readonly mayBeApplied?: boolean;
  /** ISO time of the first attempt that may be applied. The server recognises a repeat for 24 hours from then. */
  readonly firstSentAt?: string;
}

/** Stored data that is not an edit batch. It is kept as it was found until `remove(id)`. */
export interface UnreadableQueueEntry {
  readonly id: string;
  readonly value: string;
}

export interface BatchRecord {
  readonly key: string;
  readonly batch: QueuedEditBatch;
}

/** The ID a server gave to a created feature. */
export interface AssignedId {
  readonly id: string | number;
  /** Attribute that repeats the feature ID in the rows of this source. */
  readonly idField: string;
}

const ORDER_DIGITS = 16;
const FORGOTTEN = "forgotten/";
const MAX_FORGOTTEN_IDS = 500;
const ORDER = /^\d{16}(?=-)/;

function randomHex(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export const createIdempotencyKey = (): string => `edit-${randomHex()}`;

const HOUR_MS = 60 * 60 * 1000;
/** Half an hour of the server's 24 is left for slow requests, and half an hour for a clock that was fast at first. */
const KEY_REUSE_MS = 23 * HOUR_MS;
const CLOCK_DRIFT_MS = HOUR_MS / 2;

/** Whether the server may have dropped the key of an upload. A time that lies ahead or cannot be read is too old. */
export function mayBeForgotten(firstSentAt?: string): boolean {
  const age = Date.now() - Date.parse(firstSentAt ?? "");
  return !(age > -CLOCK_DRIFT_MS && age < KEY_REUSE_MS);
}

/** With room for the marks that a replay adds, so that a full storage does not keep a batch from being sent. */
function serializeBatch(batch: QueuedEditBatch): string {
  const marks = { needsReconciliation: true, mayBeApplied: true, firstSentAt: new Date().toISOString() };
  return JSON.stringify(batch).padEnd(JSON.stringify({ ...batch, ...marks }).length);
}

function parseBatch(value: string): QueuedEditBatch | undefined {
  try {
    const parsed = JSON.parse(value) as Partial<QueuedEditBatch> | null;
    const isBatch =
      typeof parsed?.id === "string" &&
      typeof parsed.sourceId === "string" &&
      typeof parsed.edits === "object" &&
      parsed.edits !== null;
    return isBatch ? (parsed as QueuedEditBatch) : undefined;
  } catch {
    return undefined;
  }
}

const nameOf = (sourceId: string, temporaryId: string) =>
  `${encodeURIComponent(sourceId)}:${encodeURIComponent(temporaryId)}`;

const namesCreatedBy = (batches: readonly BatchRecord[]) =>
  batches.flatMap(({ batch }) =>
    (batch.edits.adds ?? [])
      .map(({ id }) => String(id ?? ""))
      .filter((id) => id && !LOOKS_LIKE_SERVER_ID.test(id))
      .map((id) => nameOf(batch.sourceId, id)),
  );

/** Names of features that the queue dropped, so that no server can find them. */
function createForgottenNames(store: RecordStore) {
  const keyOf = (name: string) => `${store.prefix}${FORGOTTEN}${name}`;
  return {
    has: (name: string) => store.read(keyOf(name)) !== null,
    remove: (name: string) => store.remove(keyOf(name)),
    /** The oldest names of earlier calls give way, so that a queue that is used for years does not fill the storage. */
    add(names: readonly string[]): void {
      if (!names.length) return;
      const added = new Set(names.map(keyOf));
      const earlier = store
        .keys(FORGOTTEN)
        .filter((key) => !added.has(key))
        .map((key) => ({ key, order: Number(store.read(key)) }))
        .sort((a, b) => b.order - a.order);
      for (const { key } of earlier.slice(Math.max(0, MAX_FORGOTTEN_IDS - added.size))) store.remove(key);
      const next = Math.max(Date.now(), (earlier[0]?.order ?? 0) + 1);
      for (const [index, key] of [...added].entries()) store.write(key, String(next + index));
    },
  };
}

/** Assigned IDs by source and temporary ID, kept because edits queued after a create was sent may still use the latter. */
function createAssignedIdRecords(store: RecordStore) {
  const group = (sourceId?: string) => (sourceId ? `ids/${encodeURIComponent(sourceId)}:` : "ids/");
  const keyOf = (sourceId: string, temporaryId: string) => `${store.prefix}ids/${nameOf(sourceId, temporaryId)}`;
  const forgotten = createForgottenNames(store);
  return {
    read(sourceId: string, temporaryId: string): AssignedId | undefined {
      const value = store.read(keyOf(sourceId, temporaryId));
      try {
        return value === null ? undefined : (JSON.parse(value) as AssignedId);
      } catch (cause) {
        throw new HonuaOfflineStorageError("The stored ID of a created feature is unreadable", { cause });
      }
    },
    save: (sourceId: string, temporaryId: string, assigned: AssignedId) =>
      store.write(keyOf(sourceId, temporaryId), JSON.stringify(assigned)),
    forget(sourceId: string, temporaryId: string): void {
      store.remove(keyOf(sourceId, temporaryId));
      this.reuse(sourceId, temporaryId);
    },
    /** Whether the queue dropped this temporary ID, so that no server can find the feature by it. */
    isForgotten: (sourceId: string, temporaryId: string) => forgotten.has(nameOf(sourceId, temporaryId)),
    /** The ID names a new feature from now on. */
    reuse: (sourceId: string, temporaryId: string) => forgotten.remove(nameOf(sourceId, temporaryId)),
    /** Forget features that the server certainly does not have, by the batches that would have created them. */
    forgetUnapplied: (unapplied: readonly BatchRecord[]) => forgotten.add(namesCreatedBy(unapplied)),
    /** Forget the IDs that the server gave to created features, and the features of the unapplied batches. */
    clear(unapplied: readonly BatchRecord[], sourceId?: string): void {
      const assignedKeys = store.keys(group(sourceId));
      for (const key of assignedKeys) store.remove(key);
      const assignedNames = assignedKeys.map((key) => key.slice(`${store.prefix}ids/`.length));
      forgotten.add([...assignedNames, ...namesCreatedBy(unapplied)]);
    },
  };
}

/** Edit batches in the order they were queued. Every call reads the storage, which other tabs may have changed. */
export function createBatchRecords(storageKey: string, storage?: OfflineStorageLike | null) {
  const store = createRecordStore(storageKey, storage);

  const nextKey = (): string => {
    const orders = store.keys().map((key) => Number(key.slice(store.prefix.length).match(ORDER)?.[0] ?? 0));
    const order = Math.max(Date.now(), ...orders.map((used) => used + 1));
    return `${store.prefix}${String(order).padStart(ORDER_DIGITS, "0")}-${randomHex()}`;
  };
  const read = (key: string): QueuedEditBatch | undefined => {
    const value = store.read(key);
    return value === null ? undefined : parseBatch(value);
  };
  const list = (sourceId?: string): BatchRecord[] =>
    store.keys().flatMap((key) => {
      const batch = read(key);
      return batch && (!sourceId || batch.sourceId === sourceId) ? [{ key, batch }] : [];
    });

  return {
    shared: store.shared,
    assignedIds: createAssignedIdRecords(store),
    keys: () => store.keys(),
    read,
    list,
    append(batch: QueuedEditBatch): QueuedEditBatch {
      const value = serializeBatch(batch);
      store.write(nextKey(), value);
      return JSON.parse(value);
    },
    replace: (key: string, batch: QueuedEditBatch) => store.write(key, serializeBatch(batch)),
    remove: store.remove,
    unreadable: (): UnreadableQueueEntry[] =>
      [storageKey, ...store.keys()].flatMap((id) => {
        const value = store.read(id);
        return value === null || (id !== storageKey && parseBatch(value)) ? [] : [{ id, value }];
      }),
  };
}

export type BatchRecords = ReturnType<typeof createBatchRecords>;
