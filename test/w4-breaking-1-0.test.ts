import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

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

describe("Wave 4 — 1.0 breaking contract guarantees", () => {
  afterEach(() => {
    clearRegisteredGrpcWebRuntime();
    vi.restoreAllMocks();
  });

  describe("safe finite client defaults & gRPC-Web default transport", () => {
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
          return new Response(JSON.stringify({ features: [] }), {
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
      await expect(optOutClient.queryFeatures({ serviceId: "parcels", layerId: 0 })).rejects.toBeInstanceOf(
        HonuaHttpError,
      );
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
  });

  describe("unified error surface (.code / .reason / .grpcCode / .receipt / HonuaAuthError)", () => {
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
  });

  describe("canonical Query<T> vocabulary & Esri-free native gRPC adapters", () => {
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
  });

  describe("subpath export pruning (54 -> 21) & legacy removals", () => {
    it("exposes 21 package exports (16 stable + 5 experimental) and removes pruned subpaths", () => {
      const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8")) as {
        version: string;
        exports: Record<string, unknown>;
      };
      const keys = Object.keys(pkg.exports);
      expect(pkg.version).toBe("0.6.0");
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
  });
});
