import { type HonuaSource, createHonua } from "@honua/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { change, connected, heartbeat, streamReply } from "./support/event-stream.js";

type StreamOptions = NonNullable<Parameters<HonuaSource["stream"]>[0]>;

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const settle = () => vi.advanceTimersByTimeAsync(0);

/** What a server and one of its clients see of each connection, over either transport. */
interface Wire {
  readonly connections: { readonly cursor?: string | null; readonly send: (frames: string) => void }[];
  readonly fetch?: typeof globalThis.fetch;
}

function eventWire(): Wire {
  const connections: Wire["connections"] = [];
  const fetch: typeof globalThis.fetch = async (_input, init) => {
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
    const writer = writable.getWriter();
    writer.closed.catch(() => {});
    connections.push({
      cursor: new Headers(init?.headers).get("last-event-id"),
      send: (frames) => void writer.write(new TextEncoder().encode(frames)).catch(() => {}),
    });
    return streamReply(readable);
  };
  return { connections, fetch };
}

/** A socket whose other end is gone: closing it brings no answer. */
function socketWire(): Wire {
  const connections: Wire["connections"] = [];
  class DeadSocket extends EventTarget {
    constructor(address: URL) {
      super();
      const send = (frames: string) => {
        for (const [, data] of frames.matchAll(/^data: (.*)$/gm))
          this.dispatchEvent(new MessageEvent("message", { data }));
      };
      connections.push({ cursor: address.searchParams.get("cursor"), send });
      queueMicrotask(() => this.dispatchEvent(new Event("open")));
    }
    close() {}
  }
  vi.stubGlobal("WebSocket", DeadSocket);
  return { connections };
}

async function follow(wire: Wire, options: StreamOptions) {
  const client = createHonua({ baseUrl: "https://gis.example.org", fetch: wire.fetch });
  const stream = client.layer("parks", 3).stream(options);
  const states: string[] = [];
  const errors: string[] = [];
  stream.on("state", ({ data }) => void states.push(data.state));
  stream.on("error", ({ data }) => void errors.push(data.error.message));
  await vi.waitFor(() => expect(wire.connections).toHaveLength(1));
  return { stream, states, errors };
}

const WIRES = [
  ["sse", eventWire],
  ["websocket", socketWire],
] as const;

describe.each(WIRES)("a connection over %s", (transport, open) => {
  it("that went silent is replaced, and the new one resumes at the last change", async () => {
    const wire = open();
    const { stream, states, errors } = await follow(wire, { transport });
    wire.connections[0].send(connected + change(1) + heartbeat);
    await settle();
    await vi.advanceTimersByTimeAsync(89_000);
    expect(wire.connections).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(wire.connections.map(({ cursor }) => cursor)).toEqual([null, "features:1"]);
    expect(states).toContain("retrying");
    expect(errors).toEqual(["The stream sent nothing for 90000 milliseconds"]);
    await stream.close();
  });

  it("that sends heartbeats stays", async () => {
    const wire = open();
    const { stream } = await follow(wire, { transport });
    for (let i = 0; i < 20; i += 1) {
      wire.connections[0].send(heartbeat);
      await vi.advanceTimersByTimeAsync(30_000);
    }
    expect(wire.connections).toHaveLength(1);
    await stream.close();
  });

  it("may be silent for as long as the caller says", async () => {
    const wire = open();
    const { stream } = await follow(wire, { transport, idleTimeoutMs: 0 });
    await vi.advanceTimersByTimeAsync(24 * 3_600_000);
    expect(wire.connections).toHaveLength(1);
    await stream.close();
  });
});

it.each(WIRES)("a stream over %s leaves no timer behind when it closes", async (transport, open) => {
  const { stream } = await follow(open(), { transport });
  await stream.close();
  await settle();
  expect(vi.getTimerCount()).toBe(0);
});
