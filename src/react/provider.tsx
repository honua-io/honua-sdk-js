/**
 * {@link HonuaProvider} — the root of every `@honua/react` tree. Publishes an
 * active {@link HonuaClient} plus a per-provider {@link HonuaQueryCache} to the
 * hooks and map components below it.
 *
 * @module
 */

import { type ReactNode, useMemo, useRef } from "react";

import type { HonuaClient } from "../core/client.js";
import type { HonuaKernel } from "../kernel/index.js";
import { HonuaContext, type HonuaContextValue } from "./context.js";
import { HonuaQueryCache } from "./query-cache.js";

interface HonuaProviderBaseProps {
  /**
   * Optional externally-owned query cache. Supply one to share cached results
   * across providers or to pre-seed a cache in tests; omit to let the provider
   * own a fresh, session-scoped cache.
   */
  cache?: HonuaQueryCache;
  children?: ReactNode;
}

/** Props for {@link HonuaProvider}. Provide `honua` (from `createHonua()`), `client`, or both. */
export type HonuaProviderProps =
  | (HonuaProviderBaseProps & {
      /** The client every descendant client-bound hook queries through. */
      client: HonuaClient;
      /** Optional kernel instance for `useHonuaConnection()` and `useHonuaSource()`. */
      honua?: HonuaKernel;
    })
  | (HonuaProviderBaseProps & {
      /** The kernel instance returned by `createHonua()`. */
      honua: HonuaKernel;
      /** Optional client instance for legacy client-bound hooks. */
      client?: HonuaClient;
    });

/**
 * Wrap an application (or subtree) to make a {@link HonuaKernel} and/or
 * {@link HonuaClient} available to `@honua/sdk-js/react` hooks and components.
 */
export function HonuaProvider({ client, honua, cache, children }: HonuaProviderProps): ReactNode {
  // Own a stable cache for the provider's lifetime unless the caller supplies
  // one. `useRef` keeps the same instance across re-renders and StrictMode's
  // double-invoke of render.
  const ownedCacheRef = useRef<HonuaQueryCache | null>(null);
  if (ownedCacheRef.current === null) {
    ownedCacheRef.current = new HonuaQueryCache();
  }
  const activeCache = cache ?? ownedCacheRef.current;

  const value = useMemo<HonuaContextValue>(
    () => ({
      ...(client !== undefined ? { client } : {}),
      ...(honua !== undefined ? { honua } : {}),
      cache: activeCache,
    }),
    [client, honua, activeCache],
  );

  return <HonuaContext.Provider value={value}>{children}</HonuaContext.Provider>;
}
