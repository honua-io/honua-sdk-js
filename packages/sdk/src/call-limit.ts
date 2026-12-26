import { HonuaAbortError, HonuaTimeoutError } from "./errors.js";
import type { RequestContext } from "./server-reply.js";

/** Ends a call when its caller cancels it or its time is up, whatever the call is waiting for. */
export interface CallLimit {
  readonly signal: AbortSignal;
  remainingMs(): number;
  race<T>(work: Promise<T>): Promise<T>;
  /** Like `race`, but a reader that was cut off may first say what it knows about the reply. */
  raceReader<T>(work: Promise<T>): Promise<T>;
  wait(ms: number): Promise<void>;
  /** Stop the clock. A reply that is still being read stays connected to the caller's signal. */
  release(reading: boolean): void;
}

const MAX_TIMEOUT_MS = 2_147_483_647;

export function limitCall(timeoutMs: number, caller: AbortSignal | undefined, sent: RequestContext): CallLimit {
  const controller = new AbortController();
  const hasTimer = timeoutMs > 0 && timeoutMs <= MAX_TIMEOUT_MS;
  const endsAt = timeoutMs > 0 && Number.isFinite(timeoutMs) ? performance.now() + timeoutMs : Number.POSITIVE_INFINITY;
  let stop!: (error: Error) => void;
  const stopped = new Promise<never>((_resolve, reject) => {
    stop = (error) => {
      reject(error);
      controller.abort(error);
    };
  });
  stopped.catch(() => {});
  const timer = hasTimer ? setTimeout(() => stop(new HonuaTimeoutError(timeoutMs, sent)), timeoutMs) : undefined;
  const cancel = () => stop(new HonuaAbortError(undefined, { ...sent, cause: caller?.reason }));
  if (caller?.aborted) cancel();
  else caller?.addEventListener("abort", cancel, { once: true });
  const race = <T>(work: Promise<T>) => Promise.race([stopped, work]);
  const afterReader = () =>
    stopped.catch((error) => new Promise<never>((_resolve, reject) => setTimeout(() => reject(error))));
  return {
    signal: controller.signal,
    remainingMs: () => endsAt - performance.now(),
    race,
    raceReader: (work) => Promise.race([work, afterReader()]),
    async wait(ms) {
      let waiting: ReturnType<typeof setTimeout> | undefined;
      const elapsed = new Promise<void>((resolve) => {
        waiting = setTimeout(resolve, ms);
      });
      await race(elapsed).finally(() => clearTimeout(waiting));
    },
    release(reading) {
      clearTimeout(timer);
      if (!reading) caller?.removeEventListener("abort", cancel);
    },
  };
}
