import { randomUUID } from "node:crypto";
import { type IncomingMessage, type ServerResponse, createServer as createHttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { type JSONRPCMessage, ToolListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { describe, expect, it, vi } from "vitest";
import { createFixtureClient } from "../src/certification/fixture-client.js";
import { createServer } from "../src/index.js";
import { buildUpstreamHeaders, connectProxyTransport, connectUpstream, resolveProxyOptions } from "../src/proxy.js";

/**
 * Parity harness for honua-server #1950: the stdio proxy must expose the SAME
 * tool/resource catalog and behavior as the upstream (HTTP-SSE) MCP surface.
 *
 * We serve the canonical honua MCP server over streamable HTTP as the "remote"
 * surface (one server per session), connect a direct HTTP client to it, then
 * connect a downstream client through the bridge the published stdio proxy
 * runs (`connectProxyTransport`) over an in-memory transport. Anything the
 * downstream client sees must be byte-identical to what the direct client
 * sees — that is the transport-symmetry contract.
 */

async function startCanonicalUpstream() {
  const remotes: ReturnType<typeof createServer>[] = [];
  const sessions = new Map<string, StreamableHTTPServerTransport>();
  const http = createHttpServer((req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      const sessionId = req.headers["mcp-session-id"];
      const existing = typeof sessionId === "string" ? sessions.get(sessionId) : undefined;
      if (existing) {
        await existing.handleRequest(req, res);
        return;
      }
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (id) => {
          sessions.set(id, transport);
        },
      });
      const remote = createServer(createFixtureClient());
      remotes.push(remote);
      await remote.connect(transport);
      await transport.handleRequest(req, res);
    })();
  });
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`,
    remotes,
    async close() {
      await Promise.all(remotes.map((remote) => remote.close().catch(() => {})));
      await new Promise<void>((resolve) => {
        http.close(() => resolve());
        http.closeAllConnections();
      });
    },
  };
}

async function buildProxyHarness() {
  const remote = await startCanonicalUpstream();
  const upstream = await connectUpstream({ remoteUrl: remote.url });
  const [downstreamClientT, proxyServerT] = InMemoryTransport.createLinkedPair();
  const bridge = await connectProxyTransport({ remoteUrl: remote.url }, proxyServerT);
  const downstream = new Client({ name: "parity-downstream", version: "1.0.0" });
  await downstream.connect(downstreamClientT);

  return {
    remote,
    upstream,
    downstream,
    async close() {
      await downstream.close();
      await bridge.close();
      await upstream.close();
      await remote.close();
    },
  };
}

describe("stdio proxy parity (#1950)", () => {
  it("advertises the same server identity as upstream", async () => {
    const h = await buildProxyHarness();
    try {
      expect(h.downstream.getServerVersion()).toEqual(h.upstream.getServerVersion());
    } finally {
      await h.close();
    }
  });

  it("exposes an identical tool catalog (names + input schemas)", async () => {
    const h = await buildProxyHarness();
    try {
      const upstreamTools = (await h.upstream.listTools()).tools;
      const downstreamTools = (await h.downstream.listTools()).tools;

      const normalize = (tools: typeof upstreamTools) =>
        [...tools]
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((t) => ({
            name: t.name,
            title: t.title,
            description: t.description,
            inputSchema: t.inputSchema,
            outputSchema: t.outputSchema,
            annotations: t.annotations,
          }));

      expect(downstreamTools.length).toBeGreaterThan(0);
      expect(normalize(downstreamTools)).toEqual(normalize(upstreamTools));
    } finally {
      await h.close();
    }
  });

  it("exposes an identical resource and resource-template catalog", async () => {
    const h = await buildProxyHarness();
    try {
      const upstreamResources = (await h.upstream.listResources()).resources;
      const downstreamResources = (await h.downstream.listResources()).resources;
      expect(downstreamResources).toEqual(upstreamResources);

      const upstreamTemplates = (await h.upstream.listResourceTemplates()).resourceTemplates;
      const downstreamTemplates = (await h.downstream.listResourceTemplates()).resourceTemplates;
      expect(downstreamTemplates.length).toBeGreaterThan(0);
      expect(downstreamTemplates).toEqual(upstreamTemplates);
    } finally {
      await h.close();
    }
  });

  it("round-trips a tools/call through the proxy identically", async () => {
    const h = await buildProxyHarness();
    try {
      const direct = await h.upstream.callTool({ name: "honua_list_services", arguments: {} });
      const proxied = await h.downstream.callTool({ name: "honua_list_services", arguments: {} });
      expect(proxied).toEqual(direct);
      expect((proxied as { isError?: boolean }).isError).not.toBe(true);
    } finally {
      await h.close();
    }
  });

  it("round-trips a resource read through the proxy identically", async () => {
    const h = await buildProxyHarness();
    try {
      const direct = await h.upstream.readResource({ uri: "honua://services" });
      const proxied = await h.downstream.readResource({ uri: "honua://services" });
      expect(proxied).toEqual(direct);
    } finally {
      await h.close();
    }
  });

  it("forwards tools/list_changed notifications downstream", async () => {
    const h = await buildProxyHarness();
    try {
      const received = new Promise<void>((resolve) => {
        h.downstream.setNotificationHandler(ToolListChangedNotificationSchema, async () => {
          resolve();
        });
      });
      // Emit a list_changed from the proxied session's canonical server; it
      // must reach the downstream client over the upstream SSE stream.
      expect(h.remote.remotes).toHaveLength(2);
      const proxiedSession = h.remote.remotes[1];
      await expect.poll(() => proxiedSession.isConnected()).toBe(true);
      await sendWhenStreamOpen(() => proxiedSession.sendToolListChanged(), received);
    } finally {
      await h.close();
    }
  });
});

describe("proxy option resolution (#1950)", () => {
  it("requires a remote URL", () => {
    expect(() => resolveProxyOptions({})).toThrow(/HONUA_MCP_REMOTE_URL/);
  });

  it("rejects non-http URLs", () => {
    expect(() => resolveProxyOptions({ HONUA_MCP_REMOTE_URL: "ftp://x/mcp" })).toThrow(/http or https/);
  });

  it("refuses credentialed plaintext non-loopback and ambiguous credential endpoints", () => {
    expect(() =>
      resolveProxyOptions({ HONUA_MCP_REMOTE_URL: "http://example.test/mcp", HONUA_API_KEY: "key" }),
    ).toThrow(/requires HTTPS/);
    expect(() => resolveProxyOptions({ HONUA_MCP_REMOTE_URL: "https://user:pass@example.test/mcp" })).toThrow(
      /must not include/,
    );
    expect(() => resolveProxyOptions({ HONUA_MCP_REMOTE_URL: "https://example.test/mcp?token=secret" })).toThrow(
      /must not include/,
    );
    expect(() => resolveProxyOptions({ HONUA_MCP_REMOTE_URL: "http://127.0.0.1:8080/mcp" })).not.toThrow();
  });

  it.each(["http://localhost:8080/mcp", "http://127.0.0.1:8080/mcp", "http://[::1]:8080/mcp"])(
    "allows credentialed HTTP for the exact loopback host %s",
    (remoteUrl) => {
      expect(() => resolveProxyOptions({ HONUA_MCP_REMOTE_URL: remoteUrl, HONUA_API_KEY: "key" })).not.toThrow();
    },
  );

  it.each(["http://localhost.example.test/mcp", "http://127.0.0.2/mcp", "http://0.0.0.0/mcp", "http://[::2]/mcp"])(
    "rejects credentialed HTTP for the non-loopback host %s",
    (remoteUrl) => {
      expect(() => resolveProxyOptions({ HONUA_MCP_REMOTE_URL: remoteUrl, HONUA_API_KEY: "key" })).toThrow(
        /requires HTTPS/,
      );
    },
  );

  it("allows anonymous non-loopback HTTP without weakening URL validation", () => {
    expect(resolveProxyOptions({ HONUA_MCP_REMOTE_URL: "http://example.test/mcp" }).remoteUrl).toBe(
      "http://example.test/mcp",
    );
    expect(() => resolveProxyOptions({ HONUA_MCP_REMOTE_URL: "http://example.test/mcp#token" })).toThrow(
      /must not include/,
    );
  });

  it("accepts HONUA_MCP_URL as an alias", () => {
    const opts = resolveProxyOptions({ HONUA_MCP_URL: "https://demo.honua.io/mcp" });
    expect(opts.remoteUrl).toBe("https://demo.honua.io/mcp");
  });

  it("rejects bearer + api-key headers at the programmatic boundary", () => {
    expect(() =>
      buildUpstreamHeaders({
        remoteUrl: "https://demo.honua.io/mcp",
        authToken: "tok",
        apiKey: "key",
      }),
    ).toThrow(/exactly one upstream authentication scheme/);
  });

  it("builds exactly one bearer or api-key header", () => {
    expect(
      buildUpstreamHeaders({
        remoteUrl: "https://demo.honua.io/mcp",
        authToken: "tok",
      }),
    ).toEqual({ Authorization: "Bearer tok" });
    expect(
      buildUpstreamHeaders({
        remoteUrl: "https://demo.honua.io/mcp",
        apiKey: "key",
      }),
    ).toEqual({ "x-api-key": "key" });
  });

  it("applies endpoint safety at the programmatic header boundary", () => {
    expect(() =>
      buildUpstreamHeaders({
        remoteUrl: "http://example.test/mcp",
        apiKey: "key",
      }),
    ).toThrow(/requires HTTPS/);
  });

  it("rejects conflicting Admin/API key environment sources", () => {
    expect(() =>
      resolveProxyOptions({
        HONUA_MCP_REMOTE_URL: "https://demo.honua.io/mcp",
        HONUA_ADMIN_KEY: "admin-secret",
        HONUA_API_KEY: "api-secret",
      }),
    ).toThrow(/unset either HONUA_ADMIN_KEY or HONUA_API_KEY/);
  });

  it("rejects bearer plus API-key environment sources without exposing values", () => {
    const bearer = "bearer-secret-must-not-leak";
    const apiKey = "api-secret-must-not-leak";
    let message = "";
    try {
      resolveProxyOptions({
        HONUA_MCP_REMOTE_URL: "https://demo.honua.io/mcp",
        HONUA_MCP_AUTH_TOKEN: bearer,
        HONUA_API_KEY: apiKey,
      });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain("exactly one upstream authentication scheme");
    expect(message).not.toContain(bearer);
    expect(message).not.toContain(apiKey);
  });

  it("rejects unsafe programmatic URLs without exposing embedded values", () => {
    const secret = "url-secret-must-not-leak";
    let message = "";
    try {
      buildUpstreamHeaders({
        remoteUrl: `https://example.test/mcp?token=${secret}`,
        apiKey: "key",
      });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain("must not include");
    expect(message).not.toContain(secret);
  });

  it("rejects programmatic userinfo and fragment URLs", () => {
    expect(() =>
      buildUpstreamHeaders({
        remoteUrl: "https://user:pass@example.test/mcp",
        authToken: "tok",
      }),
    ).toThrow(/must not include/);
    expect(() =>
      buildUpstreamHeaders({
        remoteUrl: "https://example.test/mcp#credential",
        authToken: "tok",
      }),
    ).toThrow(/must not include/);
  });

  it("does not forward credentials across redirects", async () => {
    let redirectedRequests = 0;
    const destination = createHttpServer((_request, response) => {
      redirectedRequests += 1;
      response.writeHead(200, { "content-type": "application/json" });
      response.end("{}");
    });
    await new Promise<void>((resolve) => destination.listen(0, "127.0.0.1", resolve));
    const destinationPort = (destination.address() as AddressInfo).port;
    const redirector = createHttpServer((_request, response) => {
      response.writeHead(302, { location: `http://127.0.0.1:${destinationPort}/stolen` });
      response.end();
    });
    await new Promise<void>((resolve) => redirector.listen(0, "127.0.0.1", resolve));
    const redirectorPort = (redirector.address() as AddressInfo).port;
    const secret = "redirect-secret-must-not-leak";
    try {
      let message = "";
      try {
        await connectUpstream({
          remoteUrl: `http://127.0.0.1:${redirectorPort}/mcp`,
          authToken: secret,
        });
      } catch (error) {
        message = error instanceof Error ? error.message : String(error);
      }
      expect(message).not.toBe("");
      expect(message).not.toContain(secret);
      expect(redirectedRequests).toBe(0);
    } finally {
      await Promise.all([
        new Promise<void>((resolve, reject) => redirector.close((error) => (error ? reject(error) : resolve()))),
        new Promise<void>((resolve, reject) => destination.close((error) => (error ? reject(error) : resolve()))),
      ]);
    }
  });

  it("does not forward credentials across redirects from the stdio bridge", async () => {
    let redirectedRequests = 0;
    const destination = createHttpServer((_request, response) => {
      redirectedRequests += 1;
      response.writeHead(200, { "content-type": "application/json" });
      response.end("{}");
    });
    await new Promise<void>((resolve) => destination.listen(0, "127.0.0.1", resolve));
    const destinationPort = (destination.address() as AddressInfo).port;
    const redirector = createHttpServer((_request, response) => {
      response.writeHead(302, { location: `http://127.0.0.1:${destinationPort}/stolen` });
      response.end();
    });
    await new Promise<void>((resolve) => redirector.listen(0, "127.0.0.1", resolve));
    const redirectorPort = (redirector.address() as AddressInfo).port;
    const [clientTransport, bridgeTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "redirect-probe", version: "1.0.0" });
    try {
      await connectProxyTransport(
        { remoteUrl: `http://127.0.0.1:${redirectorPort}/mcp`, authToken: "redirect-secret-must-not-leak" },
        bridgeTransport,
      );
      await expect(client.connect(clientTransport)).rejects.toThrow();
      expect(redirectedRequests).toBe(0);
    } finally {
      await client.close();
      await Promise.all([
        new Promise<void>((resolve, reject) => redirector.close((error) => (error ? reject(error) : resolve()))),
        new Promise<void>((resolve, reject) => destination.close((error) => (error ? reject(error) : resolve()))),
      ]);
    }
  });

  it("rejects non-http programmatic URLs", () => {
    expect(() =>
      buildUpstreamHeaders({
        remoteUrl: "ftp://example.test/mcp",
        authToken: "tok",
      }),
    ).toThrow(/must use http or https/);
  });

  it("normalizes an HTTPS option after validating its single auth source", () => {
    const options = resolveProxyOptions({
      HONUA_MCP_REMOTE_URL: "https://demo.honua.io/mcp",
      HONUA_MCP_AUTH_TOKEN: "tok",
    });
    expect(options).toMatchObject({ remoteUrl: "https://demo.honua.io/mcp", authToken: "tok" });
  });

  it("omits headers when no credentials are configured", () => {
    expect(buildUpstreamHeaders({ remoteUrl: "https://demo.honua.io/mcp" })).toEqual({});
  });
});

