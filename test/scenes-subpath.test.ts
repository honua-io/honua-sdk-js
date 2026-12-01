import { expect, it, vi } from "vitest";

import { HonuaHttpError, isHonuaError } from "@honua/sdk-js";
import { HonuaClient } from "@honua/sdk-js/honua";
import {
  HonuaSceneAccessSessionError,
  HonuaSceneClient,
  createProtectedSceneAssetSession,
  createSceneClient,
  getScene,
  listScenes,
  openScene,
  resolveScene,
} from "@honua/sdk-js/runtime";

const NOW_MS = Date.parse("2026-11-30T00:00:00.000Z");

function makeEnvelope(token = "secret-scene-token-1") {
  return {
    sceneId: "campus-3d",
    token,
    expiresAt: "2026-11-30T00:10:00.000Z",
    refreshAfter: "2026-11-30T00:08:00.000Z",
    contractVersion: "2026-08-v1",
    allowedMethods: ["GET", "HEAD"],
    assetScopes: [{ scheme: "https", host: "assets.example.test", port: 443, pathPrefix: "/scenes/campus-3d/" }],
    transports: [{ kind: "header", name: "X-Honua-Token", valueTemplate: "{token}", preferred: true }],
  };
}

function makeProtectedResolvePayload() {
  return {
    sceneId: "campus-3d",
    endpoints: [
      {
        kind: "3d-tiles",
        url: "https://assets.example.test/scenes/campus-3d/tileset.json",
        servingFormat: "3d-tiles",
        contentKind: "buildings",
        requiresAuthentication: true,
        accessAffordance: { method: "POST", path: "/api/scenes/campus-3d/access-envelope" },
      },
    ],
    capabilities: ["3d-tiles"],
    auth: { requiresAuthentication: true, schemes: ["bearer"] },
  };
}

function makePublicResolvePayload() {
  return {
    sceneId: "public-harbor",
    endpoints: [
      {
        kind: "3d-tiles",
        url: "https://cdn.example.test/scenes/public-harbor/tileset.json",
        servingFormat: "3d-tiles",
        requiresAuthentication: false,
      },
    ],
    capabilities: ["3d-tiles"],
    auth: { requiresAuthentication: false, schemes: [] },
  };
}

function createDiscoveryClient(): HonuaClient {
  return new HonuaClient({
    baseUrl: "https://honua.example.test",
    apiKey: "scene-key",
    fetchFn: async (input, init) => {
      const request = new Request(input, init);
      expect(request.headers.get("X-API-Key")).toBe("scene-key");
      const { pathname } = new URL(request.url);
      if (pathname === "/api/scenes") {
        return Response.json({
          scenes: [
            {
              id: "public-harbor",
              name: "Public Harbor",
              tilesetUrl: "https://cdn.example.test/scenes/public-harbor/tileset.json",
            },
          ],
        });
      }
      if (pathname === "/api/scenes/public-harbor") {
        return Response.json({
          id: "public-harbor",
          name: "Public Harbor",
          tileset: { url: "https://cdn.example.test/scenes/public-harbor/tileset.json" },
          center: { longitude: -157.8583, latitude: 21.3069, height: 450 },
        });
      }
      if (pathname === "/api/scenes/public-harbor/resolve") return Response.json(makePublicResolvePayload());
      return new Response("not found", { status: 404 });
    },
  });
}

function createProtectedControlClient(counter: { envelopes: number }): HonuaClient {
  return new HonuaClient({
    baseUrl: "https://assets.example.test",
    bearerToken: "caller-jwt",
    fetchFn: async (input, init) => {
      const request = new Request(input, init);
      const { pathname } = new URL(request.url);
      if (request.method === "GET" && pathname === "/api/scenes/campus-3d/resolve") {
        return Response.json(makeProtectedResolvePayload());
      }
      if (request.method === "POST" && pathname === "/api/scenes/campus-3d/access-envelope") {
        counter.envelopes += 1;
        return Response.json(makeEnvelope(`secret-scene-token-${counter.envelopes}`));
      }
      return new Response("not found", { status: 404 });
    },
  });
}

