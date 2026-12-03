import type { HonuaErrorOptions } from "./error-envelope.js";
import { HonuaAbortError } from "./errors.js";

/** Narrow any value to a non-null, non-array object record. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Narrow any value to a plain object record (`Object.prototype` or `null` prototype). */
export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** Throw {@link HonuaAbortError} immediately when `signal` is already aborted. */
export function throwIfAborted(signal: AbortSignal | undefined, message?: string, options?: HonuaErrorOptions): void {
  if (!signal?.aborted) return;
  throw message !== undefined || options !== undefined ? new HonuaAbortError(message, options) : new HonuaAbortError();
}

/** Throw {@link HonuaAbortError} with discovery context when `signal` is already aborted. */
export function throwIfDiscoveryAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw new HonuaAbortError("Connection discovery was aborted.", { cause: signal.reason });
  }
}
