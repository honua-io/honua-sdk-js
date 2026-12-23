import type { Feature, Geometry } from "geojson";
import { HonuaCapabilityNotSupportedError, HonuaNetworkError } from "./errors.js";
import { createEventBus } from "./events.js";
import { createGeofences } from "./geofences.js";
import type { HttpTransport } from "./http.js";
import { type RequestContext, isStructured, parseBody, readBytes, rejectFailure } from "./server-reply.js";
import type { FeatureDelta, HonuaEvent, HonuaStream, StreamOptions } from "./types.js";

interface Waiter<T> {
  readonly resolve: (result: IteratorResult<T>) => void;
  readonly reject: (error: Error) => void;
}

export function createFeatureStream<P extends Record<string, unknown> = Record<string, unknown>>(
  sourceId: string,
  transport: HttpTransport,
  options: StreamOptions = {},
): HonuaStream<P> {
  const bus = createEventBus();
  const controller = new AbortController();
  const queue: HonuaEvent<FeatureDelta<P>>[] = [];
  const waiters: Waiter<HonuaEvent<FeatureDelta<P>>>[] = [];
  const { evaluateWatchers, registerZoneWatcher, clear } = createGeofences<P>(sourceId, bus, controller.signal);

  let closed = false;
  /** No more events will arrive, although `close()` was not called. */
  let ended = false;
  /** Why the stream ended, until the iterator has reported it. */
  let failure: Error | undefined;
  let lastCursor = options.cursor;
  let ws: WebSocket | undefined;
  let activeReader: ReadableStreamDefaultReader<Uint8Array> | undefined;

  if (options.signal) {
    if (options.signal.aborted) {
      closed = true;
      controller.abort();
    } else {
      options.signal.addEventListener(
        "abort",
        () => {
          void close();
        },
        { once: true },
      );
    }
  }

  function enqueue(delta: FeatureDelta<P>, cursor?: string): void {
    if (closed) return;
    if (cursor) lastCursor = cursor;
    const topic = delta.kind === "snapshot" ? "realtime.snapshot" : "realtime.delta";
    const event = bus.emit(topic, delta as any, { sourceId, cursor: lastCursor }) as HonuaEvent<FeatureDelta<P>>;
    evaluateWatchers(delta, lastCursor);

    const waiter = waiters.shift();
    if (waiter) {
      waiter.resolve({ value: event, done: false });
    } else {
      queue.push(event);
    }
  }

  function finishWaiters(): void {
    for (const waiter of waiters.splice(0)) waiter.resolve({ value: undefined, done: true });
  }

  function end(error?: Error): void {
    if (closed || ended) return;
    ended = true;
    const waiter = error && waiters.shift();
    if (waiter) waiter.reject(error);
    else failure = error;
    finishWaiters();
  }

  function reportError(cause: unknown): Error {
    const error = cause instanceof Error ? cause : new Error(String(cause));
    bus.emit("realtime.error", { error }, { sourceId });
    return error;
  }

  function parseWirePayload(raw: string, eventType?: string, id?: string): void {
    if (!raw.trim()) return;
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (parsed.type === "Feature") {
        enqueue({ kind: "upsert", id: (parsed as any).id, feature: parsed as unknown as Feature<Geometry, P> }, id);
      } else if (parsed.type === "FeatureCollection" && Array.isArray(parsed.features)) {
        enqueue({ kind: "snapshot", features: parsed.features as Feature<Geometry, P>[] }, id);
      } else if (parsed.kind === "delete" || eventType === "delete") {
        enqueue({ kind: "delete", id: (parsed.id ?? id) as string | number }, id);
      } else if (parsed.kind === "upsert" && parsed.feature) {
        enqueue(
          {
            kind: "upsert",
            id: (parsed.id ?? (parsed.feature as any).id) as string | number,
            feature: parsed.feature as Feature<Geometry, P>,
          },
          (parsed.cursor as string | undefined) ?? id,
        );
      } else if (parsed.kind === "snapshot" && Array.isArray(parsed.features)) {
        enqueue(
          { kind: "snapshot", features: parsed.features as Feature<Geometry, P>[] },
          (parsed.cursor as string | undefined) ?? id,
        );
      }
    } catch (err) {
      reportError(err);
    }
  }

  /** What remains is an unfinished event, or an answer that is no event stream at all. */
  async function processLastChunk(text: string, request: RequestContext): Promise<void> {
    if (closed || !text.trim()) return;
    await rejectFailure(parseBody(text), request);
    processSseChunk(text);
  }

  /** Returns the text after the last complete event. */
  async function readSseBody(body: ReadableStream<Uint8Array>): Promise<string> {
    const reader = body.getReader();
    activeReader = reader;
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      while (!closed) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split(/\r?\n\r?\n/);
        buffer = frames.pop() ?? "";
        for (const frame of frames) processSseChunk(frame);
      }
    } finally {
      if (activeReader === reader) activeReader = undefined;
      reader.releaseLock();
    }
    return buffer;
  }

  function waitToReconnect(delayMs: number): Promise<void> {
    return new Promise((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        controller.signal.removeEventListener("abort", finish);
        resolve();
      };
      const timer = setTimeout(finish, delayMs);
      controller.signal.addEventListener("abort", finish, { once: true });
      if (controller.signal.aborted) finish();
    });
  }

  async function startSseLoop(streamUrl: string): Promise<void> {
    const maxAttempts = options.maxReconnectAttempts ?? 5;
    const baseMs = options.reconnectBaseMs ?? 500;
    let attempt = 0;

    while (!closed) {
      try {
        const headers: Record<string, string> = {
          Accept: "text/event-stream",
          ...options.headers,
        };
        if (lastCursor) headers["Last-Event-ID"] = lastCursor;

        const response = await transport.request(streamUrl, {
          headers,
          signal: controller.signal,
          timeoutMs: 0,
          retries: 0,
        });
        attempt = 0;

        if (closed) {
          await response.body?.cancel().catch(() => {});
          return;
        }
        const request = { url: response.url || streamUrl, method: "GET", headers };
        if (isStructured(response)) {
          await readBytes(response, request);
          break;
        }
        if (!response.body) {
          await processLastChunk(await response.text(), request);
          break;
        }
        await processLastChunk(await readSseBody(response.body), request);
        if (!options.reconnect) break;
      } catch (cause) {
        if (closed) return;
        const error = reportError(cause);
        if (options.reconnect === false || attempt >= maxAttempts) return end(error);
        attempt += 1;
        const delayMs = Math.min(10_000, baseMs * 2 ** (attempt - 1));
        bus.emit("realtime.reconnecting", { attempt, delayMs }, { sourceId });
        await waitToReconnect(delayMs);
      }
    }
    end();
  }

  function processSseChunk(frame: string): void {
    let eventName: string | undefined;
    let eventId: string | undefined;
    const dataLines: string[] = [];
    for (const line of frame.split(/\r?\n/)) {
      if (line.startsWith(":")) continue;
      if (line.startsWith("event:")) eventName = line.slice(6).trim();
      else if (line.startsWith("id:")) eventId = line.slice(3).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
    }
    if (dataLines.length > 0) {
      parseWirePayload(dataLines.join("\n"), eventName, eventId);
    }
  }

  function startWebSocket(wsUrl: string): void {
    if (typeof WebSocket === "undefined") {
      end(new HonuaCapabilityNotSupportedError("websocket", "stream", sourceId));
      return;
    }
    const url = lastCursor
      ? `${wsUrl}${wsUrl.includes("?") ? "&" : "?"}cursor=${encodeURIComponent(lastCursor)}`
      : wsUrl;
    ws = new WebSocket(url);
    ws.addEventListener("message", (msg) => {
      if (typeof msg.data === "string") parseWirePayload(msg.data);
    });
    const fail = (reason: string) => {
      if (!closed && !ended) end(reportError(new HonuaNetworkError(reason, { url: wsUrl })));
    };
    ws.addEventListener("error", () => fail("WebSocket stream error"));
    ws.addEventListener("close", ({ code, wasClean }) => {
      if (wasClean) end();
      else fail(`WebSocket stream closed with code ${code}`);
    });
  }

  if (options.url && !closed) {
    const resolved = transport.resolveUrl(options.url);
    const useWs = options.transport === "websocket" || (options.transport !== "sse" && /^wss?:\/\//i.test(resolved));
    if (useWs) {
      startWebSocket(resolved);
    } else {
      void startSseLoop(resolved);
    }
  }

  async function close(): Promise<void> {
    if (closed) return;
    closed = true;
    controller.abort();
    if (activeReader) {
      const readerToCancel = activeReader;
      activeReader = undefined;
      try {
        await readerToCancel.cancel();
      } catch {
        // ignore cancel error
      }
    }
    if (ws) {
      try {
        ws.close();
      } catch {
        // ignore close error
      }
      ws = undefined;
    }
    clear();
    bus.clear();
    finishWaiters();
  }

  return {
    sourceId,

    on(topic, fn, subOpts) {
      return bus.on(`realtime.${topic}`, fn, subOpts);
    },

    onZoneEnter(zones, fn, subOpts) {
      return registerZoneWatcher(zones, { transition: "enter", handler: fn }, subOpts);
    },

    onZoneExit(zones, fn, subOpts) {
      return registerZoneWatcher(zones, { transition: "exit", handler: fn }, subOpts);
    },

    push(delta, cursor) {
      enqueue(delta, cursor);
    },

    close,

    async [Symbol.asyncDispose]() {
      await close();
    },

    [Symbol.asyncIterator](): AsyncIterator<HonuaEvent<FeatureDelta<P>>> {
      return {
        next(): Promise<IteratorResult<HonuaEvent<FeatureDelta<P>>>> {
          const item = queue.shift();
          if (item !== undefined) {
            return Promise.resolve({ value: item, done: false });
          }
          if (failure && !closed) {
            const error = failure;
            failure = undefined;
            return Promise.reject(error);
          }
          if (closed || ended) {
            return Promise.resolve({ value: undefined as any, done: true });
          }
          return new Promise((resolve, reject) => {
            waiters.push({ resolve, reject });
          });
        },
        async return() {
          await close();
          return { value: undefined as any, done: true };
        },
      };
    },
  };
}
