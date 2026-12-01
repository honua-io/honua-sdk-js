import { HonuaAbortError, HonuaHttpError, HonuaTimeoutError } from "./errors.js";
import { sleep } from "./request-pipeline.js";
import type { VersionMomentResponse, VersionSessionOptions } from "./version-management-types.js";

const DEFAULT_TEARDOWN_ATTEMPTS = 2;
const DEFAULT_TEARDOWN_DELAY_MS = 250;
const RETRYABLE_TEARDOWN_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

export interface RetryableSessionTeardown {
  isClosed(): boolean;
  close(
    overrideStop?: () => Promise<VersionMomentResponse>,
    signal?: AbortSignal,
  ): Promise<VersionMomentResponse | undefined>;
}

/** Create an idempotent, retryable teardown controller for branch-version read/edit sessions. */
export function createRetryableTeardown(
  defaultStop: () => Promise<VersionMomentResponse>,
  options: VersionSessionOptions,
): RetryableSessionTeardown {
  const maxAttempts = positiveLimit(options.maxTeardownAttempts ?? DEFAULT_TEARDOWN_ATTEMPTS, "maxTeardownAttempts");
  const retryDelayMs = nonNegativeLimit(
    options.teardownRetryDelayMs ?? DEFAULT_TEARDOWN_DELAY_MS,
    "teardownRetryDelayMs",
  );
  let closed = false;
  let inFlight: Promise<VersionMomentResponse | undefined> | undefined;

  async function executeStop(
    stopFn: () => Promise<VersionMomentResponse>,
    signal?: AbortSignal,
  ): Promise<VersionMomentResponse> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const outcome = await tryStopOnce(stopFn);
      if (outcome.ok) return outcome.value;
      lastError = outcome.error;
      if (attempt >= maxAttempts || !isRetryableTeardownError(outcome.error)) throw outcome.error;
      await sleep(retryDelayMs * attempt, signal);
    }
    throw lastError;
  }

  return {
    isClosed: () => closed,
    async close(
      overrideStop?: () => Promise<VersionMomentResponse>,
      signal?: AbortSignal,
    ): Promise<VersionMomentResponse | undefined> {
      if (closed) return undefined;
      if (inFlight) return inFlight;
      inFlight = executeStop(overrideStop ?? defaultStop, signal)
        .then((result) => {
          closed = true;
          return result;
        })
        .finally(() => {
          inFlight = undefined;
        });
      return inFlight;
    },
  };
}

async function tryStopOnce(
  stopFn: () => Promise<VersionMomentResponse>,
): Promise<
  { readonly ok: true; readonly value: VersionMomentResponse } | { readonly ok: false; readonly error: unknown }
> {
  try {
    return { ok: true, value: await stopFn() };
  } catch (error) {
    return { ok: false, error };
  }
}

function isRetryableTeardownError(error: unknown): boolean {
  if (error instanceof HonuaAbortError) return false;
  if (error instanceof HonuaTimeoutError) return true;
  if (error instanceof HonuaHttpError) return RETRYABLE_TEARDOWN_STATUSES.has(error.statusCode);
  return error instanceof Error && error.name === "HonuaNetworkError";
}

function positiveLimit(value: number, fieldName: string): number {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${fieldName} must be a positive finite number.`);
  return Math.floor(value);
}

function nonNegativeLimit(value: number, fieldName: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${fieldName} must be a non-negative finite number.`);
  }
  return Math.floor(value);
}
