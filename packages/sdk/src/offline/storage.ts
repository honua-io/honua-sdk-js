import { HonuaError } from "../errors.js";

export type OfflineStorageLike = Pick<Storage, "length" | "key" | "getItem" | "setItem" | "removeItem">;

/** Offline data could not be read from or written to its storage. */
export class HonuaOfflineStorageError extends HonuaError {
  constructor(message: string, options: { readonly cause?: unknown } = {}) {
    super(message, { ...options, kind: "storage", code: "honua.offline.storage", retryable: false });
    this.name = "HonuaOfflineStorageError";
  }
}

/** One storage entry per record, so writers in different tabs never replace each other's records. */
export interface RecordStore {
  /** Whether other tabs can open the same records. */
  readonly shared: boolean;
  readonly prefix: string;
  /** Keys that start with the group and have no further group below it. */
  keys(group?: string): string[];
  read(key: string): string | null;
  write(key: string, value: string): void;
  remove(key: string): void;
}

function createMemoryStorage(): OfflineStorageLike {
  const entries = new Map<string, string>();
  return {
    get length() {
      return entries.size;
    },
    key: (index) => [...entries.keys()][index] ?? null,
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => void entries.set(key, value),
    removeItem: (key) => void entries.delete(key),
  };
}

function openStorage(explicit?: OfflineStorageLike | null): () => OfflineStorageLike {
  const chosen = explicit === null ? createMemoryStorage() : explicit;
  return () => {
    const storage = chosen ?? globalThis.localStorage;
    if (!storage) throw new TypeError("localStorage is not defined");
    if (typeof storage.key !== "function") throw new TypeError("The storage cannot list its keys");
    return storage;
  };
}

function isLocalStorage(storage: OfflineStorageLike | null): boolean {
  try {
    return storage !== null && storage === globalThis.localStorage;
  } catch {
    return false;
  }
}

export function createRecordStore(storageKey: string, explicit?: OfflineStorageLike | null): RecordStore {
  const open = openStorage(explicit);
  const prefix = `${storageKey}/`;
  const attempt = <T>(action: string, use: (storage: OfflineStorageLike) => T): T => {
    try {
      return use(open());
    } catch (cause) {
      const hint = "Free some space, or pass `storage: null` to keep offline data in memory only.";
      throw new HonuaOfflineStorageError(`Offline storage is full or unavailable: cannot ${action}. ${hint}`, {
        cause,
      });
    }
  };
  return {
    shared: explicit === undefined || isLocalStorage(explicit),
    prefix,
    keys: (group = "") =>
      attempt("list records", (storage) =>
        Array.from({ length: storage.length }, (_, index) => storage.key(index) ?? "")
          .filter((key) => key.startsWith(prefix + group) && !key.includes("/", prefix.length + group.length))
          .sort(),
      ),
    read: (key) => attempt("read a record", (storage) => storage.getItem(key)),
    write: (key, value) => attempt("save a record", (storage) => storage.setItem(key, value)),
    remove: (key) => attempt("remove a record", (storage) => storage.removeItem(key)),
  };
}
