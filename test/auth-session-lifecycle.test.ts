import { expect, it, vi } from "vitest";

import { type HonuaAuthEvent, InMemoryCredentialStore, type OAuth2Config, oauth2 } from "../src/core/auth/index.js";
import { HonuaAuthError, HonuaClient } from "../src/index.js";

const TOKEN_ENDPOINT = "https://idp.example.test/token";
const REVOCATION_ENDPOINT = "https://idp.example.test/revoke";
const SERVICE_KEY = "app-1@https://idp.example.test";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function config(overrides: Partial<OAuth2Config>): OAuth2Config {
  return {
    authorizationEndpoint: "https://idp.example.test/authorize",
    tokenEndpoint: TOKEN_ENDPOINT,
    clientId: "app-1",
    redirectUri: "https://app.example.test/callback",
    ...overrides,
  };
}

function authorizationOf(init: RequestInit | undefined): string | undefined {
  return (init?.headers as Record<string, string> | undefined)?.Authorization;
}

/** Token endpoint that rotates refresh tokens and rejects a reused one, like the Honua server. */
function rotatingTokenEndpoint(expiresIn = 3600) {
  const redeemed = new Set<string>();
  let issued = 0;
  const tokenCalls: string[] = [];
  const handle = (init: RequestInit | undefined): Response => {
    const refreshToken = new URLSearchParams(String(init?.body)).get("refresh_token") ?? "";
    tokenCalls.push(refreshToken);
    if (redeemed.has(refreshToken)) return json({ error: "invalid_grant" }, 400);
    redeemed.add(refreshToken);
    issued += 1;
    return json({ access_token: `access-${issued}`, refresh_token: `refresh-${issued}`, expires_in: expiresIn });
  };
  return { handle, tokenCalls };
}

it("stops the client sending the signed-out token", async () => {
  const store = new InMemoryCredentialStore();
  store.set(SERVICE_KEY, { accessToken: "access-0", refreshToken: "refresh-0", expiresAt: Date.now() + 3_600_000 });
  const apiAuthorization: Array<string | undefined> = [];
  const fetchFn = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    apiAuthorization.push(authorizationOf(init));
    return json({ services: [] });
  });
  const auth = oauth2(config({ store, fetchFn: fetchFn as unknown as typeof fetch }));
  const client = new HonuaClient({ baseUrl: "https://api.example.test", auth, fetchFn: fetchFn as typeof fetch });

  await client.listServices();
  await auth.signOut();

  await expect(client.listServices()).rejects.toMatchObject({ reason: "interaction_required" });
  expect(apiAuthorization).toEqual(["Bearer access-0"]);
});

it("discards a refresh that was in flight when the user signed out", async () => {
  const store = new InMemoryCredentialStore();
  store.set(SERVICE_KEY, { accessToken: "stale", refreshToken: "refresh-0", expiresAt: Date.now() - 1_000 });
  let releaseToken: (response: Response) => void = () => undefined;
  const fetchFn = vi.fn(
    () =>
      new Promise<Response>((resolve) => {
        releaseToken = resolve;
      }),
  );
  const events: HonuaAuthEvent[] = [];
  const auth = oauth2(config({ store, fetchFn: fetchFn as unknown as typeof fetch, onEvent: (e) => events.push(e) }));

  const pending = auth.getCredentials({ reason: "expired", forceRefresh: false });
  await vi.waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1));
  await auth.signOut();
  releaseToken(json({ access_token: "late", refresh_token: "refresh-late", expires_in: 3600 }));

  await expect(pending).rejects.toBeInstanceOf(HonuaAuthError);
  expect(store.get(SERVICE_KEY)).toBeUndefined();
  expect(events.map((event) => event.type)).not.toContain("token-refreshed");
});

it("clears the shared store under the refresh lock so another tab's refresh cannot restore it", async () => {
  const store = new InMemoryCredentialStore();
  store.set(SERVICE_KEY, { accessToken: "access-0", refreshToken: "refresh-0" });
  const lockNames: string[] = [];
  vi.stubGlobal("navigator", {
    locks: {
      request: <T>(name: string, _options: unknown, callback: () => Promise<T>): Promise<T> => {
        lockNames.push(name);
        return callback();
      },
    },
  });
  try {
    await oauth2(config({ store })).signOut();
  } finally {
    vi.unstubAllGlobals();
  }

  expect(lockNames).toEqual([`honua.auth.refresh:${SERVICE_KEY}`]);
  expect(store.get(SERVICE_KEY)).toBeUndefined();
});

it("signs out locally without waiting for a refresh lock another tab holds", async () => {
  const store = new InMemoryCredentialStore();
  store.set(SERVICE_KEY, { accessToken: "access-0", refreshToken: "refresh-0" });
  let grantLock: () => void = () => undefined;
  vi.stubGlobal("navigator", {
    locks: {
      request: <T>(_name: string, _options: unknown, callback: () => Promise<T>): Promise<T> =>
        new Promise<void>((resolve) => {
          grantLock = resolve;
        }).then(callback),
    },
  });
  try {
    const auth = oauth2(config({ store }));
    const invalidated = vi.fn();
    auth.onInvalidate(invalidated);

    const signingOut = auth.signOut();
    await vi.waitFor(() => expect(invalidated).toHaveBeenCalledTimes(1));
    expect(store.get(SERVICE_KEY)).toBeUndefined();
    grantLock();
    await signingOut;
  } finally {
    vi.unstubAllGlobals();
  }
});

