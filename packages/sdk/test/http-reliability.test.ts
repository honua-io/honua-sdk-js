import { type HonuaOptions, createHonua } from "@honua/sdk";
import { clusterCollection } from "@honua/sdk/analytics";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createHttpTransport } from "../src/http.js";
import { type ScriptedFetch, finish, scriptFetch, settle } from "./support/scripted-fetch.js";
import { BUSY, OK, type Step, track } from "./support/scripted-steps.js";

const ORIGIN = "https://gis.example.org";
const REFUSED = { status: 401, body: { message: "Token expired" } };
const TOKEN_EXPIRED_IN_BODY = { body: { error: { code: 498, message: "Invalid token." } } };
const rateLimited = (retryAfter: string) => ({ status: 429, headers: { "Retry-After": retryAfter } });
const REPLY_DELAYS = [0, 50, 300];

let server: ScriptedFetch;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "Date"] });
  vi.spyOn(globalThis, "setTimeout");
});

afterEach(() => {
  vi.useRealTimers();
});

const pausedFor = (ms: number) => vi.mocked(setTimeout).mock.calls.some(([, duration]) => duration === ms);

function send(steps: readonly Step[], options: HonuaOptions = {}, request: object = {}) {
  server = scriptFetch(steps);
  return ask(options, request);
}

function ask(options: HonuaOptions, request: object = {}) {
  const transport = createHttpTransport({ baseUrl: ORIGIN, fetch: server.fetch, ...options });
  return track(transport.json("/answer", request));
}

const kindOf = (call: { readonly error?: any }) => call.error?.kind;

it.each([401, 403, 404, 500])("asks once when the server answers %i", async (status) => {
  const call = send([{ status, body: { message: "No" } }, OK]);
  await finish(call);
  expect(call.error).toMatchObject({ status, message: "No", retryable: false });
  expect(server.requests).toHaveLength(1);
});

it("waits as long as the server asks before it tries again", async () => {
  const call = send([rateLimited("3"), OK]);
  await settle();
  expect(pausedFor(3_000)).toBe(true);
  await vi.advanceTimersByTimeAsync(2_900);
  await settle();
  expect(server.requests).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(200);
  await settle();
  expect(call.value).toEqual(OK.body);
});

it.each([
  ["longer than any call should wait", "3600", {}],
  ["longer than the rest of the timeout", "5", { timeoutMs: 2_000 }],
])("reports a rate limit at once when the wait is %s", async (_case, wait, options) => {
  const call = send([rateLimited(wait), OK], options);
  await settle();
  expect(call.error).toMatchObject({ kind: "rate_limit", retryable: true, retryAfterMs: Number(wait) * 1000 });
  expect(server.requests).toHaveLength(1);
});

it("counts waits between attempts towards the timeout", async () => {
  const call = send([rateLimited("1"), "hang"], { timeoutMs: 2_500 });
  const elapsed = await finish(call);
  expect(kindOf(call)).toBe("timeout");
  expect(pausedFor(1_000)).toBe(true);
  expect(elapsed).toBe(2_500);
  expect(server.requests).toHaveLength(2);
});

it.each<[string, Step]>([
  ["a busy server", BUSY],
  ["a dropped connection", "reset"],
  ["a connection dropped halfway through the reply", "half-reset"],
])("tries again after %s, then reports it", async (_case, step) => {
  const recovered = send([step, step, OK]);
  await finish(recovered);
  expect(recovered.value).toEqual(OK.body);

  const failed = send([step, step, step, OK]);
  await finish(failed);
  expect(failed.error).toMatchObject({ kind: step === BUSY ? "http" : "network", retryable: true });
  expect(server.requests).toHaveLength(3);
});

it.each<[string, Step]>([
  ["with status 401", REFUSED],
  ["with a token error in a successful reply", TOKEN_EXPIRED_IN_BODY],
])("asks for a new token once when the server refuses it %s", async (_case, refusal) => {
  const token = vi.fn(async (refused?: { rejectedToken: string }) => (refused ? "fresh" : "stale"));
  const call = send([refusal, OK], { token, retries: 0 });
  await finish(call);
  expect(call.value).toEqual(OK.body);
  expect(token.mock.calls).toEqual([[], [{ rejectedToken: "stale" }]]);
  expect(server.requests.map(({ headers }) => headers.authorization)).toEqual(["Bearer stale", "Bearer fresh"]);

  const refusedAgain = send([refusal, refusal, OK], { token });
  await finish(refusedAgain);
  expect(kindOf(refusedAgain)).toBe("auth");
  expect(server.requests).toHaveLength(2);
});

