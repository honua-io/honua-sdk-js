import {
  HonuaCapabilityNotSupportedError,
  type HonuaOptions,
  type HonuaStream,
  type StreamOptions,
  createHonua,
} from "@honua/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { change, eventReply, streamReply } from "./support/event-stream.js";

const url = "https://stream.example/events";

async function openStream(fetch: typeof globalThis.fetch, options: StreamOptions = {}): Promise<HonuaStream> {
  const client = createHonua({ fetch });
  return client.stream({ id: "fleet", features: [] }, { url, ...options });
}

async function drain(stream: HonuaStream): Promise<{ readonly ids: unknown[]; readonly error?: unknown }> {
  const ids: unknown[] = [];
  try {
    for await (const { data } of stream) ids.push(data.id);
  } catch (error) {
    return { ids, error };
  }
  return { ids };
}

/** A reply that delivers events and then loses its connection. */
function brokenReply(...ids: number[]): Response {
  const chunks = ids.map((id) => new TextEncoder().encode(change(id)));
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = chunks.shift();
      if (chunk) controller.enqueue(chunk);
      else controller.error(new TypeError("connection reset"));
    },
  });
  return streamReply(body);
}

class FakeWebSocket extends EventTarget {
  static last: FakeWebSocket | undefined;
  isClosed = false;
  constructor(readonly url: URL) {
    super();
    FakeWebSocket.last = this;
  }
  receive(id: number): void {
    this.dispatchEvent(
      new MessageEvent("message", {
        data: JSON.stringify({ type: "feature-change", operation: "delete", objectId: id }),
      }),
    );
  }
  finish(outcome: { readonly code: number; readonly wasClean: boolean }): void {
    this.dispatchEvent(Object.assign(new Event("close"), outcome));
  }
  close(): void {
    this.isClosed = true;
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  FakeWebSocket.last = undefined;
});

it("ends the iterator with the error when a stream fails and reconnect is off", async () => {
  const refused = await openStream(async () => new Response("", { status: 403 }), { reconnect: false });
  expect(await drain(refused)).toMatchObject({ ids: [], error: { kind: "auth", status: 403 } });
  const broken = await openStream(async () => brokenReply(1, 2), { reconnect: false });
  expect((await drain(broken)).error).toMatchObject({ message: expect.stringContaining("connection reset") });
});

it("delivers the events that arrived before the failure first", async () => {
  const stream = await openStream(async () => brokenReply(1, 2), { reconnect: false });
  const failed = vi.fn();
  stream.on("error", failed);
  await vi.waitFor(() => expect(failed).toHaveBeenCalledOnce());
  const { ids, error } = await drain(stream);
  expect(ids).toEqual([1, 2]);
  expect(error).toBe(failed.mock.calls[0][0].data.error);
});

it("reports the failure once and releases every waiting reader", async () => {
  const stream = await openStream(async () => new Response("", { status: 403 }), { reconnect: false });
  const events = stream[Symbol.asyncIterator]();
  const reads = await Promise.allSettled([events.next(), events.next()]);
  expect(reads).toMatchObject([{ status: "rejected" }, { status: "fulfilled", value: { done: true } }]);
  expect(await events.next()).toMatchObject({ done: true });
});

it("ends the iterator with the last error once the reconnect attempts are used up", async () => {
  const fetch = vi.fn(async () => new Response("", { status: 503 }));
  const stream = await openStream(fetch, { reconnect: true, maxReconnectAttempts: 2, reconnectBaseMs: 1 });
  expect((await drain(stream)).error).toMatchObject({ status: 503 });
  expect(fetch).toHaveBeenCalledTimes(3);
});

it("ends the iterator without an error when the server finishes the stream", async () => {
  expect(await drain(await openStream(async () => eventReply(change(1), change(2)), { reconnect: false }))).toEqual({
    ids: [1, 2],
  });
});

it("ends the iterator without an error when the stream is closed after a failure", async () => {
  const stream = await openStream(async () => new Response("", { status: 403 }), { reconnect: false });
  const failed = vi.fn();
  stream.on("error", failed);
  await vi.waitFor(() => expect(failed).toHaveBeenCalledOnce());
  await stream.close();
  expect(await drain(stream)).toEqual({ ids: [] });
});

