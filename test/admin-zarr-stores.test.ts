import { describe, expect, it, vi } from "vitest";

import { HonuaAdminZarrStoresClient, createAdminClient, createAdminZarrStoresClient } from "@honua/sdk-js/admin";
import { HonuaClient } from "@honua/sdk-js/honua";
import { HonuaZarrError, HonuaZarrServiceError, createZarrClient } from "@honua/sdk-js/zarr";

const serverRegistration = {
  id: 41,
  layerId: 7,
  name: "temperature",
  description: "Daily temperature",
  provider: "AwsS3",
  bucket: "coverage-data",
  rootPath: "temperature/daily.zarr",
  zarrFormat: 3,
  srid: 4326,
  variableCount: 1,
  primaryVariable: "temperature",
  variables: [
    {
      name: "temperature",
      shape: [12, 256, 256],
      chunks: [1, 64, 64],
      dataType: "<f4",
      compressor: "gzip",
      dimensionNames: ["time", "y", "x"],
    },
  ],
  metadataScannedAt: "2026-08-13T00:00:00Z",
  createdAt: "2026-08-12T00:00:00Z",
} as const;

function jsonResponse(payload: unknown, status = 200): Response {
  const body = JSON.stringify(payload);
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "application/json",
      "Content-Length": String(new TextEncoder().encode(body).length),
    },
  });
}

describe("control-plane Zarr store administration (@honua/sdk-js/admin)", () => {
  it("executes register, list, get, refresh, and unregister via HonuaAdminClient", async () => {
    const requests: Array<{ method: string; path: string; search: string; key: string | null }> = [];
    const admin = createAdminClient({
      baseUrl: "https://admin.example.test",
      adminKey: "admin-secret",
      fetchFn: async (input, init) => {
        const request = new Request(input, init);
        const url = new URL(request.url);
        requests.push({
          method: request.method,
          path: url.pathname,
          search: url.search,
          key: request.headers.get("X-API-Key"),
        });
        if (request.method === "POST" && url.pathname === "/api/v1/admin/zarr-stores") {
          return jsonResponse(serverRegistration, 201);
        }
        if (request.method === "GET" && url.pathname === "/api/v1/admin/zarr-stores") {
          return jsonResponse([serverRegistration]);
        }
        if (request.method === "GET" && url.pathname === "/api/v1/admin/zarr-stores/41") {
          return jsonResponse(serverRegistration);
        }
        if (request.method === "POST" && url.pathname === "/api/v1/admin/zarr-stores/41/refresh") {
          return jsonResponse(serverRegistration);
        }
        if (request.method === "DELETE" && url.pathname === "/api/v1/admin/zarr-stores/41") {
          return new Response(null, { status: 204 });
        }
        return new Response("not found", { status: 404 });
      },
    });

    const stores = createAdminZarrStoresClient(admin);
    expect(stores).toBeInstanceOf(HonuaAdminZarrStoresClient);

    const registered = await stores.register({
      layerId: 7,
      name: "temperature",
      provider: "AwsS3",
      bucket: "coverage-data",
      rootPath: "temperature/daily.zarr",
    });
    expect(registered).toMatchObject({ id: 41, zarrFormat: 3, variables: [{ dataType: "float32" }] });

    const listed = await stores.list(7);
    expect(listed).toHaveLength(1);
    expect(await stores.get(41)).toMatchObject({ id: 41, layerId: 7 });
    expect(await stores.refresh(41)).toMatchObject({ metadataScannedAt: "2026-08-13T00:00:00Z" });
    await expect(stores.unregister(41)).resolves.toBeUndefined();

    expect(requests).toEqual([
      { method: "POST", path: "/api/v1/admin/zarr-stores", search: "", key: "admin-secret" },
      { method: "GET", path: "/api/v1/admin/zarr-stores", search: "?layerId=7", key: "admin-secret" },
      { method: "GET", path: "/api/v1/admin/zarr-stores/41", search: "", key: "admin-secret" },
      { method: "POST", path: "/api/v1/admin/zarr-stores/41/refresh", search: "", key: "admin-secret" },
      { method: "DELETE", path: "/api/v1/admin/zarr-stores/41", search: "", key: "admin-secret" },
    ]);
  });

  it("translates HonuaAdminApiError failures to HonuaZarrServiceError", async () => {
    const admin = createAdminClient({
      baseUrl: "https://admin.example.test",
      retry: { maxRetries: 0 },
      fetchFn: async () => jsonResponse({ title: "Conflict", detail: "Already registered" }, 409),
    });
    const stores = createAdminZarrStoresClient(admin);

    await expect(
      stores.register({
        layerId: 7,
        name: "dup",
        provider: "AwsS3",
        bucket: "coverage-data",
        rootPath: "temperature/daily.zarr",
      }),
    ).rejects.toSatisfy((error: unknown) => error instanceof HonuaZarrServiceError && error.statusCode === 409);
  });

  it("supports HonuaClient targets and validates unsafe paths before network I/O", async () => {
    const fetchFn = vi.fn(async () => jsonResponse([serverRegistration]));
    const client = new HonuaClient({ baseUrl: "https://zarr.example.test", apiKey: "k", fetchFn });
    const stores = createAdminZarrStoresClient(client);

    await expect(stores.list(7)).resolves.toHaveLength(1);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    await expect(
      stores.register({
        layerId: 7,
        name: "bad",
        provider: "Local",
        bucket: "local",
        rootPath: "../escape.zarr",
      }),
    ).rejects.toMatchObject({ code: "invalid-request" });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(() => createAdminZarrStoresClient(client, { adminBasePath: "/admin/zarr-stores" })).toThrow(HonuaZarrError);
  });

  it("preserves deprecated HonuaZarrClient delegation to control-plane Zarr stores", async () => {
    const fetchFn = vi.fn(async () => jsonResponse(serverRegistration));
    const client = new HonuaClient({ baseUrl: "https://zarr.example.test", fetchFn });
    const zarr = createZarrClient(client);

    const fetched = await zarr.get(41);
    expect(fetched).toMatchObject({ id: 41, primaryVariable: "temperature" });
  });
});
