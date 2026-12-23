import { type IncomingMessage, type Server, type ServerResponse, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { type FeatureDelta, type HonuaStream, createHonua } from "@honua/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { change, connected, frame, heartbeat } from "./support/event-stream.js";

type StreamOptions = NonNullable<Parameters<HonuaSource["stream"]>[0]>;
type StreamStateChange = HonuaEventMap["realtime.state"];
type Connection = (response: ServerResponse) => void;

const QUICK = { reconnectBaseMs: 1 } satisfies StreamOptions;

/** Send these messages and close the connection. */
const send =
  (...frames: string[]): Connection =>
  (response) =>
    response.writeHead(200, { "Content-Type": "text/event-stream" }).end(connected + frames.join(""));
/** Send these messages and leave the connection open. */
const stay =
  (...frames: string[]): Connection =>
  (response) =>
    void response.writeHead(200, { "Content-Type": "text/event-stream" }).write(connected + frames.join(""));
const refuse =
  (status: number, problem: object = {}, headers = {}): Connection =>
  (response) =>
    response
      .writeHead(status, { "Content-Type": "application/problem+json", ...headers })
      .end(JSON.stringify({ status, title: "Refused", ...problem }));

let server: Server;
let requests: IncomingMessage[];
/** What the server does with each connection in turn. The last entry repeats. */
let script: Connection[];
const open: HonuaStream[] = [];

beforeEach(async () => {
  requests = [];
  server = createServer((request, response) => {
    script[Math.min(requests.length, script.length - 1)](response);
    requests.push(request);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
});
afterEach(async () => {
  await Promise.all(open.splice(0).map((stream) => stream.close()));
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

function follow(connections: Connection[], options: StreamOptions = QUICK) {
  script = connections;
  const { port } = server.address() as AddressInfo;
  const client = createHonua({ baseUrl: `http://127.0.0.1:${port}/city`, apiKey: "key-1" });
  const stream = client.layer("parks", 3).stream(options);
  open.push(stream);
  const states: StreamStateChange[] = [];
  stream.on("state", ({ data }) => states.push(data));
  return { stream, states };
}

async function take(stream: HonuaStream, count: number): Promise<FeatureDelta[]> {
  const events = stream[Symbol.asyncIterator]();
  const taken: FeatureDelta[] = [];
  while (taken.length < count) taken.push((await events.next()).value.data);
  return taken;
}

async function failure(stream: HonuaStream): Promise<unknown> {
  try {
    for await (const _event of stream);
  } catch (error) {
    return error;
  }
  return undefined;
}

const cursors = () => requests.map(({ headers }) => headers["last-event-id"]);

describe("the messages of the server", () => {
  it("come from the layer's own server without an address from the caller", async () => {
    const { stream } = follow([stay(change(1))]);
    await take(stream, 1);
    expect(requests[0].url).toBe("/city/api/v1/streaming/features?serviceId=parks&layers=3");
    expect(requests[0].headers).toMatchObject({ accept: "text/event-stream", "x-api-key": "key-1" });
  });

  it("become the features that were created, updated and deleted", async () => {
    const geometry = { type: "Point", coordinates: [1, 2] };
    const { stream } = follow([
      stay(
        change(1, { objectId: 7, operation: "insert", geometry, attributes: { name: "new" } }),
        change(2, { objectId: 7, operation: "update", geometry: null, attributes: { name: "renamed" } }),
        change(3, { objectId: 7 }),
      ),
    ]);
    const feature = { type: "Feature", id: 7 };
    expect(await take(stream, 3)).toEqual([
      { kind: "upsert", operation: "insert", id: 7, feature: { ...feature, geometry, properties: { name: "new" } } },
      {
        kind: "upsert",
        operation: "update",
        id: 7,
        feature: { ...feature, geometry: null, properties: { name: "renamed" } },
      },
      { kind: "delete", operation: "delete", id: 7 },
    ]);
  });
});

it("begins with a snapshot when the caller asks for one", async () => {
  const feature = { type: "Feature", id: "7", geometry: null, properties: {} };
  const snapshot = { type: "snapshot", sequence: 0, resumeCursor: "features:5", complete: true };
  const { stream } = follow([send(frame("snapshot", { ...snapshot, features: [{ id: "7", feature }] })), stay()], {
    ...QUICK,
    snapshot: true,
  });
  expect(await take(stream, 1)).toEqual([{ kind: "snapshot", features: [feature] }]);
  await vi.waitFor(() => expect(cursors()).toEqual([undefined, "features:5"]));
  expect(requests[0].url).toContain("mode=snapshot-then-delta");
});

describe("messages that cannot be read", () => {
  it.each([
    ["an unknown message", frame("surprise", {}), 'unknown message "surprise"'],
    ["an unknown operation", change(1, { operation: "merge" }), 'unknown operation "merge"'],
    ["a change without a feature", change(1, { objectId: undefined }), "names no feature"],
    ["text that is not JSON", "event: feature-change\ndata: {oops\n\n", "not JSON"],
    ["a snapshot without features", frame("snapshot", { complete: true }), "without features"],
    ["a snapshot with an empty entry", frame("snapshot", { complete: true, features: [null] }), "without features"],
    ["an incomplete snapshot", frame("snapshot", { complete: false, features: [] }), "more features"],
  ])("raise an error for %s", async (_case, message, text) => {
    const { stream } = follow([send(message)]);
    expect(await failure(stream)).toMatchObject({ message: expect.stringContaining(text) });
    expect(requests).toHaveLength(1);
  });
});

describe("a lost connection", () => {
  it("is replaced, and the app sees each step until it closes the stream", async () => {
    const { stream, states } = follow([send(change(1)), stay(change(2))]);
    const reading = (async () => {
      const ids: unknown[] = [];
      for await (const { data } of stream) ids.push(data.id);
      return ids;
    })();
    await vi.waitFor(() => expect(states).toHaveLength(5));
    expect(stream.state).toBe("live");
    await stream.close();
    expect(await reading).toEqual([1, 2]);
    expect(states.map(({ state }) => state)).toEqual([
      "connecting",
      "live",
      "retrying",
      "connecting",
      "live",
      "closed",
    ]);
  });

  it("resumes after the last change and delivers a repeated one once", async () => {
    const { stream } = follow([send(change(1), change(2)), stay(change(2), change(3))]);
    expect((await take(stream, 3)).map(({ id }) => id)).toEqual([1, 2, 3]);
    expect(cursors()).toEqual([undefined, "features:2"]);
  });
});

describe("an id without a change", () => {
  it("moves the place where a new connection resumes", async () => {
    const { stream } = follow([send(change(1), "id: features:7\n\n"), stay(change(8))]);
    expect((await take(stream, 2)).map(({ id }) => id)).toEqual([1, 8]);
    expect(cursors()).toEqual([undefined, "features:7"]);
  });

  it("clears that place when it is empty", async () => {
    const { stream } = follow([send(change(1), "id:\n\n"), stay(change(2))]);
    await take(stream, 2);
    expect(cursors()).toEqual([undefined, undefined]);
  });

  it("is a sign that the server still sends", async () => {
    const { states } = follow([refuse(503), send("id: features:7\n\n"), stay()]);
    await vi.waitFor(() => expect(requests).toHaveLength(3));
    expect(states.flatMap(({ attempt }) => attempt ?? [])).toEqual([1, 1]);
  });
});

describe("a gap in the messages", () => {
  it("is made up for when messages went missing", async () => {
    const at = (position: number, sequence: number) => change(position, { sequence });
    const { stream, states } = follow([stay(at(1, 0), at(3, 2)), stay(at(2, 0), at(3, 1))]);
    expect((await take(stream, 3)).map(({ id }) => id)).toEqual([1, 2, 3]);
    expect(cursors()).toEqual([undefined, "features:1"]);
    expect(states[2].error?.message).toContain("lost 1 message");
  });

  it("is not assumed when a message arrives twice", async () => {
    const [first, second, third] = [0, 1, 2].map((sequence) => change(sequence + 1, { sequence }));
    const { stream } = follow([stay(first, second, first, third)]);
    expect((await take(stream, 3)).map(({ id }) => id)).toEqual([1, 2, 3]);
    expect(requests).toHaveLength(1);
  });

  it("tells the app to read the features again when the server cannot resume", async () => {
    const reset = frame("reset", { reason: "retention", head: "features:90" });
    const { stream } = follow([send(reset), stay(change(91))], { ...QUICK, cursor: "features:4" });
    expect(await take(stream, 2)).toMatchObject([{ kind: "reset", reason: "retention" }, { id: 91 }]);
    expect(cursors()).toEqual(["features:4", "features:90"]);
  });
});

describe("connecting again", () => {
  it("waits as long as the server asks, and longer after each attempt without an event", async () => {
    const { states } = follow([send("retry: 40\n\n"), refuse(503), refuse(503), stay()], { reconnectBaseMs: 15 });
    await vi.waitFor(() => expect(states.at(-1)?.state).toBe("live"));
    await vi.waitFor(() => expect(requests).toHaveLength(4));
    const waits = states.filter(({ state }) => state === "retrying");
    expect(waits.map(({ attempt, delayMs }) => [attempt, delayMs])).toEqual([
      [1, 40],
      [2, 40],
      [3, 60],
    ]);
  });

  it("starts with short waits again once an event arrived", async () => {
    const { states } = follow([refuse(503), refuse(503), send(heartbeat), stay()]);
    await vi.waitFor(() => expect(requests).toHaveLength(4));
    expect(states.flatMap(({ attempt }) => attempt ?? [])).toEqual([1, 2, 1]);
  });

  it("ends the stream with an error when a server only closes connections", async () => {
    const { stream, states } = follow([send()], { ...QUICK, maxReconnectAttempts: 3 });
    expect(await failure(stream)).toMatchObject({ kind: "network", message: expect.stringContaining("again") });
    expect(requests).toHaveLength(4);
    expect(states.at(-1)?.state).toBe("closed");
  });

  it("follows an error with which the server ended the stream", async () => {
    const ended = frame("status", { type: "status", status: "error", message: "The node is draining" });
    const { stream, states } = follow([send(ended), stay(change(1))]);
    await take(stream, 1);
    expect(states[2]).toMatchObject({ state: "retrying", error: { message: "The node is draining" } });
  });
});

describe("a stream that the server finished after an event", () => {
  it("is followed again after a pause", async () => {
    const reconnectBaseMs = 80;
    const arrivals: number[] = [];
    const noting =
      (connection: Connection): Connection =>
      (response) => {
        arrivals.push(performance.now());
        connection(response);
      };
    const { stream } = follow([noting(send(change(1))), noting(stay(change(2)))], { reconnectBaseMs });
    await take(stream, 2);
    expect(arrivals[1] - arrivals[0]).toBeGreaterThanOrEqual(reconnectBaseMs - 1);
  });
});

describe("a refusal", () => {
  it.each([400, 401, 403, 404])("with status %i ends the stream at once", async (status) => {
    const { stream, states } = follow([refuse(status)]);
    expect(await failure(stream)).toMatchObject({ status });
    expect(requests).toHaveLength(1);
    expect(states.at(-1)).toMatchObject({ state: "closed", error: { status } });
  });

  it.each([401, 403])("of the sign-in with status %i ends a stream that had been open", async (status) => {
    const { stream } = follow([send(change(1)), refuse(status), stay()]);
    expect(await failure(stream)).toMatchObject({ kind: "auth", status });
    expect(requests).toHaveLength(2);
  });

  it("says that streaming is turned off", async () => {
    const { stream } = follow([refuse(404, { type: "honua:capability-experimental-disabled", detail: "Not enabled" })]);
    expect(await failure(stream)).toMatchObject({
      kind: "capability",
      message: expect.stringMatching(/turned off.*Not enabled/),
    });
  });
});

it("lets go of the caller's signal once it has ended", async () => {
  const { signal } = new AbortController();
  const release = vi.spyOn(signal, "removeEventListener");
  const { stream } = follow([send()], { reconnect: false, signal });
  expect(await failure(stream)).toBeUndefined();
  expect(release).toHaveBeenCalledWith("abort", expect.any(Function));
});

describe("a reader", () => {
  const MANY = Array.from({ length: 1_500 }, (_, i) => change(i + 1));

  it("that falls behind gets the events that waited, and then an error", async () => {
    const { stream, states } = follow([stay(...MANY)]);
    let heard = 0;
    stream.on("delta", () => {
      heard += 1;
    });
    await vi.waitFor(() => expect(heard).toBe(MANY.length));
    const events = stream[Symbol.asyncIterator]();
    for (let id = 1; id <= 1_000; id += 1) expect((await events.next()).value.data.id).toBe(id);
    await expect(events.next()).rejects.toMatchObject({ code: "honua.stream.reader_behind" });
    expect(states.at(-1)).toMatchObject({ state: "closed", error: { code: "honua.stream.reader_behind" } });
    expect((await events.next()).done).toBe(true);
  });
});

describe("an app", () => {
  it("ends the stream with what its handler threw", async () => {
    const { stream } = follow([send(change(1))]);
    stream.on("delta", () => {
      throw new TypeError("a mistake in the app");
    });
    expect(await failure(stream)).toMatchObject({ message: "a mistake in the app" });
    expect(requests).toHaveLength(1);
  });

  it("closes the connection when it leaves its loop", async () => {
    let closed = false;
    const { stream } = follow([
      (response) => {
        response.on("close", () => {
          closed = true;
        });
        stay(change(1))(response);
      },
    ]);
    for await (const _event of stream) break;
    expect(stream.state).toBe("closed");
    await vi.waitFor(() => expect(closed).toBe(true));
  });
});
