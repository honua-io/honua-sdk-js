import { describe, expect, it } from "vitest";

import {
  ADMIN_API_BASE_PATH,
  ADMIN_API_OPERATION_COUNT,
  ADMIN_API_SERVER_SHA,
  ADMIN_API_SPEC_SHA256,
  ADMIN_OPERATIONS,
  HonuaAdminApiError,
  HonuaAdminClient,
  HonuaAdminRawClient,
  HonuaAdminZarrStoresClient,
  assertAdminBaseUrl,
  createAdminClient,
  createAdminRawClient,
  createAdminZarrStoresClient,
  createHonuaAdminClient,
} from "@honua/sdk-js/admin";

describe("@honua/sdk-js/admin subpath", () => {
  it("exports the lean Admin client surface and pinned 456 OpenAPI operations", () => {
    expect(ADMIN_API_BASE_PATH).toBe("/api/v1/admin");
    expect(ADMIN_API_OPERATION_COUNT).toBe(456);
    expect(Object.keys(ADMIN_OPERATIONS)).toHaveLength(456);
    expect(ADMIN_API_SERVER_SHA).toMatch(/^[0-9a-f]{40}$/);
    expect(ADMIN_API_SPEC_SHA256).toMatch(/^[0-9a-f]{64}$/);
    expect(typeof createAdminClient).toBe("function");
    expect(typeof createHonuaAdminClient).toBe("function");
    expect(typeof createAdminRawClient).toBe("function");
    expect(typeof createAdminZarrStoresClient).toBe("function");
    expect(typeof assertAdminBaseUrl).toBe("function");
    expect(HonuaAdminZarrStoresClient).toBeDefined();
  });

  it("creates HonuaAdminClient via createAdminClient and invokes typed operations", async () => {
    let observedUrl = "";
    let observedKey: string | null = null;
    const admin = createAdminClient({
      baseUrl: "https://admin.example.test",
      adminKey: "secret-admin-key",
      fetchFn: async (input, init) => {
        observedUrl = String(input);
        observedKey = new Headers(init?.headers).get("X-API-Key");
        return Response.json({ id: "conn-42", name: "primary" });
      },
    });

    expect(admin).toBeInstanceOf(HonuaAdminClient);
    const result = await admin.call("getConnection", { path: { id: "conn-42" } });
    expect(observedUrl).toBe("https://admin.example.test/api/v1/admin/connections/conn-42");
    expect(observedKey).toBe("secret-admin-key");
    expect(result.data).toEqual({ id: "conn-42", name: "primary" });
  });

  it("wraps HonuaAdminClient or options in HonuaAdminRawClient with operation introspection", async () => {
    const rawFromOptions = createAdminRawClient({
      baseUrl: "https://admin.example.test",
      apiKey: "scoped-key",
      fetchFn: async () => Response.json({ data: [] }),
    });

    expect(rawFromOptions).toBeInstanceOf(HonuaAdminRawClient);
    expect(rawFromOptions.operationCount).toBe(456);
    expect(rawFromOptions.listOperations()).toHaveLength(456);
    expect(rawFromOptions.hasOperation("getConnections")).toBe(true);
    expect(rawFromOptions.hasOperation("nonExistentOperation")).toBe(false);
    expect(rawFromOptions.describeOperation("registerZarrStore")).toMatchObject({
      method: "POST",
      path: "/zarr-stores",
      mutating: true,
    });

    const response = await rawFromOptions.call("listAdminApiKeys", {});
    expect(response.operationId).toBe("listAdminApiKeys");
    expect(response.response.status).toBe(200);

    const existing = createAdminClient({
      baseUrl: "https://admin.example.test",
      fetchFn: async () => Response.json({ title: "Unauthorized" }, { status: 401 }),
    });
    const rawFromClient = createAdminRawClient(existing);
    expect(rawFromClient.adminClient).toBe(existing);
    await expect(rawFromClient.call("listAdminApiKeys", {})).rejects.toBeInstanceOf(HonuaAdminApiError);
  });

  it("rejects insecure non-loopback HTTP base URLs", () => {
    expect(() => createAdminClient({ baseUrl: "http://remote.example.test" })).toThrow(/HTTPS/);
    expect(() => createAdminClient({ baseUrl: "http://127.0.0.1:5000" })).not.toThrow();
  });
});