it.each<[string, Step, HonuaOptions["token"]]>([
  ["the callback has no other token", REFUSED, () => "same"],
  ["the token is fixed", REFUSED, "same"],
  ["the user may not do this", { status: 403 }, () => String(Math.random())],
])("does not send the request again when %s", async (_case, step, token) => {
  const call = send([step, OK], { token });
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
  const call = send([REFUSED, OK], { token });
  await finish(call);
  expect(call.error).toMatchObject({ kind: "auth", code: "honua.auth.token_unavailable", retryable: false, cause });
  expect(token).toHaveBeenCalledTimes(tokens + 1);
  expect(server.requests).toHaveLength(tokens);
});

it.each(["Authorization", "authorization"])("sends only a request's own %s and does not renew it", async (name) => {
  const token = vi.fn((refused?: object) => (refused ? "fresh" : "stale"));
  const call = send([REFUSED, OK], { token }, { headers: { [name]: "Bearer own" } });
  await finish(call);
  expect(kindOf(call)).toBe("auth");
  expect(server.requests[0].headers.authorization).toBe("Bearer own");
  expect(server.requests).toHaveLength(1);
});

it("does not ask for a token that the request's own sign-in replaces", async () => {
  const token = vi.fn(async () => {
    throw new Error("Refresh service unavailable");
  });
  const call = send([OK], { token }, { headers: { authorization: "Bearer own" } });
  await finish(call);
  expect(call.error).toBeUndefined();
  expect(token).not.toHaveBeenCalled();
});

it("sends the client's token in place of a sign-in header of any letter case", async () => {
  await finish(send([OK], { token: "current", headers: { authorization: "Bearer fixed" } }));
  expect(server.requests[0].headers.authorization).toBe("Bearer current");
});

it("asks a token callback without a token once for a call", async () => {
  const token = vi.fn(() => undefined as unknown as string);
  await finish(send([BUSY, OK], { token }));
  expect(token).toHaveBeenCalledTimes(1);
  expect(server.requests).toHaveLength(2);
});

it("does not ask again when reading the reply fails", async () => {
  server = scriptFetch([OK, OK]);
  const transport = createHttpTransport({ fetch: server.fetch, baseUrl: ORIGIN });
  const call = track(transport.request("/answer", {}, async () => new DataView(new ArrayBuffer(1)).getUint32(0)));
  await finish(call);
  expect(call.error).toMatchObject({ code: "honua.reply.unreadable", retryable: false });
  expect(server.requests).toHaveLength(1);
});

it.each(
  REPLY_DELAYS.flatMap((delayMs): [string, number, { step: Step; replyCount: number }][] => [
    ["does not answer", delayMs, { step: "hang", replyCount: 0 }],
    ["stops halfway through its reply", delayMs, { step: "half-hang", replyCount: 1 }],
  ]),
)("ends at the timeout when the server %s, %i ms late", async (_what, delayMs, { step, replyCount }) => {
  server = scriptFetch([step, OK], delayMs);
  const call = ask({ timeoutMs: 1_000 });
  await vi.advanceTimersByTimeAsync(delayMs);
  await settle();
  expect(server.replyCount).toBe(replyCount);
  expect(delayMs + (await finish(call))).toBe(1_000);
  expect(call.error).toMatchObject({ kind: "timeout", timeoutMs: 1_000, receipt: { method: "GET" } });
  expect(call.error.receipt.url).toBe(`${ORIGIN}/answer`);
  expect(server.requests).toHaveLength(1);
});

it("ends at the timeout when no token arrives", async () => {
  const call = send([OK], { timeoutMs: 1_000, token: () => new Promise(() => {}) });
  await finish(call);
  expect(kindOf(call)).toBe("timeout");
  expect(server.requests).toHaveLength(0);
});

