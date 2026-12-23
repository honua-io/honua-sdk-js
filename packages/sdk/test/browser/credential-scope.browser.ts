import { resolve } from "node:path";
import { type Browser, type Page, chromium } from "@playwright/test";
import { build } from "esbuild";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type RecordingServer, startRecordingServer } from "../support/recording-servers.js";
import { type RequestKindName, kindNames } from "../support/request-kinds.js";
import { carriesSecret, isSignedIn } from "../support/sign-in.js";
import type { PageRequest } from "./page.js";

let browser: Browser;
let page: Page;
let pageContent: Parameters<typeof startRecordingServer>[1];
let configured: RecordingServer;
let other: RecordingServer;
let app: RecordingServer;

beforeAll(async () => {
  const { outputFiles } = await build({
    entryPoints: [resolve(import.meta.dirname, "page.ts")],
    alias: { "@honua/sdk": resolve(import.meta.dirname, "../../src") },
    bundle: true,
    format: "esm",
    target: "es2022",
    write: false,
  });
  const script = outputFiles[0].contents;
  pageContent = {
    "/page": () => ({
      headers: { "Content-Type": "text/html" },
      body: '<!doctype html><link rel="icon" href="data:,"><script type="module" src="/page.js"></script>',
    }),
    "/page.js": () => ({ headers: { "Content-Type": "text/javascript" }, body: script }),
  };
  browser = await chromium.launch();
});
afterAll(() => browser?.close());

beforeEach(async () => {
  configured = await startRecordingServer(() => other.origin, pageContent);
  other = await startRecordingServer(() => configured.origin);
  app = await startRecordingServer(() => other.origin, pageContent);
  page = await browser.newPage();
});
afterEach(async () => {
  await page.close();
  await Promise.all([configured.close(), other.close(), app.close()]);
});

async function send(pageServer: RecordingServer, request: Omit<PageRequest, "baseUrl"> & { baseUrl?: string }) {
  await page.goto(`${pageServer.origin}/page`);
  configured.requests.length = 0;
  return page.evaluate(
    (args) => (globalThis as unknown as { send(args: PageRequest): Promise<string | null> }).send(args),
    { baseUrl: request.root, ...request },
  );
}

const addresses = kindNames(({ target }) => target === "address");
const everyKind = kindNames(() => true);
const links = kindNames(({ followsLinks }) => Boolean(followsLinks));
const reads = kindNames(({ writes }) => !writes);
const writes = kindNames((kind) => Boolean(kind.writes));
const ownHeaders = kindNames((kind) => Boolean(kind.ownHeaders));

const expectSignedIn = () => {
  expect(configured.requests).not.toHaveLength(0);
  expect(configured.requests.filter((request) => !isSignedIn(request))).toEqual([]);
};
const expectNoSecrets = () => {
  expect(other.requests).not.toHaveLength(0);
  expect(other.requests.filter(carriesSecret)).toEqual([]);
};

const PAGE_SERVERS: [string, () => RecordingServer][] = [
  ["the configured server", () => configured],
  ["another origin", () => app],
];

describe.each(PAGE_SERVERS)("a page served from %s", (_label, pageServer) => {
  it.each(everyKind)("signs in %s", async (name) => {
    expect(await send(pageServer(), { name, root: configured.origin, credentials: "all" })).toBeNull();
    expectSignedIn();
  });

  it.each(addresses)("keeps sign-in details off %s opened on another host", async (name) => {
    const request = { name, root: other.origin, baseUrl: configured.origin, credentials: "all" } as const;
    expect(await send(pageServer(), request)).toBeNull();
    expectNoSecrets();
  });

  it.each(links)("keeps sign-in details off links to another host in %s", async (name) => {
    expect(await send(pageServer(), { name, root: `${configured.origin}/linked`, credentials: "all" })).toBeNull();
    expectSignedIn();
    expectNoSecrets();
  });
});

