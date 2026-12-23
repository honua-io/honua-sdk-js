import { HonuaError, createHonua } from "@honua/sdk";
import { openLayerBundle, openStaticCatalog } from "@honua/sdk/cloud-native";
import { queryAll } from "@honua/sdk/query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type RecordingServer, startRecordingServer } from "./support/recording-servers.js";
import { REQUEST_KINDS, type RequestKindName, kindNames, sendRequestKind } from "./support/request-kinds.js";
import { SIGN_IN, SOURCE_HEADERS, carriesSecret, isSignedIn } from "./support/sign-in.js";

let configured: RecordingServer;
let other: RecordingServer;

beforeEach(async () => {
  configured = await startRecordingServer(() => other.origin);
  other = await startRecordingServer(() => configured.origin);
});

afterEach(() => Promise.all([configured.close(), other.close()]));

const addresses = kindNames(({ target }) => target === "address");
const clientReads = kindNames(({ target, writes }) => target !== "standalone" && !writes);
const clientKinds = kindNames(({ target }) => target !== "standalone");
const clientLinks = kindNames(({ target, followsLinks }) => target !== "standalone" && Boolean(followsLinks));
const writes = kindNames((kind) => Boolean(kind.writes));
const sourceHeaderReads = kindNames(
  (kind) => !kind.writes && ![REQUEST_KINDS.geocoding, REQUEST_KINDS.administration].includes(kind as never),
);
const sourceHeaderLinks = sourceHeaderReads.filter((name) => "followsLinks" in REQUEST_KINDS[name]);

const signIn = (name: RequestKindName, root: string, baseUrl = root) =>
  sendRequestKind(name, { root, options: { ...SIGN_IN, baseUrl } });
const withSourceHeaders = (name: RequestKindName, root: string) =>
  sendRequestKind(name, { root, options: { baseUrl: root, retries: 0 }, headers: SOURCE_HEADERS });

const expectSignedIn = (server: RecordingServer) => {
  expect(server.requests).not.toHaveLength(0);
  expect(server.requests.filter((request) => !isSignedIn(request))).toEqual([]);
};
const expectNoSecrets = (server: RecordingServer) => {
  expect(server.requests).not.toHaveLength(0);
  expect(server.requests.filter(carriesSecret)).toEqual([]);
};
const expectSourceHeaders = (server: RecordingServer) => {
  expect(server.requests).not.toHaveLength(0);
  expect(server.requests.filter(({ headers }) => headers["x-source-key"] !== "secret-source")).toEqual([]);
};

describe("sign-in details", () => {
  it.each(clientKinds)("sign in %s on the configured server", async (name) => {
    await signIn(name, configured.origin);
    expectSignedIn(configured);
  });

  it.each(addresses)("stay off %s opened on another host", async (name) => {
    await signIn(name, other.origin, configured.origin);
    expectNoSecrets(other);
  });

  it.each(clientLinks)("stay off links to another host in %s", async (name) => {
    await signIn(name, `${configured.origin}/linked`);
    expectSignedIn(configured);
    expectNoSecrets(other);
  });

  it.each(clientReads)("stay off a redirect of %s to another host", async (name) => {
    await signIn(name, `${configured.origin}/moved`);
    expectSignedIn(configured);
    expectNoSecrets(other);
  });

  it.each(clientReads)("follow a redirect of %s within the configured server", async (name) => {
    await signIn(name, `${configured.origin}/stay`);
    expectSignedIn(configured);
    expect(configured.requests.some(({ path }) => !path.startsWith("/stay"))).toBe(true);
  });
});

describe("the configured origin", () => {
  it("is the only one that asks the token callback", async () => {
    const token = vi.fn(() => "secret-token");
    await using client = createHonua({ baseUrl: configured.origin, token });
    await (await client.open(`${other.origin}/places.geojson`)).query();
    expect(token).not.toHaveBeenCalled();
  });

  it("matches no absolute address when no server is configured", async () => {
    await using client = createHonua(SIGN_IN);
    await (await client.open(`${other.origin}/places.geojson`)).query();
    expectNoSecrets(other);
  });

  it("does not match an address that only starts like it", async () => {
    const urls: string[] = [];
    const secrets: boolean[] = [];
    const fetchImpl: typeof fetch = async (url, init) => {
      urls.push(String(url));
      secrets.push(carriesSecret({ headers: init?.headers as Record<string, string> }));
      return Response.json({ type: "FeatureCollection", features: [] });
    };
    await using client = createHonua({ ...SIGN_IN, baseUrl: "https://maps.example", fetch: fetchImpl });
    for (const address of [
      "https://maps.example.evil.test/a.geojson",
      "https://maps.example@evil.test/a.geojson",
      "https://maps.example:8443/a.geojson",
      "http://maps.example/a.geojson",
      "https://MAPS.example:443/a.geojson",
    ]) {
      await (await client.open(address)).query();
    }
    expect(urls).toHaveLength(5);
    expect(secrets).toEqual([false, false, false, false, true]);
  });
});

