import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { parseGeoservicesServiceUrl, runGeoservicesImportJob, runMigrationDemo } from "../src/migration/demo.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "honua-migration-demo-"));
  tempDirs.push(dir);
  return dir;
}

function fixtureRoot(): string {
  return fileURLToPath(new URL("./fixtures", import.meta.url));
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("migration demo helpers", () => {
  it("parses geoservices service URL details", () => {
    const parsed = parseGeoservicesServiceUrl("https://example.test/gis/rest/services/incidents/FeatureServer/3");

    expect(parsed).toEqual({
      baseUrl: "https://example.test/gis",
      serviceId: "incidents",
      serviceType: "FeatureServer",
      layerId: 3,
    });
  });

  it("runs geoservices import polling until completion", async () => {
    const requests: Array<{
      url: string;
      method: string;
      headers: Record<string, string>;
      body: string;
    }> = [];
    let pollCount = 0;

    const fetchFn: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const method = init?.method ?? "GET";
      const headers = normalizeHeaders(init?.headers);
      const body =
        typeof init?.body === "string"
          ? init.body
          : init?.body instanceof Uint8Array
            ? Buffer.from(init.body).toString("utf8")
            : "";

      requests.push({ url, method, headers, body });

      if (url.endsWith("/api/v1/admin/import/geoservices/start")) {
        return new Response(JSON.stringify({ jobId: "job-123", statusUrl: "jobs/job-123" }), {
          status: 202,
          headers: { "Content-Type": "application/json" },
        });
      }

      if (url.endsWith("/api/v1/admin/import/geoservices/jobs/job-123")) {
        pollCount += 1;
        if (pollCount === 1) {
          return new Response(
            JSON.stringify({
              jobId: "job-123",
              status: 6,
              currentPhase: "CopyingAttachments",
              featuresProcessed: 0,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        return new Response(
          JSON.stringify({
            jobId: "job-123",
            status: 8,
            sourceServiceUrl: "https://arcgis.example/rest/services/incidents/FeatureServer",
            sourceLayerId: 0,
            currentPhase: "Done",
            featuresProcessed: 42,
            estimatedTotalFeatures: 42,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
    }) as typeof fetch;

    const result = await runGeoservicesImportJob({
      adminBaseUrl: "http://127.0.0.1:5050",
      adminApiKey: "demo-key",
      sourceServiceUrl: "https://arcgis.example/rest/services/incidents/FeatureServer",
      layerId: 0,
      tableName: "incidents",
      pollIntervalMs: 1,
      timeoutMs: 5_000,
      fetchFn,
    });

    expect(result.jobId).toBe("job-123");
    expect(result.status).toBe("Completed");
    expect(result.pollCount).toBe(2);
    expect(result.featuresProcessed).toBe(42);

    const startRequest = requests.find((request) => request.url.endsWith("/start"));
    expect(startRequest?.method).toBe("POST");
    expect(startRequest?.headers["x-api-key"]).toBe("demo-key");
    expect(startRequest?.body).toContain('"tableName":"incidents"');
  });

  it("rejects cross-origin geoservices import status URLs before polling with the admin key", async () => {
    const requests: Array<{ url: string; headers: Record<string, string> }> = [];

    const fetchFn: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const headers = normalizeHeaders(init?.headers);
      requests.push({ url, headers });

      if (url.endsWith("/api/v1/admin/import/geoservices/start")) {
        return new Response(
          JSON.stringify({
            jobId: "job-123",
            statusUrl: "https://attacker.example/jobs/job-123",
          }),
          {
            status: 202,
            headers: { "Content-Type": "application/json" },
          },
        );
      }

      return new Response(JSON.stringify({ error: "unexpected poll" }), { status: 500 });
    }) as typeof fetch;

    await expect(
      runGeoservicesImportJob({
        adminBaseUrl: "http://127.0.0.1:5050",
        adminApiKey: "demo-key",
        sourceServiceUrl: "https://arcgis.example/rest/services/incidents/FeatureServer",
        layerId: 0,
        tableName: "incidents",
        pollIntervalMs: 1,
        timeoutMs: 5_000,
        fetchFn,
      }),
    ).rejects.toThrow("Import job status URL must stay on http://127.0.0.1:5050");

    expect(requests).toHaveLength(1);
    expect(requests[0]?.headers["x-api-key"]).toBe("demo-key");
    expect(requests.some((request) => hasOrigin(request.url, "https://attacker.example"))).toBe(false);
  });

  it("rejects same-origin geoservices import status URLs outside the import API path", async () => {
    const requests: Array<{ url: string; headers: Record<string, string> }> = [];

    const fetchFn: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const headers = normalizeHeaders(init?.headers);
      requests.push({ url, headers });

      if (url.endsWith("/api/v1/admin/import/geoservices/start")) {
        return new Response(
          JSON.stringify({
            jobId: "job-123",
            statusUrl: "/api/v1/admin/import/geoservices-other/jobs/job-123",
          }),
          {
            status: 202,
            headers: { "Content-Type": "application/json" },
          },
        );
      }

      return new Response(JSON.stringify({ error: "unexpected poll" }), { status: 500 });
    }) as typeof fetch;

    await expect(
      runGeoservicesImportJob({
        adminBaseUrl: "http://127.0.0.1:5050",
        adminApiKey: "demo-key",
        sourceServiceUrl: "https://arcgis.example/rest/services/incidents/FeatureServer",
        layerId: 0,
        tableName: "incidents",
        pollIntervalMs: 1,
        timeoutMs: 5_000,
        fetchFn,
      }),
    ).rejects.toThrow("Import job status URL must stay under /api/v1/admin/import/geoservices/");

    expect(requests).toHaveLength(1);
    expect(requests[0]?.headers["x-api-key"]).toBe("demo-key");
  });

  it("rejects geoservices import status URLs with encoded path separators", async () => {
    const requests: Array<{ url: string; headers: Record<string, string> }> = [];

    const fetchFn: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const headers = normalizeHeaders(init?.headers);
      requests.push({ url, headers });

      if (url.endsWith("/api/v1/admin/import/geoservices/start")) {
        return new Response(
          JSON.stringify({
            jobId: "job-123",
            statusUrl: "/api/v1/admin/import/geoservices/%2F..%2Fgeoservices-other/jobs/job-123",
          }),
          {
            status: 202,
            headers: { "Content-Type": "application/json" },
          },
        );
      }

      return new Response(JSON.stringify({ error: "unexpected poll" }), { status: 500 });
    }) as typeof fetch;

    await expect(
      runGeoservicesImportJob({
        adminBaseUrl: "http://127.0.0.1:5050",
        adminApiKey: "demo-key",
        sourceServiceUrl: "https://arcgis.example/rest/services/incidents/FeatureServer",
        layerId: 0,
        tableName: "incidents",
        pollIntervalMs: 1,
        timeoutMs: 5_000,
        fetchFn,
      }),
    ).rejects.toThrow("Import job status URL must stay under /api/v1/admin/import/geoservices/");

    expect(requests).toHaveLength(1);
    expect(requests[0]?.headers["x-api-key"]).toBe("demo-key");
  });

  it("redacts API keys from migration demo error messages", async () => {
    const apiKey = "demo-key-secret";
    const fetchFn: typeof fetch = (async () =>
      new Response(
        JSON.stringify({
          error: `apiKey=${apiKey} is invalid`,
        }),
        {
          status: 500,
          headers: { "Content-Type": "application/json" },
        },
      )) as typeof fetch;

    await expect(
      runGeoservicesImportJob({
        adminBaseUrl: "http://127.0.0.1:5050",
        adminApiKey: apiKey,
        sourceServiceUrl: "https://arcgis.example/rest/services/incidents/FeatureServer",
        layerId: 0,
        tableName: "incidents",
        fetchFn,
      }),
    ).rejects.toThrow("[REDACTED]");

    await expect(
      runGeoservicesImportJob({
        adminBaseUrl: "http://127.0.0.1:5050",
        adminApiKey: apiKey,
        sourceServiceUrl: "https://arcgis.example/rest/services/incidents/FeatureServer",
        layerId: 0,
        tableName: "incidents",
        fetchFn,
      }),
    ).rejects.not.toThrow(apiKey);
  });

  it("reconciles the service and layer published by the completed import", async () => {
    const paths: string[] = [];
    const options = importedDemo({
      jobId: "test-job",
      serviceName: "published",
      sourceLayerId: 4,
      publishedLayerId: 0,
    });
    options.reconciliationOptions.fetchFn = async (input) => {
      const url = new URL(String(input));
      paths.push(url.pathname);
      if (url.searchParams.has("returnCountOnly")) return Response.json({ count: 1 });
      if (url.searchParams.has("returnIdsOnly")) return Response.json({ objectIdFieldName: "OID", objectIds: [1] });
      const spatialReference = { wkid: 4326 };
      return Response.json({
        type: "Feature Layer",
        geometryType: "esriGeometryPoint",
        objectIdField: "OID",
        fields: [{ name: "OID", type: "esriFieldTypeOID" }],
        spatialReference,
        features: [{ attributes: { OID: 1 }, geometry: { x: 1, y: 2 } }],
      });
    };

    const report = await runMigrationDemo(options);

    expect(report.passed).toBe(true);
    expect(report.import).toMatchObject({ serviceName: "published", publishedLayerId: 0 });
    expect(report.reconciliation).toMatchObject({ targetServiceId: "published", targetLayerId: 0 });
    expect([...new Set(paths.map((path) => path.replace(/\/query$/, "")))].sort()).toEqual([
      "/rest/services/published/FeatureServer/0",
      "/rest/services/source/FeatureServer/4",
    ]);
  });

  it.each([
    [{ serviceName: "published", sourceLayerId: 4 }, undefined, "did not identify its published target"],
    [{ serviceName: "published", publishedLayerId: -1 }, undefined, "did not identify its published target"],
    [{ publishedLayerId: 0 }, undefined, "did not identify its published target"],
    [{ serviceName: "another-service", publishedLayerId: 0 }, undefined, "different target service"],
    [{ serviceName: "published", publishedLayerId: 0 }, 4, "differs from the layer published"],
    [{ jobId: "other-job", serviceName: "published", publishedLayerId: 0 }, undefined, "different job identifier"],
    [{ jobId: undefined, serviceName: "published", publishedLayerId: 0 }, undefined, "different job identifier"],
    [{ sourceServiceUrl: "http://source.test/rest/services/other/FeatureServer" }, undefined, "requested source"],
    [{ sourceLayerId: 0 }, undefined, "requested source"],
    [{ sourceLayerId: undefined }, undefined, "requested source"],
  ] as const)(
    "rejects an unverified import target before reconciliation %#",
    async (progress, targetLayerId, error) => {
      const options = importedDemo(progress);
      await expect(
        runMigrationDemo({ ...options, reconciliationOptions: { ...options.reconciliationOptions, targetLayerId } }),
      ).rejects.toThrow(error);
    },
  );

  it.each([
    { sourceServiceId: "other" },
    { sourceBaseUrl: "http://another.test" },
    { sourceServiceType: "MapServer" as const },
    { layerId: 5 },
  ])("rejects a reconciliation source that differs from the actual import %#", async (overrides) => {
    const options = importedDemo({ serviceName: "published", publishedLayerId: 0 });
    await expect(
      runMigrationDemo({ ...options, reconciliationOptions: { ...options.reconciliationOptions, ...overrides } }),
    ).rejects.toThrow("Reconciliation source does not match");
  });

  it("rejects a conflicting layer embedded in the import source URL", async () => {
    const options = importedDemo({});
    options.importOptions.sourceServiceUrl += "/5";
    await expect(runMigrationDemo(options)).rejects.toThrow("Reconciliation source does not match");
  });

  it("refuses to poll another job under the correct import API path", async () => {
    const options = importedDemo({});
    let requests = 0;
    options.importOptions.fetchFn = async () => {
      requests += 1;
      return Response.json({ jobId: "test-job", statusUrl: "jobs/other-job" });
    };
    await expect(runMigrationDemo(options)).rejects.toThrow("does not identify the started job");
    expect(requests).toBe(1);
  });

  it("runs migration demo codemod stage and writes fixture output", async () => {
    const outputDir = makeTempDir();
    const report = await runMigrationDemo({
      fixtureName: "client-ready-app",
      fixturesRoot: fixtureRoot(),
      outputDir,
      skipImport: true,
      skipReconciliation: true,
    });

    expect(report.passed).toBe(true);
    expect(report.elapsedMs).toBeGreaterThanOrEqual(0);
    expect(report.migration.readiness).toBe("ready");
    expect(report.migration.codemodResult.metrics.manualCallSites).toBe(0);
    expect(fs.existsSync(path.join(report.workingAppDir, "src", "main.ts"))).toBe(true);
  });
});

function importedDemo(progress: Record<string, unknown>) {
  return {
    fixtureName: "client-ready-app",
    fixturesRoot: fixtureRoot(),
    outputDir: makeTempDir(),
    importOptions: {
      adminBaseUrl: "http://admin.test",
      sourceServiceUrl: "http://source.test/rest/services/source/FeatureServer",
      layerId: 4,
      tableName: "requested",
      fetchFn: (async (input, init) => {
        if (String(input).endsWith("/start")) {
          expect(JSON.parse(String(init?.body))).toMatchObject({ tableName: "requested", serviceName: "published" });
          return Response.json({ jobId: "test-job" });
        }
        return Response.json({
          jobId: "test-job",
          status: "Completed",
          sourceServiceUrl: "http://source.test/rest/services/source/FeatureServer",
          sourceLayerId: 4,
          ...progress,
        });
      }) satisfies typeof fetch,
    },
    reconciliationOptions: {
      sourceBaseUrl: "http://source.test",
      sourceServiceId: "source",
      targetBaseUrl: "http://published.test",
      targetServiceId: "published",
      layerId: 4,
      verifyObjectIds: true,
      fetchFn: (async () => {
        throw new Error("Unexpected reconciliation request");
      }) as typeof fetch,
    },
  };
}

/**
 * Exact origin comparison via `URL` parsing, not substring/`startsWith`
 * matching (which can be spoofed by a host such as
 * `https://attacker.example.evil.test`).
 */
function hasOrigin(url: string, origin: string): boolean {
  try {
    return new URL(url).origin === new URL(origin).origin;
  } catch {
    return false;
  }
}

function normalizeHeaders(headers: HeadersInit | undefined): Record<string, string> {
  if (!headers) {
    return {};
  }

  const normalized: Record<string, string> = {};
  const entries = new Headers(headers).entries();
  for (const [key, value] of entries) {
    normalized[key] = value;
  }
  return normalized;
}
