import { type HonuaOptions, createHonua } from "@honua/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";

const REMOTE = "http://gis.example.org";
const REFUSED = { kind: "auth", code: "honua.auth.insecure_http", retryable: false };

function openClient(options: HonuaOptions) {
  const fetch = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) =>
    Response.json({ type: "FeatureCollection", features: [] }),
  );
  const client = createHonua({ baseUrl: REMOTE, fetch, ...options });
  return { client, fetch, read: () => client.layer("parks", 0).query() };
}

afterEach(() => vi.unstubAllGlobals());

describe("unencrypted HTTP to another host", () => {
  it.each<HonuaOptions>([{ apiKey: "key" }, { token: "token" }, { headers: { "X-Tenant-Key": "key" } }])(
    "gets no request that signs in with %j",
    async (signIn) => {
      const { fetch, read } = openClient(signIn);
      await expect(read()).rejects.toMatchObject(REFUSED);
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it("is refused before the application is asked for a token", async () => {
    const token = vi.fn(async () => "token");
    await expect(openClient({ token }).read()).rejects.toMatchObject(REFUSED);
    expect(token).not.toHaveBeenCalled();
  });
});

describe("the rule for unencrypted HTTP", () => {
  it("covers headers that were set for one source", async () => {
    const { client, fetch } = openClient({ baseUrl: "https://example.org" });
    const source = await client.open(`${REMOTE}/places.geojson`, { headers: { "X-Key": "key" } });
    await expect(source.query()).rejects.toMatchObject(REFUSED);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("covers an address that takes its scheme from the page", async () => {
    vi.stubGlobal("location", { href: "http://localhost/app/" });
    const { client, fetch } = openClient({ baseUrl: undefined });
    const headers = { "X-Key": "key" };
    const remote = await client.open("//gis.example.org/places.geojson", { headers });
    await expect(remote.query()).rejects.toMatchObject(REFUSED);
    expect(fetch).not.toHaveBeenCalled();
    vi.stubGlobal("location", { href: `${REMOTE}/app/` });
    const own = await client.open("/places.geojson", { headers });
    await own.query();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe("requests over unencrypted HTTP", () => {
  it("carry no sign-in details after a redirect", async () => {
    const { client, fetch } = openClient({ allowInsecureHttp: false, baseUrl: "http://localhost:8080", apiKey: "key" });
    fetch.mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: `${REMOTE}/parks` } }));
    await client.layer("parks", 0).query();
    expect(new Headers(fetch.mock.calls[1][1]?.headers).has("X-API-Key")).toBe(false);
  });

  it("are sent without sign-in details, and with them when the application allows it", async () => {
    const anonymous = openClient({ headers: { Accept: "application/json" } });
    await anonymous.read();
    expect(anonymous.fetch).toHaveBeenCalled();
    const allowed = openClient({ apiKey: "key", allowInsecureHttp: true });
    await allowed.read();
    expect(new Headers(allowed.fetch.mock.calls[0][1]?.headers).get("X-API-Key")).toBe("key");
  });

  it("include an edit without sign-in details", async () => {
    const { client, fetch } = openClient({});
    fetch.mockResolvedValue(Response.json({ deleteResults: [{ objectId: 1, success: true }] }));
    const receipt = await client.layer("parks", 0).applyEdits({ deletes: [1] }, { idempotencyKey: "one" });
    expect(receipt.committed).toBe(true);
  });
});

it.each(["http://localhost:8080", "http://app.localhost", "http://127.0.0.1", "http://127.8.0.1", "http://[::1]:8080"])(
  "signs in on this machine at %s",
  async (baseUrl) => {
    const { fetch, read } = openClient({ baseUrl, apiKey: "key" });
    await read();
    expect(fetch).toHaveBeenCalled();
  },
);

it.each(["http://localhost.example.org", "http://127.0.0.1.example.org", "http://10.0.0.1", "HTTP://EXAMPLE.ORG"])(
  "does not take %s for this machine",
  async (baseUrl) => {
    await expect(openClient({ baseUrl, apiKey: "key" }).read()).rejects.toMatchObject(REFUSED);
  },
);
