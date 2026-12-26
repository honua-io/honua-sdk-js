import { expect, it, vi } from "vitest";
import { createAdminClient } from "../src/admin/index.js";
import { HonuaError, HonuaTimeoutError } from "../src/errors.js";
import { createHonua } from "../src/index.js";

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function textResponse(body: string): Response {
  return new Response(body, {
    status: 200,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}

const SERVICE_LIST_ENVELOPE = {
  success: true,
  data: {
    items: [
      {
        serviceName: "test_service",
        description: "Test Feature Service",
        layerCount: 2,
        enabledProtocols: ["GeoServices", "OgcFeatures"],
      },
    ],
    page: 1,
    pageSize: 50,
    total: 1,
    layerTotal: 2,
  },
};

const CAPABILITIES_ENVELOPE = {
  success: true,
  data: {
    serverVersion: "2026.1.0-preview.1",
    metadataApiVersion: "v2",
    metadataSchemaVersion: "2.0.0",
    compatibility: {
      serverVersion: "2026.1.0-preview.1",
      releaseChannel: "preview",
      adminApiMajor: "v1",
      metadataApiVersion: "v2",
      metadataSchemaVersion: "2.0.0",
    },
  },
};

it("unwraps Honua server ApiResponse<ServiceListPage> envelope for listServices", async () => {
  const mockFetch = vi.fn(async () => jsonResponse(SERVICE_LIST_ENVELOPE));
  const admin = createAdminClient(
    createHonua({
      baseUrl: "http://localhost:5000",
      apiKey: "test-key",
      fetch: mockFetch as typeof fetch,
    }),
  );

  const services = await admin.listServices();
  expect(services).toEqual([
    { id: "test_service", name: "test_service", layerCount: 2, protocols: ["GeoServices", "OgcFeatures"] },
  ]);
  expect(mockFetch).toHaveBeenCalledWith(
    "http://localhost:5000/api/v1/admin/services",
    expect.objectContaining({ headers: expect.objectContaining({ "X-API-Key": "test-key" }) }),
  );
});

it("retains flat { services } array support for listServices", async () => {
  const mockFetch = vi.fn(async () =>
    jsonResponse({ services: [{ id: "svc-1", name: "parcels", layerCount: 1, protocols: ["OgcFeatures"] }] }),
  );
  const admin = createAdminClient(createHonua({ baseUrl: "http://localhost:5000", fetch: mockFetch as typeof fetch }));

  expect(await admin.listServices()).toEqual([
    { id: "svc-1", name: "parcels", layerCount: 1, protocols: ["OgcFeatures"] },
  ]);
});

it("parses text/plain readiness responses from /healthz/ready", async () => {
  const mockFetch = vi.fn(async () => textResponse("Ready"));
  const admin = createAdminClient(createHonua({ baseUrl: "http://localhost:5000", fetch: mockFetch as typeof fetch }));

  expect(await admin.health()).toEqual({ status: "Ready" });
});

it("parses JSON readiness responses from /healthz/ready", async () => {
  const mockFetch = vi.fn(async () => jsonResponse({ status: "healthy", version: "2026.1.0" }));
  const admin = createAdminClient(createHonua({ baseUrl: "http://localhost:5000", fetch: mockFetch as typeof fetch }));

  expect(await admin.health()).toEqual({ status: "healthy", version: "2026.1.0" });
});

it("enforces timeoutMs while reading a delayed /healthz/ready body", async () => {
  const mockFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const signal = init?.signal;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const timer = setTimeout(() => {
          controller.enqueue(new TextEncoder().encode("Ready"));
          controller.close();
        }, 100);
        signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          controller.error(signal.reason ?? new DOMException("Aborted", "AbortError"));
        });
      },
    });
    return new Response(stream, {
      status: 200,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  });

  const admin = createAdminClient(
    createHonua({
      baseUrl: "http://localhost:5000",
      timeoutMs: 10,
      retries: 0,
      fetch: mockFetch as typeof fetch,
    }),
  );

  await expect(admin.health()).rejects.toThrow(HonuaTimeoutError);
});

it("unwraps Honua server ApiResponse<AdminCapabilitiesResponse> for compatibility", async () => {
  const mockFetch = vi.fn(async () => jsonResponse(CAPABILITIES_ENVELOPE));
  const admin = createAdminClient(
    createHonua({
      baseUrl: "http://localhost:5000",
      apiKey: "test-key",
      fetch: mockFetch as typeof fetch,
    }),
  );

  expect(await admin.compatibility()).toEqual({
    serverVersion: "2026.1.0-preview.1",
    releaseChannel: "preview",
    adminApiMajor: "v1",
    metadataApiVersion: "v2",
    metadataSchemaVersion: "2.0.0",
  });
});

it("refuses unrecognized replies from listServices, health, and compatibility", async () => {
  const nonObject = createAdminClient(
    createHonua({
      baseUrl: "http://localhost:5000",
      retries: 0,
      fetch: async () => jsonResponse(["not-an-object"]),
    }),
  );
  await expect(nonObject.listServices()).rejects.toThrow(HonuaError);

  const admin = createAdminClient(
    createHonua({
      baseUrl: "http://localhost:5000",
      retries: 0,
      fetch: async () => jsonResponse({ unexpected: true }),
    }),
  );
  await expect(admin.health()).rejects.toThrow(/status string/);
  await expect(admin.compatibility()).rejects.toThrow(/serverVersion/);
});