it("sends nothing when it is cancelled before the request", async () => {
  const call = send([OK], {}, { signal: AbortSignal.abort() });
  await settle();
  expect(call.error).toMatchObject({ name: "HonuaAbortError", kind: "aborted" });
  expect(server.requests).toHaveLength(0);
});

it.each(
  REPLY_DELAYS.flatMap((delayMs): [string, number, { steps: Step[]; replyCount: number; pauseMs?: number }][] => [
    ["while waiting for the reply", delayMs, { steps: ["hang"], replyCount: 0 }],
    ["while reading the reply", delayMs, { steps: ["half-hang"], replyCount: 1 }],
    ["between two attempts", delayMs, { steps: [rateLimited("5"), OK], replyCount: 1, pauseMs: 5_000 }],
  ]),
)("stops at once when cancelled %s, %i ms late", async (_when, delayMs, { steps, replyCount, pauseMs }) => {
  const controller = new AbortController();
  server = scriptFetch(steps, delayMs);
  const call = ask({}, { signal: controller.signal });
  await vi.advanceTimersByTimeAsync(delayMs);
  await settle();
  expect(server.replyCount).toBe(replyCount);
  if (pauseMs) expect(pausedFor(pauseMs)).toBe(true);
  expect(call.settled).toBe(false);
  controller.abort(new Error("moved on"));
  await vi.advanceTimersByTimeAsync(0);
  await settle();
  expect(call.settled).toBe(true);
  expect(call.error).toMatchObject({ name: "HonuaAbortError", kind: "aborted" });
  await vi.advanceTimersByTimeAsync(10_000);
  await settle();
  expect(server.requests).toHaveLength(1);
});

it("does not ask again for a reply it cannot read", async () => {
  const call = send([{ body: '{"answer": 4' }, OK]);
  await finish(call);
  expect(call.error).toMatchObject({ code: "honua.reply.unreadable", retryable: false, receipt: { method: "GET" } });
  expect(server.requests).toHaveLength(1);
});

it.each<[string, Step]>([
  ["the connection drops", "reset"],
  ["the server is busy", BUSY],
  ["the reply stops halfway", "half-reset"],
])("sends an edit once when %s", async (_case, step) => {
  server = scriptFetch([step, { body: { addResults: [{ objectId: 1, success: true }] } }]);
  const client = createHonua({ fetch: server.fetch, baseUrl: ORIGIN, retries: 5 });
  const adds = [{ type: "Feature" as const, geometry: null, properties: { name: "Park" } }];
  const call = track(client.layer("parks", 0).applyEdits({ adds }));
  await finish(call);
  expect(call.error).toMatchObject({ code: "honua.edit.indeterminate" });
  expect(server.requests).toHaveLength(1);
});

it("repeats a POST only when its caller says it may be repeated", async () => {
  const post = { method: "POST", body: "{}" };
  await finish(send([BUSY, OK], {}, post));
  expect(server.requests).toHaveLength(1);
  await finish(send([BUSY, OK], {}, { ...post, retries: 1 }));
  expect(server.requests).toHaveLength(2);

  server = scriptFetch([BUSY, { body: { features: [] } }]);
  const client = createHonua({ fetch: server.fetch, baseUrl: ORIGIN });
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
  server = scriptFetch(steps);
  const client = createHonua({ fetch: server.fetch, retries: 0 });
  const source = await client.open(`${ORIGIN}/ogc/features/collections/parks/items`);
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
  server = scriptFetch([items(1), item(1), items(2), BUSY, items(2), item(2)]);
  const source = await createHonua({ fetch: server.fetch, retries: 0 }).open({
    url: `${ORIGIN}/stac`,
    protocol: "stac",
  });
  const first = await source.query();
  await expect(first.nextPage?.()).rejects.toMatchObject({ status: 503 });
  expect((await first.nextPage?.())?.features.map(({ id }) => id)).toEqual([2]);
});

it("ends with an error when a page links back to an earlier one", async () => {
  const first = await firstPage([page(1, "?after=1"), page(2, "?after=1")]);
  for (let attempt = 0; attempt < 2; attempt += 1)
    await expect(first.nextPage?.()).rejects.toThrow("Repeated pagination link");
});
