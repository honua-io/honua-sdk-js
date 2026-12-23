import {
  HonuaCapabilityNotSupportedError,
  HonuaError,
  HonuaHttpError,
  HonuaNetworkError,
  HonuaValidationError,
} from "./errors.js";
import type { HttpTransport } from "./http.js";
import { type RequestContext, parseBody, rejectFailure } from "./server-reply.js";
import { type StreamChange, type StreamMessage, createMessageReader } from "./stream-messages.js";
import type { StreamOptions, StreamStateChange } from "./types.js";

export interface StreamTarget {
  readonly url: string;
  readonly transport: HttpTransport;
  readonly options: StreamOptions;
  readonly signal: AbortSignal;
  /** Where a new connection resumes. */
  readonly cursor: () => string | undefined;
  readonly receive: (change: StreamChange) => void;
  readonly setState: (change: StreamStateChange) => void;
}

/** What one connection hears. */
interface Listener {
  readonly opened: () => void;
  readonly message: (message: StreamMessage) => void;
  readonly retryAfter: (delayMs: number) => void;
}

const LONGEST_WAIT_MS = 30_000;
const LONGEST_TIMER_MS = 2 ** 31 - 1;

/** Resolves after the delay, or at once when the signal aborts. */
function pause(delayMs: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, delayMs);
    signal.addEventListener("abort", finish, { once: true });
    if (signal.aborted) finish();
  });
}

/** Read the blocks of an event stream. An unfinished block at the end was never sent whole. */
async function readBlocks(body: ReadableStream<Uint8Array>, signal: AbortSignal, onBlock: (block: string) => void) {
  const reader = body.getReader();
  const cancel = () => void reader.cancel().catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });
  const decoder = new TextDecoder();
  let text = "";
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) return;
      const blocks = (text + decoder.decode(value, { stream: true })).split(/\r?\n\r?\n/);
      text = blocks.pop() ?? "";
      for (const block of blocks) if (!signal.aborted) onBlock(block);
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
  }
}

function readBlock(block: string, listener: Listener): void {
  const fields: Record<string, string> = {};
  for (const line of block.split(/\r?\n/)) {
    const [, name, value] = /^(\w+): ?([\s\S]*)$/.exec(line) ?? [];
    if (name === "data" && fields.data !== undefined) fields.data += `\n${value}`;
    else if (name) fields[name] = value;
  }
  if (/^\d+$/.test(fields.retry)) listener.retryAfter(Number(fields.retry));
  if (fields.data) listener.message({ type: fields.event, data: fields.data, id: fields.id });
}

async function refuseOtherReply(response: Response, request: RequestContext): Promise<void> {
  const type = response.headers.get("content-type") ?? "";
  if (/^text\/event-stream/i.test(type)) return;
  await rejectFailure(parseBody(await response.text()), request);
  throw new HonuaValidationError(`Expected an event stream and received "${type}"`);
}

async function listenToEvents({ url, transport, options, signal, cursor }: StreamTarget, listener: Listener) {
  const resumeFrom = cursor();
  const headers = {
    Accept: "text/event-stream",
    ...options.headers,
    ...(resumeFrom && { "Last-Event-ID": resumeFrom }),
  };
  await transport.request(url, { headers, signal, timeoutMs: 0, retries: 0 }, async (response, request) => {
    await refuseOtherReply(response, request);
    listener.opened();
    if (response.body) await readBlocks(response.body, signal, (block) => readBlock(block, listener));
  });
}

function listenToSocket({ url, signal, cursor }: StreamTarget, listener: Listener): Promise<void> {
  signal.throwIfAborted();
  if (typeof WebSocket === "undefined") throw new HonuaCapabilityNotSupportedError("websocket", "stream");
  const address = new URL(url);
  address.protocol = address.protocol.replace("http", "ws");
  const resumeFrom = cursor();
  if (resumeFrom) address.searchParams.set("cursor", resumeFrom);
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(address);
    const disconnect = () => socket.close();
    signal.addEventListener("abort", disconnect, { once: true });
    const fail = (reason: string) => reject(new HonuaNetworkError(reason, { url }));
    let hasFailed = false;
    const hear = (action: () => void) => {
      if (signal.aborted || hasFailed) return;
      try {
        action();
      } catch (error) {
        hasFailed = true;
        reject(error);
        socket.close();
      }
    };
    socket.addEventListener("open", () => hear(listener.opened));
    socket.addEventListener("message", ({ data }) => hear(() => listener.message({ data: String(data) })));
    socket.addEventListener("error", () => fail("WebSocket stream error"));
    socket.addEventListener("close", ({ code, wasClean }) => {
      signal.removeEventListener("abort", disconnect);
      if (wasClean) resolve();
      else fail(`WebSocket stream closed with code ${code}`);
    });
  });
}

function explain(cause: unknown): HonuaError {
  if (cause instanceof HonuaHttpError) {
    const { type } = (cause.body ?? {}) as { readonly type?: unknown };
    if (type !== "honua:capability-experimental-disabled") return cause;
    return new HonuaError(`Streaming is turned off on this server. ${cause.message}`, {
      cause,
      kind: "capability",
      code: "honua.stream.disabled",
      status: cause.status,
    });
  }
  return cause instanceof HonuaError ? cause : new HonuaNetworkError(String(cause), { cause });
}

/** A refusal stays a refusal. A lost connection and a struggling server can recover. */
const canRecover = ({ retryable, status = 0 }: HonuaError): boolean => retryable || status >= 500;

/** Follow the stream over as many connections as it takes. Rejects with the error that ended it. */
export async function followStream(target: StreamTarget): Promise<void> {
  const { url, options, signal, setState } = target;
  const { reconnect = true, reconnectBaseMs = 500, maxReconnectAttempts = 10 } = options;
  const isSocket = options.transport === "websocket" || (options.transport !== "sse" && /^wss?:/i.test(url));
  let attempt = 0;
  let serverDelayMs = 0;
  /** What a handler of the app threw. A new connection would not help. */
  let handlerFailure: { readonly cause: unknown } | undefined;
  const deliver = (action: () => void) => {
    try {
      action();
    } catch (cause) {
      handlerFailure = { cause };
      throw cause;
    }
  };

  const connect = () => {
    const read = createMessageReader();
    return (isSocket ? listenToSocket : listenToEvents)(target, {
      opened: () => deliver(() => setState({ state: "live" })),
      message: (message) => {
        const change = read(message);
        if (!change) return;
        attempt = 0;
        if (change !== "alive") deliver(() => target.receive(change));
      },
      retryAfter: (delayMs) => {
        serverDelayMs = delayMs;
      },
    });
  };

  while (!signal.aborted) {
    setState({ state: "connecting" });
    let error: HonuaError | undefined;
    try {
      await connect();
    } catch (cause) {
      if (handlerFailure) throw handlerFailure.cause;
      error = explain(cause);
    }
    if (signal.aborted) return;
    if (!reconnect && !error) return;
    if (!reconnect || attempt >= maxReconnectAttempts || (error && !canRecover(error)))
      throw error ?? new HonuaNetworkError("The server closed the stream again and again", { url });
    const backoffMs = Math.min(LONGEST_WAIT_MS, reconnectBaseMs * 2 ** attempt);
    const delayMs = Math.min(LONGEST_TIMER_MS, Math.max(backoffMs, serverDelayMs, error?.retryAfterMs ?? 0));
    attempt += 1;
    setState({ state: "retrying", attempt, delayMs, error });
    await pause(delayMs, signal);
  }
}
