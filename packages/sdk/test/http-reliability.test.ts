import { type HonuaOptions, createHonua } from "@honua/sdk";
import { clusterCollection } from "@honua/sdk/analytics";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createHttpTransport } from "../src/http.js";
import { type ScriptedServer, type Step, startScriptedServer } from "./support/scripted-server.js";

const OK = { body: { answer: 42 } };
const BUSY = { status: 503, body: { message: "Busy" } };
const REFUSED = { status: 401, body: { message: "Token expired" } };
const TOKEN_EXPIRED_IN_BODY = { body: { error: { code: 498, message: "Invalid token." } } };
const rateLimited = (retryAfter: string) => ({ status: 429, headers: { "Retry-After": retryAfter } });

/** The fake clock outruns a slow socket, so a client has no timeout unless the test is about one. */
const NO_TIMEOUT = { timeoutMs: 0 };

let server: ScriptedServer;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "Date"] });
  vi.spyOn(globalThis, "setTimeout");
});

afterEach(async () => {
  vi.useRealTimers();
  await server?.close();
});

/** Tells by the real clock, which is not faked, when a test has waited long enough for the network. */
function patience(ms = 4_000): () => boolean {
  const end = process.hrtime.bigint() + BigInt(ms) * 1_000_000n;
  return () => process.hrtime.bigint() < end;
}

/** Let real network events happen without moving the fake clock. */
async function until(reached: () => boolean): Promise<void> {
  const mayWait = patience();
  while (!reached() && mayWait()) await turns(1);
  expect(reached()).toBe(true);
}

/** Let real network events happen until the call has begun to wait this long before its next attempt. */
const untilPausedFor = (ms: number) =>
  until(() => vi.mocked(setTimeout).mock.calls.some(([, duration]) => duration === ms));

const turns = async (count: number) => {
  for (let turn = 0; turn < count; turn += 1) await new Promise((resolve) => setImmediate(resolve));
};

function track<T>(work: Promise<T>) {
  const call: { value?: T; error?: any; settled: boolean } = { settled: false };
  work.then(
    (value) => Object.assign(call, { value, settled: true }),
    (error) => Object.assign(call, { error, settled: true }),
  );
  return call;
}

/** Move the clock whenever the call waits, and report how much time it took. */
async function finish(call: { readonly settled: boolean }, stepMs = 50): Promise<number> {
  const start = performance.now();
  const mayWait = patience();
  while (!call.settled && mayWait()) {
    await turns(20);
    if (!call.settled) await vi.advanceTimersByTimeAsync(stepMs);
  }
  expect(call.settled).toBe(true);
  return performance.now() - start;
}

async function send(steps: readonly Step[], options: HonuaOptions = {}, request: object = {}) {
  server = await startScriptedServer(steps);
  const transport = createHttpTransport({ baseUrl: server.origin, ...NO_TIMEOUT, ...options });
  return track(transport.json("/answer", request));
}

const kindOf = (call: { readonly error?: any }) => call.error?.kind;

it.each([401, 403, 404, 500])("asks once when the server answers %i", async (status) => {
  const call = await send([{ status, body: { message: "No" } }, OK]);
  await finish(call);
  expect(call.error).toMatchObject({ status, message: "No", retryable: false });
  expect(server.requests).toHaveLength(1);
});

it("waits as long as the server asks before it tries again", async () => {
  const call = await send([rateLimited("3"), OK]);
  await untilPausedFor(3_000);
  await vi.advanceTimersByTimeAsync(2_900);
  await turns(200);
  expect(server.requests).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(200);
  await until(() => call.settled);
  expect(call.value).toEqual(OK.body);
});

it.each([
  ["longer than any call should wait", "3600", {}],
  ["longer than the rest of the timeout", "5", { timeoutMs: 2_000 }],
])("reports a rate limit at once when the wait is %s", async (_case, wait, options) => {
  const call = await send([rateLimited(wait), OK], options);
  await until(() => call.settled);
  expect(call.error).toMatchObject({ kind: "rate_limit", retryable: true, retryAfterMs: Number(wait) * 1000 });
  expect(server.requests).toHaveLength(1);
});

it("counts waits between attempts towards the timeout", async () => {
  const call = await send([rateLimited("1"), "hang"], { timeoutMs: 2_500 });
  await untilPausedFor(1_000);
  await vi.advanceTimersByTimeAsync(1_000);
  await until(() => server.requests.length === 2);
  const elapsed = await finish(call);
  expect(kindOf(call)).toBe("timeout");
  expect(elapsed).toBeGreaterThanOrEqual(1_400);
  expect(elapsed).toBeLessThanOrEqual(1_600);
  expect(server.requests).toHaveLength(2);
});