describe("a redirected write", () => {
  it.each(writes)("is not sent again for %s", async (name) => {
    for (const prefix of ["moved", "stay"]) {
      configured.requests.length = 0;
      const attempt = signIn(name, `${configured.origin}/${prefix}`);
      await expect(attempt).rejects.toThrow(/redirect/i);
      await expect(attempt).rejects.toBeInstanceOf(HonuaError);
      expect(configured.requests).toHaveLength(1);
      expect(other.requests).toEqual([]);
    }
  });
});

describe("headers set on one source", () => {
  it.each(sourceHeaderReads)("reach the source for %s", async (name) => {
    await withSourceHeaders(name, other.origin);
    expectSourceHeaders(other);
  });

  it("travel with server statistics", async () => {
    await withSourceHeaders("server statistics", other.origin);
    expect(other.requests.map(({ path }) => path)).toEqual([expect.stringContaining("outStatistics")]);
  });

  it.each(sourceHeaderReads)("stay off a redirect of %s to another host", async (name) => {
    await withSourceHeaders(name, `${configured.origin}/moved`);
    expectSourceHeaders(configured);
    expectNoSecrets(other);
  });

  it.each(sourceHeaderLinks)("stay off links to another host in %s", async (name) => {
    await withSourceHeaders(name, `${configured.origin}/linked`);
    expectSourceHeaders(configured);
    expectNoSecrets(other);
  });
});

describe("headers set on a catalogue or bundle", () => {
  it("reach an asset on another host when they are set on that asset", async () => {
    const catalog = await openStaticCatalog(`${configured.origin}/linked/catalog.json`, { includeDocs: false });
    const source = await catalog.openAsset(catalog.assets[0], undefined, { headers: SOURCE_HEADERS });
    other.requests.length = 0;
    if ("query" in source) await source.query();
    expectSourceHeaders(other);
  });

  it("reach only the data origin of a bundle without a document address", async () => {
    const assets = {
      grid: { href: `${other.origin}/grid.zarr` },
      data: { href: `${configured.origin}/places.geojson` },
    };
    await (await openLayerBundle({ assets }, undefined, { headers: SOURCE_HEADERS })).query();
    expectSourceHeaders(configured);
    expectNoSecrets(other);
  });

  it("stay separate from the client that opens a catalogue entry", async () => {
    const catalog = await openStaticCatalog(`${other.origin}/linked/catalog.json`, {
      headers: SOURCE_HEADERS,
      includeDocs: false,
    });
    await using client = createHonua({ ...SIGN_IN, baseUrl: configured.origin });
    configured.requests.length = 0;
    const source = await catalog.openAsset(catalog.assets[0], client);
    if ("query" in source) await source.query();
    expectSignedIn(configured);
    expect(configured.requests.some(({ headers }) => "x-source-key" in headers)).toBe(false);
  });
});

describe("redirects", () => {
  it("keep a stream's resume cursor on the origin that issued it", async () => {
    await using client = createHonua({ baseUrl: configured.origin });
    const url = `${configured.origin}/moved/events`;
    const stream = await client.stream(url, { url, transport: "sse", cursor: "resume-7", reconnect: false });
    await stream[Symbol.asyncIterator]().next();
    expect(configured.requests.map(({ headers }) => headers["last-event-id"])).toEqual(["resume-7"]);
    expect(other.requests.map(({ headers }) => headers["last-event-id"])).toEqual([undefined]);
  });

  it("stop after a bounded number of steps", async () => {
    let steps = 0;
    await using client = createHonua({
      baseUrl: "https://maps.example",
      fetch: async () => {
        steps += 1;
        return new Response(null, { status: 302, headers: { Location: `/step/${steps}` } });
      },
    });
    await expect((await client.open("/places.geojson")).query()).rejects.toThrow(/redirect/i);
    expect(steps).toBeLessThanOrEqual(21);
  });

  it.each(["ftp://files.example/places", "http://"])("refuse the unusable address %s", async (location) => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 302, headers: { Location: location } }));
    await using client = createHonua({ baseUrl: "https://maps.example", fetch: fetchImpl });
    await expect((await client.open("/places.geojson")).query()).rejects.toThrow(/redirect/i);
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("resolve further pages against the final address", async () => {
    await using client = createHonua({ ...SIGN_IN, baseUrl: configured.origin });
    const source = await client.open(`${configured.origin}/stay/collections/places/items`);
    expect((await queryAll(source)).features).toHaveLength(2);
    expectSignedIn(configured);
  });
});
