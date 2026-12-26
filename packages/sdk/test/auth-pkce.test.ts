import { HonuaValidationError, createHonua } from "@honua/sdk";
import {
  buildAuthorizationUrl,
  createInMemoryCredentialStore,
  createPkcePair,
  createSingleFlightRefresher,
  createStateToken,
  exchangeAuthorizationCode,
  isCredentialExpired,
} from "@honua/sdk/auth";
import { expect, it, vi } from "vitest";

it("generates a valid S256 PKCE authorization URL and rejects insecure endpoints", async () => {
  const pkce = await createPkcePair();
  const state = createStateToken();
  expect(pkce.codeChallengeMethod).toBe("S256");
  expect(pkce.codeVerifier.length).toBeGreaterThanOrEqual(43);
  const url = new URL(
    buildAuthorizationUrl(
      {
        authorizationEndpoint: "https://idp.example/oauth/authorize",
        clientId: "web-app",
        redirectUri: "https://app.example/callback",
        scopes: ["openid", "profile"],
      },
      pkce,
      state,
    ),
  );
  expect(url.searchParams.get("code_challenge")).toBe(pkce.codeChallenge);
  expect(url.searchParams.get("state")).toBe(state);
  expect(url.searchParams.get("scope")).toBe("openid profile");
  expect(() =>
    buildAuthorizationUrl(
      { authorizationEndpoint: "http://idp.example/auth", clientId: "x", redirectUri: "https://app.example/cb" },
      pkce,
      state,
    ),
  ).toThrow(HonuaValidationError);
});

it("exchanges an authorization code with state verification and stores tokens in memory", async () => {
  const fetch = vi.fn(async () =>
    Response.json({ access_token: "tok-1", refresh_token: "ref-1", expires_in: 3600, token_type: "Bearer" }),
  );
  await using client = createHonua({ baseUrl: "https://idp.example", fetch });
  const base = {
    tokenEndpoint: "https://idp.example/oauth/token",
    clientId: "web-app",
    redirectUri: "https://app.example/callback",
    code: "abc",
    codeVerifier: "ver",
    expectedState: "s1",
  };
  await expect(exchangeAuthorizationCode(client, { ...base, receivedState: "wrong" })).rejects.toThrow(
    HonuaValidationError,
  );
  expect(fetch).not.toHaveBeenCalled();

  const credential = await exchangeAuthorizationCode(client, { ...base, receivedState: "s1" });
  const store = createInMemoryCredentialStore();
  store.set("api", credential);
  expect(store.get("api")?.accessToken).toBe("tok-1");
  expect(isCredentialExpired(store.get("api"))).toBe(false);
  store.delete("api");
  expect(store.get("api")).toBeUndefined();
});

it("shares one refresh across ten concurrent callers and resets after completion", async () => {
  let calls = 0;
  const refresh = createSingleFlightRefresher(async () => {
    calls += 1;
    await Promise.resolve();
    return `token-${calls}`;
  });
  const firstWave = await Promise.all(Array.from({ length: 10 }, () => refresh()));
  expect(calls).toBe(1);
  expect(firstWave.every((token) => token === "token-1")).toBe(true);
  expect(await refresh()).toBe("token-2");
  expect(calls).toBe(2);
});