describe.each(PAGE_SERVERS)("a redirect to another host on a page served from %s", (_label, pageServer) => {
  it.each(reads)("does not follow a redirect of %s to another host with an API key", async (name) => {
    const error = await send(pageServer(), { name, root: `${configured.origin}/moved`, credentials: "all" });
    expect(error).toMatch(/redirect/i);
    expect(other.requests).toEqual([]);
  });

  it.each(reads)("follows a redirect of %s to another host without the bearer token", async (name) => {
    expect(await send(pageServer(), { name, root: `${configured.origin}/moved`, credentials: "bearer" })).toBeNull();
    expect(configured.requests.every(carriesSecret)).toBe(true);
    expectNoSecrets();
  });

  it.each(writes)("does not send %s again after a redirect", async (name) => {
    const error = await send(pageServer(), { name, root: `${configured.origin}/moved`, credentials: "all" });
    expect(error).toMatch(/redirect/i);
    expect(configured.requests).toHaveLength(1);
    expect(other.requests).toEqual([]);
  });

  it.each(ownHeaders)("keeps the headers of one source off a redirect of %s to another host", async (name) => {
    await send(pageServer(), { name, root: `${configured.origin}/moved`, credentials: "source" });
    expect(configured.requests).not.toHaveLength(0);
    expect(configured.requests.every(carriesSecret)).toBe(true);
    expect(other.requests).toEqual([]);
  });
});

it.each(PAGE_SERVERS)("resumes a stream redirected to another host on a page from %s", async (_label, pageServer) => {
  await page.goto(`${pageServer().origin}/page`);
  const request = { root: `${configured.origin}/moved`, credentials: "bearer" } as const;
  const cursors = await page.evaluate(
    (args) => (globalThis as unknown as { readTwice(args: object): Promise<unknown> }).readTwice(args),
    request,
  );
  expect(cursors).toEqual(["place-1", "place-1"]);
  expect(other.requests.slice(0, 2).map(({ headers }) => headers["last-event-id"])).toEqual([undefined, "place-1"]);
  expectNoSecrets();
});

describe("a page without a configured server", () => {
  const send = (address: string) =>
    page.evaluate((args) => (globalThis as unknown as { send(args: PageRequest): Promise<string | null> }).send(args), {
      name: "geojson",
      root: address,
      credentials: "all",
    } as const);

  it("signs in to its own origin and not to the address of a base element", async () => {
    await page.goto(`${configured.origin}/page`);
    await page.evaluate((href) => {
      document.head.append(Object.assign(document.createElement("base"), { href }));
    }, other.origin);
    configured.requests.length = 0;
    expect(await send(other.origin)).toBeNull();
    expect(await send(configured.origin)).toBeNull();
    expectNoSecrets();
    expectSignedIn();
  });
});

describe("a redirect within the configured server", () => {
  const redirected = (name: RequestKindName, credentials: PageRequest["credentials"]) => ({
    name,
    root: `${configured.origin}/stay`,
    credentials,
  });
  const reachedFinalAddress = () => configured.requests.some(({ path }) => !path.startsWith("/stay"));

  it.each(reads)("stays signed in for %s on a page from the same origin", async (name) => {
    expect(await send(configured, redirected(name, "all"))).toBeNull();
    expectSignedIn();
    expect(reachedFinalAddress()).toBe(true);
  });

  it.each(reads)("keeps the bearer token for %s on a page from another origin", async (name) => {
    expect(await send(app, redirected(name, "bearer"))).toBeNull();
    expect(configured.requests.every(carriesSecret)).toBe(true);
    expect(reachedFinalAddress()).toBe(true);
  });

  it("explains why an API key cannot follow it on a page from another origin", async () => {
    const error = await send(app, redirected("export", "all"));
    expect(error).toMatch(/final address.*bearer token.*same origin/);
    expect(reachedFinalAddress()).toBe(false);
  });
});
