// Bounded retry for `gh` calls made by the CI evidence collectors
// (scripts/ci-shadow-parity.mjs, scripts/ci-timing-baseline.mjs).
//
// A collector makes 60+ `gh api` calls per run, and GitHub answers one of them
// with a 502/503/504 often enough to turn a scheduled run red. Only those
// server-side failures are retried. A 404, an auth failure or a bad --jq
// expression is the caller's fault and fails on the first attempt.

import { execFileSync } from "node:child_process";

export const GH_RETRY_ATTEMPTS = 4;
export const GH_RETRY_BASE_DELAY_MS = 2_000;

const TRANSIENT_STATUSES = new Set(["502", "503", "504"]);
const HTTP_STATUS_PATTERN = /\(HTTP (\d{3})\)|\bHTTP (\d{3})\b/;
const TRANSIENT_TEXT_PATTERN = /\bServer Error\b|\bBad Gateway\b|\bService Unavailable\b|\bGateway Time-?out\b/i;
const SLEEP_CELL = new Int32Array(new SharedArrayBuffer(4));

/**
 * True when a failed `gh` call reports a GitHub-side 502/503/504. Only gh's
 * stderr is read (the error message also holds the command line, whose --jq or
 * URL could contain the same words). A stated HTTP status decides; without
 * one, GitHub's gateway wording does.
 */
export function isTransientGhError(error) {
  const stderr = error?.stderr == null ? "" : String(error.stderr);
  const status = HTTP_STATUS_PATTERN.exec(stderr);
  if (status) return TRANSIENT_STATUSES.has(status[1] ?? status[2]);
  return TRANSIENT_TEXT_PATTERN.test(stderr);
}

function sleepSync(ms) {
  Atomics.wait(SLEEP_CELL, 0, 0, ms);
}

const GH_MAX_BUFFER_BYTES = 32 * 1024 * 1024;
const GH_TIMEOUT_MS = 300_000;

function execGh(args) {
  return execFileSync("gh", args, { encoding: "utf8", maxBuffer: GH_MAX_BUFFER_BYTES, timeout: GH_TIMEOUT_MS });
}

/**
 * Returns a synchronous `gh(args)` that retries GitHub 5xx failures with
 * exponential backoff (base, 2x base, 4x base) and rethrows the last error once
 * the attempts are spent. Any other failure is rethrown immediately.
 */
export function createGh({
  exec = execGh,
  sleep = sleepSync,
  attempts = GH_RETRY_ATTEMPTS,
  baseDelayMs = GH_RETRY_BASE_DELAY_MS,
  log = (line) => process.stderr.write(`${line}\n`),
} = {}) {
  function attemptOnce(args, attempt) {
    try {
      return { output: exec(args) };
    } catch (error) {
      if (attempt >= attempts || !isTransientGhError(error)) throw error;
      return { retry: true };
    }
  }

  return function gh(args) {
    for (let attempt = 1; ; attempt += 1) {
      const result = attemptOnce(args, attempt);
      if (!result.retry) return result.output;
      const delay = baseDelayMs * 2 ** (attempt - 1);
      log(`gh ${args.join(" ")}: transient GitHub error (attempt ${attempt}/${attempts}), retrying in ${delay} ms`);
      sleep(delay);
    }
  };
}