it("@honua/sdk-js/scenes lists, gets, and resolves scenes accepting HonuaClient directly", async () => {
  const client = createDiscoveryClient();
  const scenes = createSceneClient(client);
  expect(scenes).toBeInstanceOf(HonuaSceneClient);
  expect(await scenes.listScenes()).toMatchObject([{ sceneId: "public-harbor", title: "Public Harbor" }]);
  expect(await scenes.getScene("public-harbor")).toMatchObject({
    sceneId: "public-harbor",
    initialCamera: { longitude: -157.8583, latitude: 21.3069, height: 450 },
  });
  expect(await scenes.resolveScene("public-harbor")).toMatchObject({
    sceneId: "public-harbor",
    tilesetUrl: "https://cdn.example.test/scenes/public-harbor/tileset.json",
  });

  expect(await listScenes(client)).toHaveLength(1);
  expect(await getScene(client, "public-harbor")).toMatchObject({ sceneId: "public-harbor" });
  expect(await resolveScene(client, "public-harbor")).toMatchObject({ sceneId: "public-harbor" });
});

it("@honua/sdk-js/scenes opens a public scene and fetches scoped JSON assets", async () => {
  const assetUrls: string[] = [];
  const client = new HonuaClient({
    baseUrl: "https://honua.example.test",
    fetchFn: async () => Response.json(makePublicResolvePayload()),
  });
  const assetFetch = vi.fn(async (input: RequestInfo | URL) => {
    assetUrls.push(String(input));
    return Response.json({ asset: { version: "1.1" } });
  });

  const opened = await openScene(client, "public-harbor", { fetchFn: assetFetch });
  expect(opened.session).toBeUndefined();
  expect(opened.isClosed).toBe(false);
  expect(opened.tilesetUrl).toBe("https://cdn.example.test/scenes/public-harbor/tileset.json");

  const json = await opened.fetchJson<{ asset: { version: string } }>("tileset.json");
  expect(json.asset.version).toBe("1.1");
  expect(assetUrls).toEqual(["https://cdn.example.test/scenes/public-harbor/tileset.json"]);

  opened.close();
  expect(opened.isClosed).toBe(true);
  await expect(opened.fetchAsset("tileset.json")).rejects.toSatisfy(
    (error: unknown) => error instanceof HonuaSceneAccessSessionError && error.reason === "disposed",
  );
});

it("@honua/sdk-js/scenes aborts in-flight public asset requests when close() is called", async () => {
  let observedSignal: AbortSignal | undefined;
  const client = new HonuaClient({
    baseUrl: "https://honua.example.test",
    fetchFn: async () => Response.json(makePublicResolvePayload()),
  });
  const assetFetch = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
    observedSignal = init?.signal ?? undefined;
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
    });
  });

  const opened = await openScene(client, "public-harbor", { fetchFn: assetFetch });
  const pending = opened.fetchAsset("tileset.json");
  opened.close();
  expect(observedSignal?.aborted).toBe(true);
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
});

it("@honua/sdk-js/scenes opens a protected scene, rotates on 401, and never leaks tokens", async () => {
  const counter = { envelopes: 0 };
  const seenTokens: Array<string | null> = [];
  const client = createProtectedControlClient(counter);
  const assetFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const token = new Headers(init?.headers).get("X-Honua-Token");
    seenTokens.push(token);
    if (token === "secret-scene-token-1") return new Response("expired", { status: 401 });
    return Response.json({ root: { geometricError: 0 }, requested: String(input) });
  });

  const opened = await createSceneClient(client, { fetchFn: assetFetch, now: () => NOW_MS }).openScene("campus-3d");
  expect(opened.session).toBeDefined();
  expect(counter.envelopes).toBe(1);
  expect(JSON.stringify(opened)).not.toContain("secret-scene-token");
  expect(String(opened)).not.toContain("secret-scene-token");

  const data = await opened.fetchJson<{ root: { geometricError: number } }>("tiles/root.json");
  expect(data.root.geometricError).toBe(0);
  expect(counter.envelopes).toBe(2);
  expect(seenTokens).toEqual(["secret-scene-token-1", "secret-scene-token-2"]);

  await expect(opened.fetchAsset("https://evil.example.test/scenes/campus-3d/tileset.json")).rejects.toSatisfy(
    (error: unknown) => error instanceof HonuaSceneAccessSessionError && error.reason === "cross-origin-denied",
  );

  opened.close();
  expect(opened.session?.snapshot().status).toBe("disposed");
});

