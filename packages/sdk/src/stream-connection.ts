import {
  HonuaCapabilityNotSupportedError,
  HonuaError,
  HonuaHttpError,
  HonuaNetworkError,
  HonuaValidationError,
} from "./errors.js";
import type { HttpTransport } from "./http.js";
import { serverError } from "./server-error.js";
import { secretsIn } from "./server-redaction.js";
import { type RequestContext, parseBody, readReplyText, rejectFailure, requireReplySize } from "./server-reply.js";
import { type StreamChange, type StreamMessage, createMessageReader } from "./stream-messages.js";
import type { StreamOptions, StreamStateChange } from "./types.js";

export interface StreamTarget {
  readonly url: string;
  readonly transport: HttpTransport;
  readonly options: StreamOptions;
  readonly signal: AbortSignal;
  /** Where a new connection resumes. */
  readonly cursor: () => string | undefined;
  readonly moveCursor: (cursor: string | undefined) => void;
  readonly receive: (change: StreamChange) => void;
  readonly setState: (change: StreamStateChange) => void;
}

/** What one connection hears. */
interface Listener {
  /** Anything arrived, even a part of a message. */
  readonly heard: () => void;
  readonly opened: () => void;
  readonly message: (message: StreamMessage, secrets?: readonly string[]) => void;
  readonly retryAfter: (delayMs: number) => void;
  /** The server passed changes that it did not send. */
  readonly passed: (cursor: string | undefined) => void;
}

/** How a WebSocket says that a sign-in ended. It has no HTTP status to say so. */
const POLICY_VIOLATION = 1008;
const SIGN_IN_ENDED = "The server ended the sign-in of the stream";
const LONGEST_WAIT_MS = 30_000;
const LONGEST_SILENCE_MS = 90_000;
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

interface SilenceWatch {
  /** Aborts, with the error to report, once nothing arrived for too long. */
  readonly signal: AbortSignal;
  readonly heard: () => void;
  readonly end: () => void;
}

/** A connection can die without a word to either side, so only the lack of messages tells. */
function watchSilence({ url, options: { idleTimeoutMs = LONGEST_SILENCE_MS } }: StreamTarget): SilenceWatch {
  const silent = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const end = () => clearTimeout(timer);
  const giveUp = () =>
    silent.abort(new HonuaNetworkError(`The stream sent nothing for ${idleTimeoutMs} milliseconds`, { url }));
  const heard = () => {
    end();
    if (idleTimeoutMs > 0 && !silent.signal.aborted)
      timer = setTimeout(giveUp, Math.min(LONGEST_TIMER_MS, idleTimeoutMs));
  };
  heard();
  return { signal: silent.signal, heard, end };
}

interface OpenedEvents {
  readonly body: ReadableStream<Uint8Array>;
  readonly signal: AbortSignal;
  readonly request: RequestContext;
  /** Anything arrived, even a part of a block. */
  readonly heard: () => void;
}

/** Read the blocks of an event stream. An unfinished block at the end was never sent whole. */
async function readBlocks({ body, signal, request, heard }: OpenedEvents, onBlock: (block: string) => void) {
  const reader = body.getReader();
  const cancel = () => void reader.cancel().catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });
  const decoder = new TextDecoder();
  let text = "";
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) return;
      heard();
      const blocks = (text + decoder.decode(value, { stream: true })).split(/\r?\n\r?\n/);
      text = blocks.pop() ?? "";
      requireReplySize(text.length, request);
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
  else if (fields.id !== undefined) listener.passed(fields.id || undefined);
}

async function refuseOtherReply(response: Response, request: RequestContext): Promise<void> {
  const type = response.headers.get("content-type") ?? "";
  if (/^text\/event-stream/i.test(type)) return;
  await rejectFailure(parseBody(await readReplyText(response, request)), request);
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
    const secrets = secretsIn(request.sentHeaders);
    const events: Listener = { ...listener, message: (message) => listener.message(message, secrets) };
    const { body } = response;
    if (body) await readBlocks({ body, signal, request, heard: listener.heard }, (block) => readBlock(block, events));
  });
}

/** A WebSocket carries no headers, and an address with a credential in it ends up in logs. */
function socketAddress({ url, transport, options }: StreamTarget): URL {
  const address = new URL(url);
  address.protocol = address.protocol.replace("ws", "http");
  if (transport.identifiesCaller(address.href, options.headers))
    throw new HonuaCapabilityNotSupportedError('sign-in (use the stream transport "sse")', "websocket");
  address.protocol = address.protocol.replace("http", "ws");
  return address;
}

function openSocket(target: StreamTarget): WebSocket {
  if (typeof WebSocket === "undefined") throw new HonuaCapabilityNotSupportedError("websocket", "stream");
  const address = socketAddress(target);
  const resumeFrom = target.cursor();
  if (resumeFrom) address.searchParams.set("cursor", resumeFrom);
  return new WebSocket(address);
}

