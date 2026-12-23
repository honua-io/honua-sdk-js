import { HonuaTimeoutError, HonuaValidationError } from "./errors.js";
import type { HonuaMapLike, MountOptions } from "./types.js";

const DEFAULT_TIMEOUT_MS = 30_000;

/**
 * Settle once sources can be added to the map. A map reports the failure of a tile and of its style the same way, but
 * only a failure before the style is ready means that the basemap cannot be used.
 */
export function basemapReady(
  map: HonuaMapLike,
  { signal, basemapTimeoutMs = DEFAULT_TIMEOUT_MS }: Pick<MountOptions, "signal" | "basemapTimeoutMs">,
): Promise<void> {
  if (signal?.aborted) return Promise.reject(new HonuaValidationError("Map mount aborted"));
  const isReady = map.loaded?.() || map.isStyleLoaded?.() || typeof map.on !== "function";
  if (isReady) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const listeners = {
      load: () => settle(resolve),
      "style.load": () => settle(resolve),
      error: (event: { readonly error?: Error } | undefined) =>
        settle(() =>
          reject(
            new HonuaValidationError(`The basemap could not be loaded: ${event?.error?.message ?? "unknown error"}`, {
              cause: event?.error,
            }),
          ),
        ),
    };
    const onAbort = () => settle(() => reject(new HonuaValidationError("Map mount aborted")));
    const timer = setTimeout(() => settle(() => reject(new HonuaTimeoutError(basemapTimeoutMs))), basemapTimeoutMs);
    function settle(finish: () => void): void {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      for (const [event, listener] of Object.entries(listeners)) map.off?.(event, listener);
      finish();
    }
    signal?.addEventListener("abort", onAbort, { once: true });
    for (const [event, listener] of Object.entries(listeners)) map.on?.(event, listener);
  });
}
