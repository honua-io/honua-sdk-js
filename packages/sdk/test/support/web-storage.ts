import type { OfflineStorageLike } from "@honua/sdk/offline";

/** Web Storage over a map that the test can inspect. */
export function webStorage(entries = new Map<string, string>()): OfflineStorageLike {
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
