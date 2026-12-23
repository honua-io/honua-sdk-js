import { createEventBus } from "./events.js";
import { createGeofences } from "./geofences.js";
import type { HttpTransport } from "./http.js";
import { streamAddress } from "./layer.js";
import { PendingEvents } from "./pending-events.js";
import type { StreamChange } from "./stream-messages.js";
import type { FeatureDelta, HonuaEvent, HonuaStream, StreamOptions, StreamState, StreamStateChange } from "./types.js";

const REMEMBERED_CHANGES = 1_000;

/** The server may deliver a change more than once, above all after a new connection. */
function createRepeatCheck(): (eventId: string | undefined) => boolean {
  const seen = new Set<string>();
  return (eventId) => {
    if (eventId === undefined) return false;
    if (seen.has(eventId)) return true;
    seen.add(eventId);
    if (seen.size > REMEMBERED_CHANGES) seen.delete(seen.values().next().value as string);
    return false;
  };
}

/** Follow a feature layer at its own server, or at the address in the options. */
export function createLayerStream<P extends Record<string, unknown>>(
  layer: { readonly id: string; readonly url: string; readonly headers?: Readonly<Record<string, string>> },
  transport: HttpTransport,
  { url, ...options }: StreamOptions = {},
): HonuaStream<P> {
  if (url) return createFeatureStream(layer.id, transport, { ...options, url });
  const headers = { ...layer.headers, ...options.headers };
  return createFeatureStream(layer.id, transport, {
    ...options,
    headers,
    url: streamAddress(layer.url, options),
  });
}

/** A stream of the changes at `options.url`. Without an address it carries only what the caller pushes. */
export function createFeatureStream<P extends Record<string, unknown> = Record<string, unknown>>(
  sourceId: string,
  transport: HttpTransport,
  options: StreamOptions = {},
): HonuaStream<P> {
  const bus = createEventBus();
  const controller = new AbortController();
  const { signal } = controller;
  const events = new PendingEvents<HonuaEvent<FeatureDelta<P>>>();
  const { evaluateWatchers, registerZoneWatcher, clear } = createGeofences<P>(sourceId, bus, signal);
  const isRepeated = createRepeatCheck();
  let state: StreamState = options.url ? "connecting" : "live";
  let lastCursor = options.cursor;

  function setState(change: StreamStateChange): void {
    if (state === "closed") return;
    state = change.state;
    if (state === "closed") options.signal?.removeEventListener("abort", close);
    if (change.error) bus.emit("realtime.error", { error: change.error }, { sourceId });
    bus.emit("realtime.state", change, { sourceId });
  }

  function push(delta: FeatureDelta<P>, cursor?: string): void {
    if (state === "closed") return;
    if (cursor || delta.kind === "reset") lastCursor = cursor;
    const topic = delta.kind === "upsert" || delta.kind === "delete" ? "delta" : delta.kind;
    const event = bus.emit(`realtime.${topic}`, delta as any, { sourceId, cursor: lastCursor });
    evaluateWatchers(delta, lastCursor);
    events.push(event as HonuaEvent<FeatureDelta<P>>);
  }

  function receive({ delta, cursor, eventId }: StreamChange): void {
    if (!isRepeated(eventId)) push(delta as FeatureDelta<P>, cursor);
  }

  async function follow(address: string): Promise<void> {
    try {
      const { followStream } = await import("./stream-connection.js");
      const url = transport.resolveUrl(address);
      const moveCursor = (cursor: string | undefined) => {
        lastCursor = cursor;
      };
      const cursor = () => lastCursor;
      await followStream({ url, transport, options, signal, cursor, moveCursor, receive, setState });
      events.end();
      setState({ state: "closed" });
    } catch (cause) {
      const error = cause as Error;
      events.end(error);
      setState({ state: "closed", error });
    }
  }

  async function close(): Promise<void> {
    endWith();
  }

  function endWith(error?: Error): void {
    if (signal.aborted) return;
    controller.abort();
    events.close();
    setState({ state: "closed", error });
    clear();
    bus.clear();
  }

  options.signal?.addEventListener("abort", close, { once: true });
  if (options.signal?.aborted) void close();
  else if (options.url) void follow(options.url);

  return {
    sourceId,
    get state() {
      return state;
    },
    on: (topic, fn, subOpts) => bus.on(`realtime.${topic}`, fn, subOpts),
    onZoneEnter: (zones, handler, subOpts) => registerZoneWatcher(zones, { transition: "enter", handler }, subOpts),
    onZoneExit: (zones, handler, subOpts) => registerZoneWatcher(zones, { transition: "exit", handler }, subOpts),
    push,
    close,
    [Symbol.asyncDispose]: close,
    [Symbol.asyncIterator]: () => ({
      async next() {
        try {
          return await events.next();
        } catch (error) {
          endWith(error as Error);
          throw error;
        }
      },
      async return() {
        await close();
        return { value: undefined as any, done: true };
      },
    }),
  };
}
