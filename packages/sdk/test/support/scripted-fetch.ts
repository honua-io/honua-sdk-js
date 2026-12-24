import { vi } from "vitest";
import { type RecordedRequest, type Step, UNEXPECTED_REQUEST } from "./scripted-steps.js";

export interface ScriptedFetch {
  readonly fetch: typeof globalThis.fetch;
  readonly requests: RecordedRequest[];
  /** How many replies the client has, whole or in part. */
  readonly replyCount: number;
}

const encoder = new TextEncoder();

const FIRST_HALF = encoder.encode('{"half":');

/** A body whose second half never comes. */
const stalledBody = (signal?: AbortSignal | null) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(FIRST_HALF);
      signal?.addEventListener("abort", () => controller.error(signal.reason), { once: true });
    },
  });

/** A body whose connection drops after its first half. */
const droppedBody = () =>
  new ReadableStream<Uint8Array>({
    start: (controller) => controller.enqueue(FIRST_HALF),
    pull: (controller) => controller.error(new TypeError("terminated")),
  });

const never = (signal?: AbortSignal | null) =>
  new Promise<never>((_resolve, reject) => {
    signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
  });

function replyTo(step: Step, signal?: AbortSignal | null): Response {
  if (step === "reset") throw new TypeError("fetch failed");
  if (step === "half-hang") return new Response(stalledBody(signal));
  if (step === "half-reset") return new Response(droppedBody());
  const { status = 200, headers, body = {} } = step as Exclude<Step, string>;
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return new Response(text, { status, headers: { "Content-Type": "application/json", ...headers } });
}

/**
 * Answer each request with the next step, `delayMs` after it was sent. Nothing leaves the process, so the clock of the
 * test is the only one: with fake timers a reply comes when the test moves the clock, on a slow computer too.
 */
export function scriptFetch(steps: readonly Step[], delayMs = 0): ScriptedFetch {
  const requests: RecordedRequest[] = [];
  let replyCount = 0;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const step = steps[requests.length] ?? UNEXPECTED_REQUEST;
    requests.push({ method: request.method, url: request.url, headers: Object.fromEntries(request.headers) });
    if (delayMs) await Promise.race([new Promise((resolve) => setTimeout(resolve, delayMs)), never(init?.signal)]);
    if (step === "hang") return never(init?.signal);
    const reply = replyTo(step, init?.signal);
    replyCount += 1;
    return reply;
  };
  return {
    fetch,
    requests,
    get replyCount() {
      return replyCount;
    },
  };
}

const turn = () => new Promise((resolve) => setImmediate(resolve));

/** Let everything happen that waits for no timer. The client loads some modules on their first use. */
export async function settle(): Promise<void> {
  for (let pass = 0; pass < 5; pass += 1) {
    await turn();
    await vi.dynamicImportSettled();
  }
}

/** Move the fake clock from timer to timer until the call ends. Returns how long the call took by that clock. */
export async function finish(call: { readonly settled: boolean }): Promise<number> {
  const start = performance.now();
  await settle();
  while (!call.settled && vi.getTimerCount() > 0) {
    await vi.advanceTimersToNextTimerAsync();
    await settle();
  }
  if (!call.settled) throw new Error("The call waits for something that never happens");
  return performance.now() - start;
}