it("@honua/sdk-js/scenes fails closed when a protected scene omits its access affordance", async () => {
  const client = new HonuaClient({
    baseUrl: "https://honua.example.test",
    fetchFn: async () =>
      Response.json({
        sceneId: "locked-scene",
        endpoints: [
          {
            kind: "3d-tiles",
            url: "https://assets.example.test/scenes/locked-scene/tileset.json",
            requiresAuthentication: true,
          },
        ],
        auth: { requiresAuthentication: true, schemes: ["bearer"] },
      }),
  });

  await expect(openScene(client, "locked-scene")).rejects.toSatisfy(
    (error: unknown) => error instanceof HonuaSceneAccessSessionError && error.reason === "invalid-affordance",
  );
});

it("@honua/sdk-js/scenes creates standalone protected scene asset sessions directly from HonuaClient", async () => {
  const client = new HonuaClient({
    baseUrl: "https://assets.example.test",
    fetchFn: async () => Response.json(makeEnvelope("direct-token")),
  });

  const session = createProtectedSceneAssetSession({
    client,
    sceneId: "campus-3d",
    affordance: {
      method: "POST",
      path: "/api/scenes/campus-3d/access-envelope",
      origin: "https://assets.example.test",
      pathPrefix: "/scenes/campus-3d/",
    },
    now: () => NOW_MS,
  });

  const snapshot = await session.ensureAccess();
  expect(snapshot.status).toBe("active");
  const authorized = await session.authorizeRequest({
    url: "https://assets.example.test/scenes/campus-3d/tileset.json",
  });
  expect(authorized.headers?.["X-Honua-Token"]).toBe("direct-token");
  session.dispose();
});

it("@honua/sdk-js/scenes enforces public scope, rejects credentials and redirects, and throws HonuaHttpError", async () => {
  const observedInits: Array<RequestInit | undefined> = [];
  const client = new HonuaClient({
    baseUrl: "https://honua.example.test",
    fetchFn: async () => Response.json(makePublicResolvePayload()),
  });
  const assetFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    observedInits.push(init);
    const url = String(input);
    if (url.endsWith("/redirect.json"))
      return new Response(null, { status: 302, headers: { Location: "https://evil.example.test/steal" } });
    if (url.endsWith("/missing.json")) return new Response("not found", { status: 404 });
    return Response.json({ ok: true });
  });

  const opened = await openScene(client, "public-harbor", { fetchFn: assetFetch });
  await expect(opened.fetchAsset("https://evil.example.test/scenes/public-harbor/tileset.json")).rejects.toSatisfy(
    (error: unknown) => error instanceof HonuaSceneAccessSessionError && error.reason === "scope-violation",
  );
  await expect(opened.fetchAsset("https://cdn.example.test/other-scene/tileset.json")).rejects.toSatisfy(
    (error: unknown) => error instanceof HonuaSceneAccessSessionError && error.reason === "scope-violation",
  );
  await expect(
    opened.fetchAsset("https://user:pass@cdn.example.test/scenes/public-harbor/tileset.json"),
  ).rejects.toSatisfy(
    (error: unknown) => error instanceof HonuaSceneAccessSessionError && error.reason === "scope-violation",
  );
  expect(assetFetch).not.toHaveBeenCalled();

  await expect(opened.fetchAsset("redirect.json")).rejects.toSatisfy(
    (error: unknown) => error instanceof HonuaSceneAccessSessionError && error.reason === "redirect-denied",
  );
  expect(observedInits[0]?.redirect).toBe("manual");
  await expect(opened.fetchJson("missing.json")).rejects.toSatisfy(
    (error: unknown) => error instanceof HonuaHttpError && isHonuaError(error) && error.statusCode === 404,
  );
  opened.close();
});

it("@honua/sdk-js/scenes refuses opaqueredirect responses on public scene asset fetches", async () => {
  const client = new HonuaClient({
    baseUrl: "https://honua.example.test",
    fetchFn: async () => Response.json(makePublicResolvePayload()),
  });
  const assetFetch = vi.fn(async () => ({ type: "opaqueredirect", status: 0 }) as unknown as Response);

  const opened = await openScene(client, "public-harbor", { fetchFn: assetFetch });
  await expect(opened.fetchAsset("tileset.json")).rejects.toSatisfy(
    (error: unknown) => error instanceof HonuaSceneAccessSessionError && error.reason === "redirect-denied",
  );
  opened.close();
});

