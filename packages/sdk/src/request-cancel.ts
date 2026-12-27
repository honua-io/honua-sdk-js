import { HonuaAbortError, HonuaError } from "./errors.js";

/** Another request would get the same answer, so the server does not have what was asked for. */
export const isRefusal = (error: unknown): boolean =>
  error instanceof HonuaError && Boolean(error.status) && !error.retryable;

/** Wait for work that others wait for too, until this caller cancels. */
export function untilCancelled<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  return new Promise((resolve, reject) => {
    const cancel = () => reject(new HonuaAbortError(undefined, { cause: signal.reason }));
    if (signal.aborted) cancel();
    signal.addEventListener("abort", cancel, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", cancel));
  });
}
