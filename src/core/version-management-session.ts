import { nonNegativeFiniteLimit, positiveFiniteLimit } from "./client-validation.js";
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

interface TeardownRetryPolicy {
  readonly maxAttempts: number;
  readonly retryDelayMs: number;
}

/** Create an idempotent, retryable teardown controller for branch-version read/edit sessions. */
export function createRetryableTeardown(
  defaultStop: () => Promise<VersionMomentResponse>,
  options: VersionSessionOptions,
): RetryableSessionTeardown {
  const policy: TeardownRetryPolicy = {
    maxAttempts: positiveFiniteLimit(options.maxTeardownAttempts ?? DEFAULT_TEARDOWN_ATTEMPTS, "maxTeardownAttempts"),
    retryDelayMs: nonNegativeFiniteLimit(
      options.teardownRetryDelayMs ?? DEFAULT_TEARDOWN_DELAY_MS,
      "teardownRetryDelayMs",
    ),
  };
  let closed = false;
  let inFlight: Promise<VersionMomentResponse | undefined> | undefined;

  return {
    isClosed: () => closed,
    close(overrideStop, signal) {
      if (closed) return Promise.resolve(undefined);
      if (inFlight) return inFlight;
      inFlight = executeStopWithRetries(overrideStop ?? defaultStop, policy, signal)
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

async function executeStopWithRetries(
  stopFn: () => Promise<VersionMomentResponse>,
  policy: TeardownRetryPolicy,
  signal?: AbortSignal,
): Promise<VersionMomentResponse> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= policy.maxAttempts; attempt++) {
    const outcome = await tryStopOnce(stopFn);
    if (outcome.ok) return outcome.value;
    lastError = outcome.error;
    if (attempt >= policy.maxAttempts || !isRetryableTeardownError(outcome.error)) throw outcome.error;
    await sleep(policy.retryDelayMs * attempt, signal);
  }
  throw lastError;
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