const UPSTREAM_DIAGNOSTIC_CASES = [
  {
    status: 401,
    headers: {},
    expectedRetryable: false,
    expectedRetryAfterSeconds: undefined,
    expectedMessage: "Upstream MCP HTTP 401 (non-retryable)",
  },
  {
    status: 403,
    headers: {},
    expectedRetryable: false,
    expectedRetryAfterSeconds: undefined,
    expectedMessage: "Upstream MCP HTTP 403 (non-retryable)",
  },
  {
    status: 429,
    headers: { "Retry-After": "15" },
    expectedRetryable: true,
    expectedRetryAfterSeconds: 15,
    expectedMessage: "Upstream MCP HTTP 429 (retryable; retry after 15s)",
  },
  {
    status: 503,
    headers: { "Honua-Retryable": "false" },
    expectedRetryable: false,
    expectedRetryAfterSeconds: undefined,
    expectedMessage: "Upstream MCP HTTP 503 (non-retryable)",
  },
] as const;

async function probeUpstreamHttpError(
  status: number,
  headers: Record<string, string>,
  secretBody: string,
): Promise<JSONRPCMessage[]> {
  const server = createHttpServer((_req, res) => {
    res.writeHead(status, { "content-type": "text/plain", ...headers });
    res.end(secretBody);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  const [clientTransport, bridgeTransport] = InMemoryTransport.createLinkedPair();
  const received: JSONRPCMessage[] = [];
  const closed = new Promise<void>((resolve) => {
    clientTransport.onclose = resolve;
  });
  clientTransport.onmessage = (message) => received.push(message);
  await clientTransport.start();
  const upstream = await connectProxyTransport({ remoteUrl: `http://127.0.0.1:${port}/mcp` }, bridgeTransport);
  try {
    await clientTransport.send({
      jsonrpc: "2.0",
      id: 7,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "diag-test", version: "1.0.0" } },
    });
    await closed;
    return received;
  } finally {
    await clientTransport.close();
    await upstream.close();
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
}

describe("proxy upstream HTTP error diagnostics", () => {
  it.each(UPSTREAM_DIAGNOSTIC_CASES)(
    "emits a redacted JSON-RPC error notice before closing on upstream HTTP $status",
    async ({ status, headers, expectedRetryable, expectedRetryAfterSeconds, expectedMessage }) => {
      const secretBody = "secret-token-and-cookie-must-never-leak";
      const received = await probeUpstreamHttpError(status, headers, secretBody);
      expect(received).toEqual([
        {
          jsonrpc: "2.0",
          id: 7,
          error: {
            code: -32603,
            message: expectedMessage,
            data: {
              statusCode: status,
              retryable: expectedRetryable,
              ...(expectedRetryAfterSeconds !== undefined ? { retryAfterSeconds: expectedRetryAfterSeconds } : {}),
            },
          },
        },
      ]);
      expect(JSON.stringify(received)).not.toContain(secretBody);
    },
  );
});

// The server drops a notification sent before the client's standalone SSE
// GET stream is open, so re-send the (idempotent) list_changed until it lands.
async function sendWhenStreamOpen(send: () => void, received: Promise<void>): Promise<void> {
  let delivered = false;
  void received.then(() => {
    delivered = true;
  });
  const deadline = Date.now() + 2000;
  while (!delivered && Date.now() < deadline) {
    send();
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  await expect(Promise.race([received, timeout(100)])).resolves.toBeUndefined();
}

function timeout(ms: number): Promise<never> {
  return new Promise((_resolve, reject) => {
    setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
  });
}

function delayedRetryResponse(id: number, body: () => Promise<string>): Response {
  const response = new Response(null, { status: 429, headers: { "Retry-After": id === 2 ? "3" : "19" } });
  response.text = body;
  return response;
}

function mockConcurrentProxyFetch(firstBody: () => Promise<string>, secondBody: () => Promise<string>): typeof fetch {
  return async (_url, init) => {
    const { id, method } = JSON.parse(String(init?.body)) as { id: number; method: string };
    if (method === "initialize") {
      return Response.json({
        jsonrpc: "2.0",
        id,
        result: { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "stub", version: "1" } },
      });
    }
    return delayedRetryResponse(id, id === 2 ? firstBody : secondBody);
  };
}

describe("proxy concurrent HTTP diagnostics", () => {
  it("keeps retry metadata with the POST response that supplied it", async () => {
    const firstBody = Promise.withResolvers<string>();
    const secondBody = Promise.withResolvers<string>();
    const secondObserved = Promise.withResolvers<void>();
    const result = Promise.withResolvers<JSONRPCMessage>();
    const fetchMock = mockConcurrentProxyFetch(
      () => firstBody.promise,
      () => {
        secondObserved.resolve();
        return secondBody.promise;
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    const [client, bridge] = InMemoryTransport.createLinkedPair();
    client.onmessage = (message) => {
      if ("error" in message) result.resolve(message);
    };
    await client.start();
    const upstream = await connectProxyTransport({ remoteUrl: "https://example.test/mcp" }, bridge);
    try {
      await client.send({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "stub", version: "1" } },
      });
      await client.send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
      await client.send({ jsonrpc: "2.0", id: 3, method: "tools/list" });
      await secondObserved.promise;
      firstBody.resolve("rate limited");
      expect(await result.promise).toMatchObject({ id: 2, error: { data: { retryAfterSeconds: 3 } } });
    } finally {
      await upstream.close();
      secondBody.resolve("rate limited");
      vi.unstubAllGlobals();
    }
  });
});
