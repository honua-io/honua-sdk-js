import fs from "node:fs";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";

import { PROTOCOL_DEFAULT_CAPABILITIES } from "../src/contract/index.js";
import * as grpcAdapter from "../src/core/grpc-adapter.js";
import { clearRegisteredGrpcWebRuntime, registerGrpcWebRuntime } from "../src/core/grpc-runtime-registry.js";
import { DEFAULT_TIMEOUT_MS, normalizeRetryOptions, normalizeTimeoutMs } from "../src/core/request-pipeline.js";
import { grpcWebRuntimePlugin } from "../src/grpc-web.js";
import {
  HonuaAuthError,
  HonuaClient,
  HonuaDiscoveryError,
  HonuaGrpcError,
  HonuaHttpError,
  HonuaQueryPlanExecutionError,
  HonuaQueryPlanningError,
  type Query,
  explainQuery,
} from "../src/index.js";
import * as rootExports from "../src/index.js";
import * as mapExports from "../src/map/index.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

afterEach(() => {
  clearRegisteredGrpcWebRuntime();
  vi.restoreAllMocks();
});

it("enables a 30s timeout and 2 retries by default, with explicit opt-outs", () => {
  expect(DEFAULT_TIMEOUT_MS).toBe(30_000);
  expect(normalizeTimeoutMs(undefined)).toBe(30_000);
  expect(normalizeTimeoutMs(0)).toBeUndefined();
  expect(normalizeTimeoutMs(-1)).toBeUndefined();

  expect(normalizeRetryOptions(undefined)?.maxRetries).toBe(2);
  expect(normalizeRetryOptions(false)).toBeUndefined();
  expect(normalizeRetryOptions({ maxRetries: 0 })).toBeUndefined();
});