it.each<[string, Step]>([
  ["a busy server", BUSY],
  ["a dropped connection", "reset"],
  ["a connection dropped halfway through the reply", "half-reset"],
])("tries again after %s, then reports it", async (_case, step) => {
  const recovered = await send([step, step, OK]);
  await finish(recovered);
  expect(recovered.value).toEqual(OK.body);
  await server.close();

  const failed = await send([step, step, step, OK]);
  await finish(failed);
  expect(failed.error).toMatchObject({ kind: step === BUSY ? "http" : "network", retryable: true });
  expect(server.requests).toHaveLength(3);
});

it.each<[string, Step]>([
  ["with status 401", REFUSED],
  ["with a token error in a successful reply", TOKEN_EXPIRED_IN_BODY],
])("asks for a new token once when the server refuses it %s", async (_case, refusal) => {
  const token = vi.fn(async (refused?: { rejectedToken: string }) => (refused ? "fresh" : "stale"));
  const call = await send([refusal, OK], { token, retries: 0 });
  await finish(call);
  expect(call.value).toEqual(OK.body);
  expect(token.mock.calls).toEqual([[], [{ rejectedToken: "stale" }]]);
  expect(server.requests.map(({ headers }) => headers.authorization)).toEqual(["Bearer stale", "Bearer fresh"]);
  await server.close();

  const refusedAgain = await send([refusal, refusal, OK], { token });
  await finish(refusedAgain);
  expect(kindOf(refusedAgain)).toBe("auth");
  expect(server.requests).toHaveLength(2);
});

it.each<[string, Step, HonuaOptions["token"]]>([
  ["the callback has no other token", REFUSED, () => "same"],
  ["the token is fixed", REFUSED, "same"],
  ["the user may not do this", { status: 403 }, () => String(Math.random())],
])("does not send the request again when %s", async (_case, step, token) => {
  const call = await send([step, OK], { token });
  await finish(call);
  expect(kindOf(call)).toBe("auth");
  expect(server.requests).toHaveLength(1);
});

it.each([0, 1])("reports a token callback that fails after %i tokens without sending more", async (tokens) => {
  const cause = new Error("Refresh service unavailable");
  const token = vi.fn(async () => {
    if (token.mock.calls.length > tokens) throw cause;
    return "stale";
  });
  const call = await send([REFUSED, OK], { token });
  await finish(call);
  expect(call.error).toMatchObject({ kind: "auth", code: "honua.auth.token_unavailable", retryable: false, cause });
  expect(token).toHaveBeenCalledTimes(tokens + 1);
  expect(server.requests).toHaveLength(tokens);
});

it.each(["Authorization", "authorization"])("sends only a request's own %s and does not renew it", async (name) => {
  const token = vi.fn((refused?: object) => (refused ? "fresh" : "stale"));
  const call = await send([REFUSED, OK], { token }, { headers: { [name]: "Bearer own" } });
  await finish(call);
  expect(kindOf(call)).toBe("auth");
  expect(server.requests[0].headers.authorization).toBe("Bearer own");
  expect(server.requests).toHaveLength(1);
});

it("does not ask for a token that the request's own sign-in replaces", async () => {
  const token = vi.fn(async () => {
    throw new Error("Refresh service unavailable");
  });
  const call = await send([OK], { token }, { headers: { authorization: "Bearer own" } });
  await finish(call);
  expect(call.error).toBeUndefined();
  expect(token).not.toHaveBeenCalled();
});

it("sends the client's token in place of a sign-in header of any letter case", async () => {
  await finish(await send([OK], { token: "current", headers: { authorization: "Bearer fixed" } }));
  expect(server.requests[0].headers.authorization).toBe("Bearer current");
});

it("asks a token callback without a token once for a call", async () => {
  const token = vi.fn(() => undefined as unknown as string);
  await finish(await send([BUSY, OK], { token }));
  expect(token).toHaveBeenCalledTimes(1);
  expect(server.requests).toHaveLength(2);
});

it("does not ask again when reading the reply fails", async () => {
  server = await startScriptedServer([OK, OK]);
  const transport = createHttpTransport({ baseUrl: server.origin, ...NO_TIMEOUT });
  const call = track(transport.request("/answer", {}, async () => new DataView(new ArrayBuffer(1)).getUint32(0)));
  await finish(call);
  expect(call.error).toMatchObject({ code: "honua.reply.unreadable", retryable: false });
  expect(server.requests).toHaveLength(1);
});

it.each<[string, Step]>([
  ["does not answer", "hang"],
  ["stops halfway through its reply", "half-hang"],
])("ends at the timeout when the server %s", async (_case, step) => {
  const call = await send([step, OK], { timeoutMs: 1_000 });
  const elapsed = await finish(call);
  expect(call.error).toMatchObject({ kind: "timeout", timeoutMs: 1_000, receipt: { method: "GET" } });
  expect(call.error.receipt.url).toBe(`${server.origin}/answer`);
  expect(elapsed).toBeLessThanOrEqual(1_050);
  expect(server.requests).toHaveLength(1);
});

it("ends at the timeout when no token arrives", async () => {
  const call = await send([OK], { timeoutMs: 1_000, token: () => new Promise(() => {}) });
  await finish(call);
  expect(kindOf(call)).toBe("timeout");
  expect(server.requests).toHaveLength(0);
});