function closeQuietly(socket: WebSocket): void {
  try {
    socket.close();
  } catch {
    // Ignore close failures while tearing down an already broken socket.
  }
}

function listenToSocket(target: StreamTarget, listener: Listener): Promise<void> {
  const { url, signal } = target;
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const socket = openSocket(target);
    const disconnect = () => {
      reject(signal.reason);
      closeQuietly(socket);
    };
    signal.addEventListener("abort", disconnect, { once: true });
    let hasFailed = false;
    const fail = (error: unknown) => {
      hasFailed = true;
      signal.removeEventListener("abort", disconnect);
      reject(error);
      closeQuietly(socket);
    };
    const hear = (action: () => void) => {
      if (signal.aborted || hasFailed) return;
      listener.heard();
      try {
        action();
      } catch (error) {
        fail(error);
      }
    };
    socket.addEventListener("open", () => hear(listener.opened));
    socket.addEventListener("message", ({ data }) => hear(() => listener.message({ data: String(data) })));
    socket.addEventListener("error", () => fail(new HonuaNetworkError("WebSocket stream error", { url })));
    socket.addEventListener("close", ({ code, wasClean }) => {
      signal.removeEventListener("abort", disconnect);
      if (code === POLICY_VIOLATION) fail(serverError({ status: 401, body: SIGN_IN_ENDED }, { url }));
      else if (wasClean) resolve();
      else fail(new HonuaNetworkError(`WebSocket stream closed with code ${code}`, { url }));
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

interface Progress {
  /** Connections in a row that brought no event. */
  attempt: number;
  serverDelayMs: number;
  /** What a handler of the app threw. A new connection would not help. */
  handlerFailure?: { readonly cause: unknown };
}

/** One connection, from its request to its end. */
async function connect(target: StreamTarget, progress: Progress): Promise<void> {
  const silence = watchSilence(target);
  const signal = AbortSignal.any([target.signal, silence.signal]);
  try {
    await listen({ ...target, signal }, progress, silence.heard);
  } catch (error) {
    silence.signal.throwIfAborted();
    throw error;
  } finally {
    silence.end();
  }
  silence.signal.throwIfAborted();
}

function listen(target: StreamTarget, progress: Progress, heard: () => void): Promise<void> {
  const { options, setState } = target;
  const isSocket = options.transport === "websocket" || (options.transport !== "sse" && /^wss?:/i.test(target.url));
  const read = createMessageReader();
  const deliver = (action: () => void) => {
    try {
      action();
    } catch (cause) {
      progress.handlerFailure = { cause };
      throw cause;
    }
  };
  return (isSocket ? listenToSocket : listenToEvents)(target, {
    heard,
    opened: () => deliver(() => setState({ state: "live" })),
    message: (message, secrets) => {
      const change = read(message, secrets);
      if (!change) return;
      progress.attempt = 0;
      if (change !== "alive") deliver(() => target.receive(change));
    },
    passed: (cursor) => {
      progress.attempt = 0;
      target.moveCursor(cursor);
    },
    retryAfter: (delayMs) => {
      progress.serverDelayMs = delayMs;
    },
  });
}

/** The failure of one connection, or undefined when the server finished it. */
async function connectionFailure(target: StreamTarget, progress: Progress): Promise<HonuaError | undefined> {
  try {
    await connect(target, progress);
    return undefined;
  } catch (cause) {
    if (progress.handlerFailure) throw progress.handlerFailure.cause;
    return explain(cause);
  }
}

/** Follow the stream over as many connections as it takes. Rejects with the error that ended it. */
export async function followStream(target: StreamTarget): Promise<void> {
  const { url, options, signal, setState } = target;
  const { reconnect = true, reconnectBaseMs = 500, maxReconnectAttempts = 10 } = options;
  const progress: Progress = { attempt: 0, serverDelayMs: 0 };

  while (!signal.aborted) {
    setState({ state: "connecting" });
    const error = await connectionFailure(target, progress);
    if (signal.aborted || (!reconnect && !error)) return;
    if (!reconnect || progress.attempt >= maxReconnectAttempts || (error && !canRecover(error)))
      throw error ?? new HonuaNetworkError("The server closed the stream again and again", { url });
    const backoffMs = Math.min(LONGEST_WAIT_MS, reconnectBaseMs * 2 ** progress.attempt);
    const wantedMs = Math.max(backoffMs, progress.serverDelayMs, error?.retryAfterMs ?? 0);
    const delayMs = Math.min(LONGEST_TIMER_MS, wantedMs);
    progress.attempt += 1;
    setState({ state: "retrying", attempt: progress.attempt, delayMs, error });
    await pause(delayMs, signal);
  }
}