it("stops waiting to reconnect when the stream is closed", async () => {
  const fetch = vi.fn(async () => new Response("", { status: 503 }));
  const stream = await openStream(fetch, { reconnect: true, reconnectBaseMs: 30 });
  const drained = drain(stream);
  await new Promise((resolve) => stream.on("state", ({ data }) => data.state === "retrying" && resolve(data)));
  await stream.close();
  expect(await drained).toEqual({ ids: [] });
  await new Promise((resolve) => setTimeout(resolve, 60));
  expect(fetch).toHaveBeenCalledOnce();
});

it.each([
  [
    "loses its connection",
    (socket: FakeWebSocket) => socket.finish({ code: 1006, wasClean: false }),
    { kind: "network" },
  ],
  ["reports an error", (socket: FakeWebSocket) => socket.dispatchEvent(new Event("error")), { kind: "network" }],
  ["is finished by the server", (socket: FakeWebSocket) => socket.finish({ code: 1000, wasClean: true }), undefined],
])("ends the iterator when a WebSocket %s", async (_case, stop, error) => {
  vi.stubGlobal("WebSocket", FakeWebSocket);
  const stream = await openStream(fetch, { transport: "websocket", reconnect: false });
  const drained = drain(stream);
  await vi.waitFor(() => expect(FakeWebSocket.last).toBeDefined());
  FakeWebSocket.last.receive(1);
  stop(FakeWebSocket.last);
  const result = await drained;
  expect(result.ids).toEqual([1]);
  if (error) expect(result.error).toMatchObject(error);
  else expect(result.error).toBeUndefined();
});

it.each(["state", "delta"] as const)("ends a WebSocket when a %s handler throws", async (topic) => {
  vi.stubGlobal("WebSocket", FakeWebSocket);
  const stream = await openStream(fetch, { transport: "websocket", cursor: "features:4" });
  const handler = vi.fn(({ data }: { data: { kind?: string; state?: string } }) => {
    if (data.kind || data.state === "live") throw new TypeError("a mistake in the app");
  });
  stream.on(topic, handler);
  const drained = drain(stream);
  const socket = await vi.waitUntil(() => FakeWebSocket.last);
  expect(socket.url.protocol).toMatch(/^wss?:$/);
  expect(socket.url.searchParams.get("cursor")).toBe("features:4");
  socket.dispatchEvent(new Event("open"));
  socket.receive(1);
  socket.receive(2);
  expect((await drained).error).toMatchObject({ message: "a mistake in the app" });
  expect(handler.mock.results.filter(({ type }) => type === "throw")).toHaveLength(1);
  expect(socket.isClosed).toBe(true);
});

it("delivers nothing that a WebSocket receives after its error", async () => {
  vi.stubGlobal("WebSocket", FakeWebSocket);
  const stream = await openStream(fetch, { transport: "websocket", reconnect: false });
  const heard = vi.fn();
  stream.on("delta", heard);
  const drained = drain(stream);
  const socket = await vi.waitUntil(() => FakeWebSocket.last);
  socket.receive(1);
  socket.dispatchEvent(new Event("error"));
  socket.receive(2);
  expect(await drained).toMatchObject({ ids: [1], error: { kind: "network" } });
  expect(heard).toHaveBeenCalledOnce();
  expect(socket.isClosed).toBe(true);
});

it("does not connect a WebSocket again once the server has ended its sign-in", async () => {
  const opened = vi.fn();
  vi.stubGlobal(
    "WebSocket",
    class extends FakeWebSocket {
      constructor(url: URL) {
        super(url);
        opened();
      }
    },
  );
  const stream = await openStream(fetch, { transport: "websocket", reconnectBaseMs: 1, maxReconnectAttempts: 1 });
  const drained = drain(stream);
  const socket = await vi.waitUntil(() => FakeWebSocket.last);
  socket.receive(1);
  socket.finish({ code: 1008, wasClean: true });
  await vi.waitUntil(() => stream.state === "closed" || opened.mock.calls.length > 1);
  await stream.close();
  expect(opened).toHaveBeenCalledOnce();
  expect(await drained).toMatchObject({
    ids: [1],
    error: { kind: "auth", message: "The server ended the sign-in of the stream" },
  });
});