it("retries transient 503 responses by default and stops on retry: false", async () => {
  let defaultAttempts = 0;
  const defaultClient = new HonuaClient({
    baseUrl: "https://example.test",
    retry: { maxRetries: 2, baseDelayMs: 1, maxDelayMs: 2 },
    fetchFn: async () => {
      defaultAttempts += 1;
      if (defaultAttempts < 3) return new Response("unavailable", { status: 503 });
      return new Response(JSON.stringify({ layers: [{ id: 0 }], features: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    },
  });
  await defaultClient.queryFeatures({ serviceId: "parcels", layerId: 0 });
  expect(defaultAttempts).toBe(3);

  let optOutAttempts = 0;
  const optOutClient = new HonuaClient({
    baseUrl: "https://example.test",
    retry: false,
    fetchFn: async () => {
      optOutAttempts += 1;
      return new Response("unavailable", { status: 503 });
    },
  });
  await expect(optOutClient.queryFeatures({ serviceId: "parcels", layerId: 0 })).rejects.toBeInstanceOf(HonuaHttpError);
  expect(optOutAttempts).toBe(1);
});

it("defaults HonuaClient transport to grpc-web when a runtime plugin is provided or registered", () => {
  clearRegisteredGrpcWebRuntime();
  const restDefault = new HonuaClient({ baseUrl: "https://example.test" });
  expect(restDefault.isGrpcWeb).toBe(false);

  const explicitPlugin = new HonuaClient({
    baseUrl: "https://example.test",
    grpcWebRuntime: grpcWebRuntimePlugin,
  });
  expect(explicitPlugin.isGrpcWeb).toBe(true);

  registerGrpcWebRuntime(grpcWebRuntimePlugin);
  const registeredDefault = new HonuaClient({ baseUrl: "https://example.test" });
  expect(registeredDefault.isGrpcWeb).toBe(true);

  const explicitRestOverride = new HonuaClient({
    baseUrl: "https://example.test",
    transport: "rest",
  });
  expect(explicitRestOverride.isGrpcWeb).toBe(false);
});

it("throws HonuaAuthError on HTTP 401 and 403 with statusCode, responseBody, and receipt", async () => {
  for (const [status, expectedReason, expectedCode] of [
    [401, "unauthorized", "core.auth.unauthorized"],
    [403, "forbidden", "core.auth.forbidden"],
  ] as const) {
    const client = new HonuaClient({
      baseUrl: "https://example.test",
      retry: false,
      fetchFn: async () =>
        new Response(JSON.stringify({ error: { message: "denied" } }), {
          status,
          headers: { "Content-Type": "application/json", "x-request-id": `req-${status}` },
        }),
    });
    const caught = await client.queryFeatures({ serviceId: "parcels", layerId: 0 }).catch((err: unknown) => err);
    expect(caught).toBeInstanceOf(HonuaAuthError);
    const authErr = caught as HonuaAuthError;
    expect(authErr.code).toBe(expectedCode);
    expect(authErr.reason).toBe(expectedReason);
    expect(authErr.statusCode).toBe(status);
    expect(authErr.responseBody).toEqual({ error: { message: "denied" } });
    expect(authErr.receipt?.transportStatus).toBe(status);
    expect(authErr.receipt?.correlationId).toBe(`req-${status}`);
    expect("sdkCode" in authErr).toBe(false);
    expect("terminalReceipt" in authErr).toBe(false);
  }
});

it("unifies canonical .code and narrow .reason/.grpcCode without .sdkCode or .terminalReceipt", () => {
  const discovery = new HonuaDiscoveryError("invalid-endpoint", "bad url");
  expect(discovery.code).toBe("discovery.invalid-endpoint");
  expect(discovery.reason).toBe("invalid-endpoint");
  expect("sdkCode" in discovery).toBe(false);

  const planning = new HonuaQueryPlanningError("invalid-query", "bad query");
  expect(planning.code).toBe("query.planning.invalid-query");
  expect(planning.reason).toBe("invalid-query");

  const execution = new HonuaQueryPlanExecutionError("stale-plan", "stale", {}, "discovery-changed");
  expect(execution.code).toBe("query.execution.plan-context-mismatch");
  expect(execution.reason).toBe("stale-plan");
  expect(execution.failureReason).toBe("discovery-changed");

  const grpc = new HonuaGrpcError(14, "unavailable");
  expect(grpc.code).toBe("core.grpc.transient");
  expect(grpc.grpcCode).toBe(14);
  expect(grpc.receipt.protocolCode).toBe(14);
  expect("terminalReceipt" in grpc).toBe(false);

  const http = new HonuaHttpError(503, "down", { ok: false });
  expect(http.code).toBe("core.http.transient");
  expect(http.receipt.transportStatus).toBe(503);
  expect("terminalReceipt" in http).toBe(false);
});

it("compiles canonical fields, includeGeometry, and crs in explainQuery", () => {
  const query: Query<{ id: number; name: string }> = {
    where: "id > 0",
    fields: ["id", "name"],
    includeGeometry: true,
    crs: 4326,
    pagination: { limit: 50 },
  };
  const plan = explainQuery({
    descriptor: {
      id: "parcels",
      protocol: "ogc-features",
      locator: { url: "https://example.test/ogc", collectionId: "parcels" },
      capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-features"],
    },
    query,
  });
  expect(plan.ir.query.fields).toEqual(["id", "name"]);
  expect(plan.ir.query.includeGeometry).toBe(true);
  expect(plan.ir.query.crs).toBe(4326);
});

it("keeps src/core/grpc-*.ts free of Esri wire tokens", () => {
  const coreDir = path.join(REPO_ROOT, "src", "core");
  const grpcFiles = fs.readdirSync(coreDir).filter((name) => /^grpc-.*\.ts$/u.test(name));
  expect(grpcFiles.length).toBeGreaterThan(0);
  for (const file of grpcFiles) {
    const source = fs.readFileSync(path.join(coreDir, file), "utf8");
    expect(source, `${file} must not contain Esri wire tokens`).not.toMatch(
      /\besri(?:Geometry|FieldType|SpatialRel)[A-Za-z]+\b|\besrisrunit_/iu,
    );
  }
  expect(typeof grpcAdapter.toProtoQueryRequest).toBe("function");
});

it("exposes 21 package exports (16 stable + 5 experimental) and removes pruned subpaths", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8")) as {
    version: string;
    exports: Record<string, unknown>;
  };
  const keys = Object.keys(pkg.exports);
  const versionMatch = /^(\d+)\.(\d+)\.\d+(?:[-+].*)?$/.exec(pkg.version);
  expect(versionMatch).not.toBeNull();
  const [major, minor] = [Number(versionMatch?.[1]), Number(versionMatch?.[2])];
  expect(major > 0 || minor >= 6).toBe(true);
  expect(keys).toHaveLength(21);
  expect(keys).toEqual(
    expect.arrayContaining([".", "./browser", "./grpc-web", "./honua", "./contract", "./cloud-native", "./admin"]),
  );
  for (const pruned of [
    "./query-planner",
    "./pmtiles",
    "./cog",
    "./zarr",
    "./exploration",
    "./interactions",
    "./webmap",
    "./expr",
    "./portal",
    "./migration",
    "./agent-safety",
  ]) {
    expect(keys).not.toContain(pruned);
  }
});

it("removes QueryBuilder, feature-service-adapter, and duplicate mountSourceToMapLibre wrappers", async () => {
  expect("QueryBuilder" in rootExports).toBe(false);
  expect("mountSourceToMapLibre" in rootExports).toBe(false);
  expect("mountSourceToMapLibre" in mapExports).toBe(false);
  expect("mountAutomaticSourceToMapLibre" in mapExports).toBe(false);
  expect("createHonuaFeatureServiceLayer" in mapExports).toBe(false);
  expect(typeof mapExports.mountSource).toBe("function");
  const { PrintingClient } = await import("../src/core/printing.js");
  expect(typeof PrintingClient.prototype.exportMap).toBe("function");
  expect("exportWebMap" in PrintingClient.prototype).toBe(false);
});

const ID_TEST_SOURCES = [
  {
    id: "stac",
    protocol: "stac" as const,
    locator: { url: "https://example.test/stac", collectionId: "items" },
    capabilities: PROTOCOL_DEFAULT_CAPABILITIES.stac,
  },
  {
    id: "rec",
    protocol: "ogc-records" as const,
    locator: { url: "https://example.test/rec", collectionId: "c1" },
    capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-records"],
  },
  {
    id: "od",
    protocol: "odata" as const,
    locator: { url: "https://example.test/odata", entitySet: "Parcels" },
    capabilities: PROTOCOL_DEFAULT_CAPABILITIES.odata,
  },
  {
    id: "wfs",
    protocol: "wfs" as const,
    locator: { url: "https://example.test/wfs", typeName: "ns:p" },
    capabilities: PROTOCOL_DEFAULT_CAPABILITIES.wfs,
  },
];

it("honors Query.ids on STAC and fails closed with HonuaCapabilityNotSupportedError on unsupported adapters", async () => {
  const { createDataset } = await import("../src/contract/index.js");
  const { compileQuery } = await import("../src/core/geoparquet-sql.js");
  const { HonuaCapabilityNotSupportedError } = await import("../src/core/errors.js");

  const stacUrls: string[] = [];
  const fetchFn: typeof fetch = async (input) => {
    stacUrls.push(String(input));
    return new Response(JSON.stringify({ type: "FeatureCollection", features: [] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  const client = new HonuaClient({ baseUrl: "https://example.test", retry: false, fetchFn });
  const ds = createDataset({ id: "ids-test", client, sources: ID_TEST_SOURCES });
  await ds.source("stac")!.query({ ids: ["item-1", "item-2"] });
  expect(stacUrls.some((url) => url.includes("ids=item-1%2Citem-2"))).toBe(true);
  await expect(ds.source("rec")!.query({ ids: ["r-1"] })).rejects.toBeInstanceOf(HonuaCapabilityNotSupportedError);
  await expect(ds.source("od")!.query({ ids: ["o-1"] })).rejects.toBeInstanceOf(HonuaCapabilityNotSupportedError);
  await expect(ds.source("wfs")!.query({ ids: ["w-1"] })).rejects.toBeInstanceOf(HonuaCapabilityNotSupportedError);
  expect(() => compileQuery({ ids: [1] }, { sources: ["https://example.test/a.parquet"] })).toThrow(
    HonuaCapabilityNotSupportedError,
  );
});

it("triggers IdentityManager signIn on 1.0 HonuaAuthError interaction_required", async () => {
  const { identityManager } = await import("../src/client-compat/identity-manager.js");
  identityManager.reset();
  let signedIn = false;
  identityManager.registerOAuth2Engine("https://portal.example.test", {
    getCredentials: async () => {
      if (!signedIn) throw new HonuaAuthError("interaction_required", "sign in required");
      return { bearerToken: "fresh-token" };
    },
    signIn: async () => {
      signedIn = true;
    },
  });
  const cred = await identityManager.getCredential("https://portal.example.test/sharing/rest");
  expect(signedIn).toBe(true);
  expect(cred.token).toBe("fresh-token");
  identityManager.reset();
});

it("pins PortalHttpClient service clients to REST even when gRPC-Web runtime is globally registered", async () => {
  const { PortalCompat } = await import("../src/client-compat/portal.js");
  registerGrpcWebRuntime(grpcWebRuntimePlugin);
  const requestedUrls: string[] = [];
  const portal = new PortalCompat({
    portalUrl: "https://portal.example.test",
    fetchFn: async (input) => {
      requestedUrls.push(String(input));
      if (String(input).includes("/sharing/rest/content/items/item-1")) {
        return new Response(
          JSON.stringify({
            id: "item-1",
            title: "Parcels",
            type: "Feature Service",
            url: "https://svc.example.test/rest/services/parcels/FeatureServer",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ layers: [{ id: 0 }], features: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    },
  });
  const opened = await portal.openFeatureLayer("item-1");
  await opened.client.queryFeatures({ serviceId: "parcels", layerId: 0 });
  expect(opened.client.isGrpcWeb).toBe(false);
  expect(requestedUrls.some((url) => url.includes("/FeatureServer/0/query"))).toBe(true);
});

it("maps canonical HonuaFieldType names in Kepler field mapping and preserves offline v1 query fingerprints", async () => {
  const { keplerTypeForGeoServicesFieldType } = await import("../src/kepler/fields.js");
  const { canonicalizeOfflineRegionQuery, offlineRegionQueryFingerprint } = await import("../src/offline/selection.js");
  const { identityDigest } = await import("../src/offline/digest.js");

  expect(keplerTypeForGeoServicesFieldType("string")).toBe("string");
  expect(keplerTypeForGeoServicesFieldType("integer")).toBe("integer");
  expect(keplerTypeForGeoServicesFieldType("double")).toBe("real");
  expect(keplerTypeForGeoServicesFieldType("date")).toBe("timestamp");
  expect(keplerTypeForGeoServicesFieldType("date-only")).toBe("date");
  expect(keplerTypeForGeoServicesFieldType("boolean")).toBe("boolean");
  expect(keplerTypeForGeoServicesFieldType("geometry")).toBe("geojson");

  const scope = canonicalizeOfflineRegionQuery({ fields: ["a"], includeGeometry: true, crs: 4326 });
  const actual = await offlineRegionQueryFingerprint(scope.canonical);
  const legacy = await identityDigest("honua-offline-query", {
    filter: null,
    temporalFilter: null,
    where: null,
    spatialFilter: null,
    outFields: ["a"],
    orderBy: null,
    returnGeometry: true,
    outSr: 4326,
  });
  expect(actual).toBe(legacy);
});
