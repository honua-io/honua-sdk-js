/**
 * Kernel-first React hooks over `<HonuaProvider honua={honua}>`:
 * {@link useHonuaKernel}, {@link useHonuaConnection}, and {@link useHonuaSource}.
 *
 * StrictMode-safe, AbortController-wired, and SSR-safe (no DOM access at
 * module scope).
 *
 * @module
 */
import { useContext, useDebugValue, useEffect, useMemo, useRef, useState } from "react";

import type { Source, SourceId } from "../contract/types.js";
import type {
  ConnectLocator,
  ConnectionInspection,
  HonuaKernel,
  HonuaKernelConnectOptions,
  HonuaKernelConnection,
} from "../kernel/index.js";
import { HonuaContext } from "./context.js";
import { stableQueryHash } from "./query-cache.js";

/** Access the {@link HonuaKernel} published by `<HonuaProvider honua={...}>`. */
export function useHonuaKernel(): HonuaKernel {
  const value = useContext(HonuaContext);
  if (value === null) {
    throw new Error("useHonuaKernel must be used within a <HonuaProvider honua={...}>.");
  }
  if (!value.honua) {
    throw new Error("useHonuaKernel requires <HonuaProvider honua={...}>.");
  }
  return value.honua;
}

/** Options for {@link useHonuaConnection}. */
export interface UseHonuaConnectionOptions extends Omit<HonuaKernelConnectOptions, "signal"> {
  /** When `false`, does not connect and disposes any active connection. Default `true`. */
  readonly enabled?: boolean;
}

/** Snapshot returned by {@link useHonuaConnection}. */
export interface UseHonuaConnectionResult<T = Record<string, unknown>> {
  readonly connection: HonuaKernelConnection<T> | null;
  readonly inspection: ConnectionInspection | null;
  readonly loading: boolean;
  readonly error: unknown;
}

function locatorSignature(locator: string | URL | ConnectLocator | null | undefined): string {
  if (locator == null) return "";
  if (typeof locator === "string") return locator;
  if (locator instanceof URL) return locator.toString();
  return stableQueryHash({ ...locator, url: locator.url instanceof URL ? locator.url.toString() : locator.url });
}

const REF_IDS = new WeakMap<object, number>();
let nextRefId = 1;

function refToken(value: object): string {
  let id = REF_IDS.get(value);
  if (id === undefined) {
    id = nextRefId++;
    REF_IDS.set(value, id);
  }
  return `@ref:${id}`;
}

function normalizeForSignature(value: unknown, seen: WeakSet<object>): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "function") return refToken(value);
  if (typeof value !== "object") return value;
  if (seen.has(value)) return refToken(value);
  if (Array.isArray(value)) {
    seen.add(value);
    return value.map((item) => normalizeForSignature(item, seen));
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return refToken(value);
  seen.add(value);
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>)) {
    out[key] = normalizeForSignature((value as Record<string, unknown>)[key], seen);
  }
  return out;
}

function optionsSignature(options: UseHonuaConnectionOptions | undefined): string {
  if (!options) return "";
  return stableQueryHash(normalizeForSignature(options, new WeakSet<object>()));
}

interface ConnectionEffectParams<T> {
  readonly honua: HonuaKernel;
  readonly locator: string | URL | ConnectLocator;
  readonly options: UseHonuaConnectionOptions | undefined;
  readonly setState: (next: UseHonuaConnectionResult<T>) => void;
}

function startConnectionEffect<T>(params: ConnectionEffectParams<T>): () => void {
  const { honua, locator, options, setState } = params;
  const controller = new AbortController();
  let owned: HonuaKernelConnection<T> | undefined;
  setState({ connection: null, inspection: null, loading: true, error: null });
  void connectAndInspect<T>(honua, locator, { options, signal: controller.signal })
    .then((result) => {
      owned = result.connection;
      if (controller.signal.aborted) {
        void result.connection.dispose().catch(() => undefined);
        return;
      }
      setState({ connection: result.connection, inspection: result.inspection, loading: false, error: null });
    })
    .catch((error: unknown) => {
      if (!controller.signal.aborted) {
        setState({ connection: null, inspection: null, loading: false, error });
      }
    });
  return () => {
    controller.abort();
    if (owned) void owned.dispose().catch(() => undefined);
  };
}

/**
 * Connect and inspect a source through the `<HonuaProvider honua={...}>` kernel.
 * Disposes the connection automatically on unmount or locator change.
 */