function createSessionWithEnvelope(
  envelope: Record<string, unknown>,
  options: { readonly allowRedirects?: boolean; readonly fetchFn?: typeof fetch } = {},
) {
  const client = new HonuaClient({
    baseUrl: "https://assets.example.test",
    fetchFn: async () => Response.json(envelope),
  });
  return createProtectedSceneAssetSession({
    client,
    sceneId: "campus-3d",
    affordance: {
      method: "POST",
      path: "/api/scenes/campus-3d/access-envelope",
      origin: "https://assets.example.test",
      pathPrefix: "/scenes/campus-3d/",
      ...(options.allowRedirects ? { allowRedirects: true } : {}),
    },
    ...(options.fetchFn ? { fetchFn: options.fetchFn } : {}),
    now: () => NOW_MS,
  });
}

it("@honua/sdk-js/scenes rejects embedded userinfo/raw @, strips ambient headers/query params, supports valueTemplate", async () => {
  const session = createSessionWithEnvelope({
    ...makeEnvelope("tok-$&-42"),
    transports: [{ kind: "header", name: "Authorization", valueTemplate: "Bearer {token}", preferred: true }],
  });
  await expect(
    session.authorizeRequest({ url: "https://u:p@assets.example.test/scenes/campus-3d/tileset.json" }),
  ).rejects.toSatisfy(
    (error: unknown) => error instanceof HonuaSceneAccessSessionError && error.reason === "scope-violation",
  );
  await expect(
    session.authorizeRequest({ url: "https://@assets.example.test/scenes/campus-3d/tileset.json" }),
  ).rejects.toSatisfy(
    (error: unknown) => error instanceof HonuaSceneAccessSessionError && error.reason === "scope-violation",
  );
  const descriptor = await session.authorizeRequest({
    url: "https://assets.example.test/scenes/campus-3d/tileset.json?Token=leak&API_KEY=leak2&v=1",
    headers: {
      Authorization: "Bearer ambient",
      Cookie: "sid=1",
      "Proxy-Authorization": "Basic abc",
      "x-api-key": "k-1",
      "X-Custom": "keep",
    },
  });
  expect(descriptor.url).toBe("https://assets.example.test/scenes/campus-3d/tileset.json?v=1");
  expect(descriptor.headers).toEqual({ "X-Custom": "keep", Authorization: "Bearer tok-$&-42" });
  session.dispose();
});

it("@honua/sdk-js/scenes rejects CR/LF valueTemplate in access envelope", async () => {
  const badSession = createSessionWithEnvelope({
    ...makeEnvelope("tok-1"),
    transports: [
      { kind: "header", name: "Authorization", valueTemplate: "Bearer {token}\r\nX-Evil: 1", preferred: true },
    ],
  });
  await expect(badSession.ensureAccess()).rejects.toSatisfy(
    (error: unknown) => error instanceof HonuaSceneAccessSessionError && error.reason === "refresh-failed",
  );
  badSession.dispose();
});

it("@honua/sdk-js/scenes cancels response bodies on redirect and 403 error paths", async () => {
  const cancelSpy = vi.fn(async () => undefined);
  const tracked = (status: number, headers: Record<string, string> = {}) =>
    new Response(new ReadableStream({ cancel: cancelSpy }), { status, headers });
  let mode: "redirect" | "forbidden" = "redirect";
  const goodSession = createSessionWithEnvelope(makeEnvelope("tok-1"), {
    allowRedirects: true,
    fetchFn: (async () =>
      mode === "redirect"
        ? tracked(302, { location: "https://@assets.example.test/scenes/campus-3d/b.json" })
        : tracked(403)) as typeof fetch,
  });
  await expect(
    goodSession.fetchAsset({ url: "https://assets.example.test/scenes/campus-3d/a.json" }),
  ).rejects.toSatisfy(
    (error: unknown) => error instanceof HonuaSceneAccessSessionError && error.reason === "scope-violation",
  );
  mode = "forbidden";
  await expect(
    goodSession.fetchAsset({ url: "https://assets.example.test/scenes/campus-3d/a.json" }),
  ).rejects.toSatisfy(
    (error: unknown) => error instanceof HonuaSceneAccessSessionError && error.reason === "forbidden",
  );
  expect(cancelSpy).toHaveBeenCalledTimes(2);
  goodSession.dispose();
});