it("revokes both the refresh token and the access token", async () => {
  const store = new InMemoryCredentialStore();
  store.set(SERVICE_KEY, { accessToken: "access-0", refreshToken: "refresh-0" });
  const revoked: Array<Record<string, string>> = [];
  const fetchFn = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    revoked.push(Object.fromEntries(new URLSearchParams(String(init?.body))));
    return new Response(null, { status: 200 });
  });
  const auth = oauth2(
    config({ store, revocationEndpoint: REVOCATION_ENDPOINT, fetchFn: fetchFn as unknown as typeof fetch }),
  );

  await auth.signOut();

  expect(revoked).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ token: "refresh-0", token_type_hint: "refresh_token" }),
      expect.objectContaining({ token: "access-0", token_type_hint: "access_token" }),
    ]),
  );
});

it("keeps two tabs signed in when they refresh the same rotating refresh token", async () => {
  const shared = new InMemoryCredentialStore();
  shared.set(SERVICE_KEY, { accessToken: "stale", refreshToken: "refresh-0", expiresAt: Date.now() - 1_000 });
  const endpoint = rotatingTokenEndpoint();
  const fetchFn = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => endpoint.handle(init));
  const firstTab = oauth2(config({ store: shared, fetchFn: fetchFn as unknown as typeof fetch }));
  const secondTab = oauth2(config({ store: shared, fetchFn: fetchFn as unknown as typeof fetch }));

  const context = { reason: "expired" as const, forceRefresh: false };
  const [first, second] = await Promise.all([firstTab.getCredentials(context), secondTab.getCredentials(context)]);

  expect(first?.bearerToken).toBe("access-1");
  expect(second?.bearerToken).toBe("access-1");
  expect(shared.get(SERVICE_KEY)).toMatchObject({ accessToken: "access-1", refreshToken: "refresh-1" });
});

it("serializes refreshes through the browser lock and reuses the other tab's rotated token", async () => {
  const shared = new InMemoryCredentialStore();
  shared.set(SERVICE_KEY, { accessToken: "stale", refreshToken: "refresh-0", expiresAt: Date.now() - 1_000 });
  const endpoint = rotatingTokenEndpoint();
  const fetchFn = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => endpoint.handle(init));
  let queue = Promise.resolve();
  const lockNames: string[] = [];
  vi.stubGlobal("navigator", {
    locks: {
      request: <T>(name: string, _options: unknown, callback: () => Promise<T>): Promise<T> => {
        lockNames.push(name);
        const run = queue.then(callback);
        queue = run.then(
          () => undefined,
          () => undefined,
        );
        return run;
      },
    },
  });
  try {
    const tabs = [1, 2].map(() => oauth2(config({ store: shared, fetchFn: fetchFn as unknown as typeof fetch })));
    const context = { reason: "expired" as const, forceRefresh: false };

    const credentials = await Promise.all(tabs.map((tab) => tab.getCredentials(context)));

    expect(credentials.map((credential) => credential?.bearerToken)).toEqual(["access-1", "access-1"]);
    expect(endpoint.tokenCalls).toEqual(["refresh-0"]);
    expect(lockNames).toEqual([`honua.auth.refresh:${SERVICE_KEY}`, `honua.auth.refresh:${SERVICE_KEY}`]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("uses a refreshed token that lives shorter than the refresh skew instead of refreshing per request", async () => {
  const store = new InMemoryCredentialStore();
  store.set(SERVICE_KEY, { accessToken: "stale", refreshToken: "refresh-0", expiresAt: Date.now() - 1_000 });
  const endpoint = rotatingTokenEndpoint(30);
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input).startsWith(TOKEN_ENDPOINT) ? endpoint.handle(init) : json({ services: [] }),
  );
  const auth = oauth2(config({ store, fetchFn: fetchFn as unknown as typeof fetch }));
  const client = new HonuaClient({ baseUrl: "https://api.example.test", auth, fetchFn: fetchFn as typeof fetch });

  for (let request = 0; request < 5; request += 1) await client.listServices();

  expect(endpoint.tokenCalls).toEqual(["refresh-0"]);
});

it("reports a credential failure to error interceptors", async () => {
  const failure = new HonuaAuthError("interaction_required", "sign in first");
  const errors: unknown[] = [];
  const client = new HonuaClient({
    baseUrl: "https://api.example.test",
    auth: () => {
      throw failure;
    },
    fetchFn: vi.fn() as unknown as typeof fetch,
    interceptors: [{ error: (context) => void errors.push(context.error) }],
  });

  await expect(client.listServices()).rejects.toBe(failure);
  expect(errors).toEqual([failure]);
});