export function useHonuaConnection<T = Record<string, unknown>>(
  locator: string | URL | ConnectLocator | null | undefined,
  options?: UseHonuaConnectionOptions,
): UseHonuaConnectionResult<T> {
  const honua = useHonuaKernel();
  const enabled = options?.enabled !== false && locator != null;
  const locKey = locatorSignature(locator);
  const optKey = optionsSignature(options);
  const latestLocator = useRef(locator);
  const latestOptions = useRef(options);
  latestLocator.current = locator;
  latestOptions.current = options;

  const [state, setState] = useState<UseHonuaConnectionResult<T>>({
    connection: null,
    inspection: null,
    loading: enabled,
    error: null,
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: locKey and optKey track value and reference-identity changes across all options.
  useEffect(() => {
    const activeLocator = latestLocator.current;
    if (!enabled || activeLocator == null) {
      setState({ connection: null, inspection: null, loading: false, error: null });
      return;
    }
    return startConnectionEffect({ honua, locator: activeLocator, options: latestOptions.current, setState });
  }, [honua, enabled, locKey, optKey]);

  useDebugValue(state.inspection?.id ?? locKey);
  return state;
}

async function connectAndInspect<T>(
  honua: HonuaKernel,
  locator: string | URL | ConnectLocator,
  input: { readonly options: UseHonuaConnectionOptions | undefined; readonly signal: AbortSignal },
): Promise<{ readonly connection: HonuaKernelConnection<T>; readonly inspection: ConnectionInspection }> {
  const { enabled: _enabled, ...connectOptions } = input.options ?? {};
  void _enabled;
  const connection = await honua.connect<T>(locator, { ...connectOptions, signal: input.signal });
  try {
    const inspection = await connection.inspect({ signal: input.signal });
    return { connection, inspection };
  } catch (error) {
    await connection.dispose().catch(() => undefined);
    throw error;
  }
}

/** Options for {@link useHonuaSource}. */
export interface UseHonuaSourceOptions extends UseHonuaConnectionOptions {
  /** Explicit source ID within the discovered connection. Defaults to the connection's default or first source. */
  readonly sourceId?: SourceId;
}

/** Snapshot returned by {@link useHonuaSource}. */
export interface UseHonuaSourceResult<T = Record<string, unknown>> extends UseHonuaConnectionResult<T> {
  readonly source: Source<T> | null;
  readonly sourceId: SourceId | undefined;
}

function resolveHookSource<T>(
  connection: HonuaKernelConnection<T>,
  inspection: ConnectionInspection,
  requestedSourceId: SourceId | undefined,
): { readonly source: Source<T>; readonly sourceId: SourceId } {
  if (requestedSourceId !== undefined) {
    return { source: connection.source<T>(requestedSourceId), sourceId: requestedSourceId };
  }
  try {
    const source = connection.source<T>();
    return { source, sourceId: source.descriptor.id };
  } catch {
    const fallbackId = inspection.sources[0]?.descriptor.id;
    if (!fallbackId) {
      throw new Error("The endpoint advertised no queryable source.");
    }
    return { source: connection.source<T>(fallbackId), sourceId: fallbackId };
  }
}

/**
 * Connect through `<HonuaProvider honua={...}>` and resolve a typed {@link Source}
 * ready for queries, `<HonuaSourceLayer>`, or `useMountedSource`.
 */
export function useHonuaSource<T = Record<string, unknown>>(
  locator: string | URL | ConnectLocator | null | undefined,
  options?: UseHonuaSourceOptions,
): UseHonuaSourceResult<T> {
  const conn = useHonuaConnection<T>(locator, options);
  const requestedSourceId = options?.sourceId;

  const resolved = useMemo<{
    readonly source: Source<T> | null;
    readonly sourceId: SourceId | undefined;
    readonly error: unknown;
  }>(() => {
    if (!conn.connection || !conn.inspection) {
      return { source: null, sourceId: requestedSourceId, error: conn.error };
    }
    try {
      const { source, sourceId } = resolveHookSource(conn.connection, conn.inspection, requestedSourceId);
      return { source, sourceId, error: null };
    } catch (error) {
      return { source: null, sourceId: requestedSourceId, error };
    }
  }, [conn.connection, conn.inspection, conn.error, requestedSourceId]);

  useDebugValue(resolved.sourceId ?? "unmounted");
  return {
    connection: conn.connection,
    inspection: conn.inspection,
    loading: conn.loading,
    error: conn.error ?? resolved.error,
    source: resolved.source,
    sourceId: resolved.sourceId,
  };
}