it.each<[string, readonly Step[], { requests: number; pauseMs?: number }]>([
  ["before the request", [OK], { requests: 0 }],
  ["while waiting for the reply", ["hang"], { requests: 1 }],
  ["while reading the reply", ["half-hang"], { requests: 1 }],
  ["between two attempts", [rateLimited("5"), OK], { requests: 1, pauseMs: 5_000 }],
])("stops at once when cancelled %s", async (_case, steps, { requests, pauseMs }) => {
  const controller = new AbortController();
  if (!requests) controller.abort();
  const call = await send(steps, {}, { signal: controller.signal });
  await until(() => server.requests.length === requests);
  await (pauseMs ? untilPausedFor(pauseMs) : turns(300));
  expect(call.settled).toBe(!requests);
  controller.abort(new Error("moved on"));
  await until(() => call.settled);
  expect(call.error).toMatchObject({ name: "HonuaAbortError", kind: "aborted" });
  await vi.advanceTimersByTimeAsync(10_000);
  await turns(100);
  expect(server.requests).toHaveLength(requests);
});

it("does not ask again for a reply it cannot read", async () => {
  const call = await send([{ body: '{"answer": 4' }, OK]);
  await finish(call);
  expect(call.error).toMatchObject({ code: "honua.reply.unreadable", retryable: false, receipt: { method: "GET" } });
  expect(server.requests).toHaveLength(1);
});

it.each<[string, Step]>([
  ["the connection drops", "reset"],
  ["the server is busy", BUSY],
  ["the reply stops halfway", "half-reset"],
])("sends an edit once when %s", async (_case, step) => {
  server = await startScriptedServer([step, { body: { addResults: [{ objectId: 1, success: true }] } }]);
  const client = createHonua({ baseUrl: server.origin, retries: 5, ...NO_TIMEOUT });
  const adds = [{ type: "Feature" as const, geometry: null, properties: { name: "Park" } }];
  const call = track(client.layer("parks", 0).applyEdits({ adds }));
  await finish(call);
  expect(call.error).toMatchObject({ code: "honua.edit.indeterminate" });
  expect(server.requests).toHaveLength(1);
});

it("repeats a POST only when its caller says it may be repeated", async () => {
  const post = { method: "POST", body: "{}" };
  await finish(await send([BUSY, OK], {}, post));
  expect(server.requests).toHaveLength(1);
  await server.close();
  await finish(await send([BUSY, OK], {}, { ...post, retries: 1 }));
  expect(server.requests).toHaveLength(2);
  await server.close();

  server = await startScriptedServer([BUSY, { body: { features: [] } }]);
  const client = createHonua({ baseUrl: server.origin, ...NO_TIMEOUT });
  await finish(track(clusterCollection(client, "parks", { algorithm: "kmeans", k: 2 })));
  expect(server.requests.map(({ method }) => method)).toEqual(["POST", "POST"]);
});

const page = (id: number, next?: string): Step => ({
  body: {
    type: "FeatureCollection",
    features: [{ type: "Feature", id, geometry: null, properties: {} }],
    links: next ? [{ rel: "next", href: next }] : [],
  },
});

async function firstPage(steps: readonly Step[]) {
  server = await startScriptedServer(steps);
  const client = createHonua({ retries: 0 });
  const source = await client.open(`${server.origin}/ogc/features/collections/parks/items`);
  return source.query();
}

it("lets the caller ask again for a page that failed", async () => {
  const first = await firstPage([page(1, "?after=1"), BUSY, page(2)]);
  await expect(first.nextPage?.()).rejects.toMatchObject({ status: 503 });
  const second = await first.nextPage?.();
  expect(second?.features.map(({ id }) => id)).toEqual([2]);
  expect(await first.nextPage?.()).toBe(second);
  expect(server.requests).toHaveLength(3);
});

it("lets the caller ask again for a page whose items failed", async () => {
  const items = (id: number): Step => ({
    body: {
      links: [{ rel: "item", href: `/item-${id}.json` }, ...(id === 1 ? [{ rel: "next", href: "?after=1" }] : [])],
    },
  });
  const item = (id: number): Step => ({ body: { type: "Feature", id, geometry: null, properties: {} } });
  server = await startScriptedServer([items(1), item(1), items(2), BUSY, items(2), item(2)]);
  const source = await createHonua({ retries: 0 }).open({ url: `${server.origin}/stac`, protocol: "stac" });
  const first = await source.query();
  await expect(first.nextPage?.()).rejects.toMatchObject({ status: 503 });
  expect((await first.nextPage?.())?.features.map(({ id }) => id)).toEqual([2]);
});

it("ends with an error when a page links back to an earlier one", async () => {
  const first = await firstPage([page(1, "?after=1"), page(2, "?after=1")]);
  for (let attempt = 0; attempt < 2; attempt += 1)
    await expect(first.nextPage?.()).rejects.toThrow("Repeated pagination link");
});
