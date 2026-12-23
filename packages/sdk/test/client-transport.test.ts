import { HonuaAbortError, HonuaAuthError, type HonuaOptions, HonuaTimeoutError, createHonua } from "@honua/sdk";
import { openStaticCatalog } from "@honua/sdk/cloud-native";
import { createGeocoder } from "@honua/sdk/geocoding";
import { expect, it, vi } from "vitest";
import { kindNames, sendRequestKind } from "./support/request-kinds.js";

const EVERY_KIND = kindNames(() => true);
const BOUNDED = kindNames(({ live, unknownWhenLost }) => !live && !unknownWhenLost);
const ROOT = "https://gis.example.org";

/** Replies whose headers arrive while the body never does, until the request is cancelled. */
const stalledBody = vi.fn<typeof fetch>(async (_url, init) => {
  const body = new ReadableStream({
    start(controller) {
      init?.signal?.addEventListener("abort", () => controller.error(init.signal?.reason));
    },
  });
  return new Response(body, { headers: { "Accept-Ranges": "bytes", "Content-Length": "64" } });
});

const failure = (name: (typeof EVERY_KIND)[number], options: HonuaOptions, signal?: AbortSignal) =>
  sendRequestKind(name, { root: ROOT, options: { baseUrl: ROOT, retries: 0, ...options }, signal }).then(
    () => undefined,
    (error: unknown) => error,
  );

it.each(EVERY_KIND)("%s signs in as the client and reports a refusal as a sign-in error", async (name) => {
  const keys: unknown[] = [];
  const refuse: typeof fetch = async (_url, init) => {
    keys.push(new Headers(init?.headers).get("x-api-key"));
    return Response.json({ message: "Sign in first" }, { status: 401 });
  };
  expect(await failure(name, { fetch: refuse, apiKey: "secret-key" })).toBeInstanceOf(HonuaAuthError);
  expect(new Set(keys)).toEqual(new Set(["secret-key"]));
});

it.each(BOUNDED)("%s gives up after the client's timeout", async (name) => {
  expect(await failure(name, { fetch: stalledBody, timeoutMs: 20 })).toBeInstanceOf(HonuaTimeoutError);
});

it.each(BOUNDED)("%s stops when the caller cancels", async (name) => {
  const caller = new AbortController();
  setTimeout(() => caller.abort(), 20);
  expect(await failure(name, { fetch: stalledBody }, caller.signal)).toBeInstanceOf(HonuaAbortError);
});

it("an edit without a reply says its outcome is unknown", async () => {
  expect(await failure("feature edit", { fetch: stalledBody, timeoutMs: 20 })).toMatchObject({
    code: "honua.edit.indeterminate",
  });
});

it("a live stream ends quietly when the caller cancels", async () => {
  const caller = new AbortController();
  setTimeout(() => caller.abort(), 20);
  expect(await failure("event stream", { fetch: stalledBody }, caller.signal)).toBeUndefined();
});

it.each(["https://gis.example.org", { baseUrl: ROOT }, { request: fetch, baseUrl: ROOT }])(
  "accepts only a client, not %j",
  (standIn) => {
    expect(() => createGeocoder(standIn as never)).toThrow(/createHonua/);
  },
);

it("keeps one client's settings apart from another's", async () => {
  const seen: unknown[] = [];
  const reply: typeof fetch = async (_url, init) => {
    seen.push(new Headers(init?.headers).get("x-api-key"));
    return Response.json({ candidates: [] });
  };
  const clients = ["first", "second"].map((apiKey) => createHonua({ baseUrl: ROOT, apiKey, fetch: reply }));
  for (const client of clients) await createGeocoder(client).forward("park");
  expect(seen).toEqual(["first", "second"]);
});

it("stops opening a catalogue that is cancelled while its companion documents load", async () => {
  const controller = new AbortController();
  const fetch: typeof globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("catalog.json")) return Response.json({ id: "parks", type: "Catalog", links: [] });
    controller.abort();
    return stalledBody(url, init);
  };
  const opening = openStaticCatalog(createHonua({ fetch }), `${ROOT}/catalog.json`, { signal: controller.signal });
  await expect(opening).rejects.toBeInstanceOf(HonuaAbortError);
});

it("leaves no listener on the caller's signal after a finished request", async () => {
  const { signal } = new AbortController();
  const added = vi.spyOn(signal, "addEventListener");
  const removed = vi.spyOn(signal, "removeEventListener");
  const fetch: typeof globalThis.fetch = async () =>
    new Response("tiny", { headers: { "Accept-Ranges": "bytes", "Content-Length": "4" } });
  await failure("GeoParquet ranges", { fetch }, signal);
  expect(added).toHaveBeenCalled();
  expect(removed.mock.calls.length).toBe(added.mock.calls.length);
});
