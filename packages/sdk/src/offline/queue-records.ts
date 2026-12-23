import type { FeatureEdits } from "../types.js";
import { type OfflineStorageLike, createRecordStore } from "./storage.js";

export interface QueuedEditBatch<P extends Record<string, unknown> = Record<string, unknown>> {
  /** Sent as the idempotency key of every attempt to apply this batch. */
  readonly id: string;
  readonly sourceId: string;
  readonly edits: FeatureEdits<P>;
  readonly createdAt: string;
  /** Check the server state and remove this batch manually before replaying any outstanding rows. */
  readonly needsReconciliation?: boolean;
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

const ORDER_DIGITS = 16;
const ORDER = /^\d{16}(?=-)/;

function randomHex(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export const createIdempotencyKey = (): string => `edit-${randomHex()}`;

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
    keys: store.keys,
    read,
    list,
    append(batch: QueuedEditBatch): QueuedEditBatch {
      const value = JSON.stringify(batch);
      store.write(nextKey(), value);
      return JSON.parse(value);
    },
    replace: (key: string, batch: QueuedEditBatch) => store.write(key, JSON.stringify(batch)),
    remove: store.remove,
    unreadable: (): UnreadableQueueEntry[] =>
      [storageKey, ...store.keys()].flatMap((id) => {
        const value = store.read(id);
        return value === null || (id !== storageKey && parseBatch(value)) ? [] : [{ id, value }];
      }),
  };
}

export type BatchRecords = ReturnType<typeof createBatchRecords>;