it("ends the iterator with an error where WebSocket is missing", async () => {
  vi.stubGlobal("WebSocket", undefined);
  const { error } = await drain(await openStream(fetch, { transport: "websocket" }));
  expect(error).toBeInstanceOf(HonuaCapabilityNotSupportedError);
});

it("reads a JSON or XML answer as no event stream, also when a blank line ends it", async () => {
  const answers = {
    "application/json": '{"error":"The token has expired","code":498}\n\n',
    "Application/XML": "<ExceptionReport><Exception>The token has expired</Exception></ExceptionReport>\n\n",
  };
  for (const [type, body] of Object.entries(answers)) {
    const fetch = async () => new Response(body, { headers: { "Content-Type": type } });
    const { error } = await drain(await openStream(fetch, { reconnect: false }));
    expect(error).toMatchObject({ message: "The token has expired" });
  }
});

it("says so, and does not ask again, when the address answers with data that is no event stream", async () => {
  let requests = 0;
  const fetch = async () => {
    requests += 1;
    return requests > 1 ? new Response("", { status: 403 }) : Response.json({ features: [] });
  };
  const { ids, error } = await drain(await openStream(fetch));
  expect(ids).toEqual([]);
  expect(error).toMatchObject({ message: expect.stringContaining("application/json") });
  expect(requests).toBe(1);
});

it("is finished when its signal was aborted before it started", async () => {
  const fetch = vi.fn(async () => eventReply(change(1)));
  expect(await drain(await openStream(fetch, { signal: AbortSignal.abort() }))).toEqual({ ids: [] });
  expect(fetch).not.toHaveBeenCalled();
});

it("finishes a waiting reader at once when closed, although the connection is slow to cancel", async () => {
  const body = new ReadableStream({ cancel: () => new Promise(() => {}) });
  const stream = await openStream(async () => streamReply(body));
  const waiting = stream[Symbol.asyncIterator]().next();
  await new Promise((resolve) => setTimeout(resolve, 10));
  void stream.close();
  expect(await waiting).toEqual({ value: undefined, done: true });
  expect(await stream[Symbol.asyncIterator]().next()).toEqual({ value: undefined, done: true });
});

describe("a WebSocket, which cannot carry headers", () => {
  const server = "https://gis.example";
  const layer = { id: "fleet", features: [] };

  beforeEach(() => vi.stubGlobal("WebSocket", FakeWebSocket));

  it.each<[string, HonuaOptions, StreamOptions]>([
    ["an API key", { apiKey: "secret-key" }, {}],
    ["a token", { token: "secret-token" }, {}],
    ["a token callback", { token: () => "secret-token" }, {}],
    ["headers of the client", { headers: { Authorization: "secret-token" } }, {}],
    ["headers of the stream", {}, { headers: { "X-API-Key": "secret-key" } }],
  ])("is refused before it opens when the server is to receive %s", async (_name, options, streamOptions) => {
    for (const address of ["/events", "https://gis.example/events", "wss://gis.example/events"]) {
      const client = createHonua({ baseUrl: server, ...options });
      const stream = await client.stream(layer, { url: address, transport: "websocket", ...streamOptions });
      const { error } = await drain(stream);
      expect(error).toBeInstanceOf(HonuaCapabilityNotSupportedError);
      expect(String(error)).toMatch(/sign-in.*"sse"/);
      expect(String(error)).not.toContain("secret");
    }
    expect(FakeWebSocket.last).toBeUndefined();
  });

  it("opens at another origin without the sign-in of the client", async () => {
    const client = createHonua({ baseUrl: server, apiKey: "secret-key", token: "secret-token" });
    await client.stream(layer, { url: "wss://other.example/events" });
    await vi.waitFor(() => expect(FakeWebSocket.last).toBeDefined());
    expect(FakeWebSocket.last?.url.href).toBe("wss://other.example/events");
    await client.dispose();
  });

  it("opens at the server when there is no sign-in to send", async () => {
    const client = createHonua({ baseUrl: server });
    const accept = { headers: { Accept: "application/json" } };
    await client.stream(layer, { url: "/events", transport: "websocket", ...accept });
    await vi.waitFor(() => expect(FakeWebSocket.last?.url.href).toBe("wss://gis.example/events"));
    await client.dispose();
  });
});
