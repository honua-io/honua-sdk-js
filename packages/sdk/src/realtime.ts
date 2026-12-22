import type { Feature, Geometry } from "geojson";
import { createEventBus } from "./events.js";
import { createGeofences } from "./geofences.js";
import type { HttpTransport } from "./http.js";
import type { FeatureDelta, HonuaEvent, HonuaStream, StreamOptions } from "./types.js";

export function createFeatureStream<P extends Record<string, unknown> = Record<string, unknown>>(
  sourceId: string,
  transport: HttpTransport,
  options: StreamOptions = {},
): HonuaStream<P> {
  const bus = createEventBus();
  const controller = new AbortController();
  const queue: HonuaEvent<FeatureDelta<P>>[] = [];
  const waiters: Array<(result: IteratorResult<HonuaEvent<FeatureDelta<P>>>) => void> = [];
  const { evaluateWatchers, registerZoneWatcher, clear } = createGeofences<P>(sourceId, bus, controller.signal);

  let closed = false;
  let lastCursor = options.cursor;
  let ws: WebSocket | undefined;
  let activeReader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;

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
      waiter({ value: event, done: false });
    } else {
      queue.push(event);
    }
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
      bus.emit("realtime.error", { error: err instanceof Error ? err : new Error(String(err)) }, { sourceId });
    }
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

        if (closed || controller.signal.aborted) {
          await response.body?.cancel().catch(() => {});
          break;
        }

        if (!response.body) {
          const text = await response.text();
          processSseChunk(text);
          break;
        }

        const reader = response.body.getReader();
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
            for (const frame of frames) {
              processSseChunk(frame);
            }
          }
        } finally {
          if (activeReader === reader) activeReader = undefined;
          reader.releaseLock();
        }
        if (buffer.trim() && !closed) processSseChunk(buffer);
        if (!options.reconnect) break;
      } catch (err) {
        if (closed || controller.signal.aborted) break;
        const error = err instanceof Error ? err : new Error(String(err));
        bus.emit("realtime.error", { error }, { sourceId });
        if (options.reconnect === false || attempt >= maxAttempts) break;
        attempt += 1;
        const delayMs = Math.min(10_000, baseMs * 2 ** (attempt - 1));
        bus.emit("realtime.reconnecting", { attempt, delayMs }, { sourceId });
        await new Promise<void>((resolve) => {
          if (closed || controller.signal.aborted) {
            resolve();
            return;
          }
          const onAbort = () => {
            if (reconnectTimer !== undefined) {
              clearTimeout(reconnectTimer);
              reconnectTimer = undefined;
            }
            resolve();
          };
          controller.signal.addEventListener("abort", onAbort, { once: true });
          reconnectTimer = setTimeout(() => {
            reconnectTimer = undefined;
            controller.signal.removeEventListener("abort", onAbort);
            resolve();
          }, delayMs);
        });
      }
    }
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
    if (typeof WebSocket === "undefined") return;
    const url = lastCursor
      ? `${wsUrl}${wsUrl.includes("?") ? "&" : "?"}cursor=${encodeURIComponent(lastCursor)}`
      : wsUrl;
    ws = new WebSocket(url);
    ws.addEventListener("message", (msg) => {
      if (typeof msg.data === "string") parseWirePayload(msg.data);
    });
    ws.addEventListener("error", () => {
      bus.emit("realtime.error", { error: new Error("WebSocket stream error") }, { sourceId });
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
    if (reconnectTimer !== undefined) {
      clearTimeout(reconnectTimer);
      reconnectTimer = undefined;
    }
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
    while (waiters.length > 0) {
      waiters.shift()?.({ value: undefined as any, done: true });
    }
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
          if (closed) {
            return Promise.resolve({ value: undefined as any, done: true });
          }
          return new Promise((resolve) => {
            waiters.push(resolve);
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
