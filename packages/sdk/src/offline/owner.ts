import { absoluteAddress } from "../credential-scope.js";
import { HonuaValidationError } from "../errors.js";
import { clientTransport, sourceAccess, trimTrailingSlashes } from "../http.js";
import type { HonuaClient, HonuaSource } from "../types.js";
import type { OfflineStorageLike } from "./storage.js";

export interface OfflineDataOptions {
  /**
   * Stable ID of the signed-in user. Offline data is kept for each user and server address, and only the same user
   * sees it again. The ID is part of the storage key, so do not use a token. Use a fixed name when nobody signs in.
   */
  readonly user: string;
  readonly storageKey?: string;
  /** Defaults to `localStorage`. Pass `null` to keep the data in memory only: a reload then discards it. */
  readonly storage?: OfflineStorageLike | null;
}

/** The storage key of one user at the server of this client. */
export function ownedStorageKey(client: HonuaClient, user: string, storageKey: string): string {
  if (typeof user !== "string" || !user.trim())
    throw new HonuaValidationError("Offline data needs `user`: a stable ID of the signed-in user");
  const address = trimTrailingSlashes(absoluteAddress(clientTransport(client).baseUrl ?? "/") ?? "");
  return [storageKey, encodeURIComponent(address), encodeURIComponent(user)].join("/");
}

function requireSameClient(isSame: boolean, message: string): void {
  if (!isSame) throw new HonuaValidationError(message, { code: "honua.offline.other_client" });
}

/** Edits go out only with the sign-in of the client that they were queued for. */
export function requireOwnSource(client: HonuaClient, source: HonuaSource<any>): void {
  const access = sourceAccess(source);
  const isLocal = !access && !source.url;
  requireSameClient(
    isLocal || access?.transport === clientTransport(client),
    `Open ${source.id} with the client of this offline queue before its edits are sent`,
  );
}

const STORE_CLIENTS = new WeakMap<object, HonuaClient>();

export function withStoreClient<S extends object>(store: S, client: HonuaClient): S {
  STORE_CLIENTS.set(store, client);
  return store;
}

/** A store that the application wrote itself has no known client. */
export function requireOwnStore(client: HonuaClient, store: object | undefined): void {
  const owner = store && STORE_CLIENTS.get(store);
  requireSameClient(!owner || owner === client, "The replica store belongs to another client");
}
