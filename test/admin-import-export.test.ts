import { expect, it, vi } from "vitest";
import {
  HonuaImportTargetExistsError,
  cancelExportOperation,
  cancelImportJob,
  createAdminClient,
  exportLayer,
  getExportOperationStatus,
  getImportFormats,
  getImportJobStatus,
  importDataset,
  isHonuaImportTargetExistsError,
} from "../src/admin/index.js";

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeAdmin(fetchFn: typeof fetch) {
  return createAdminClient({
    baseUrl: "https://honua.example",
    apiKey: "test-admin-key",
    fetchFn,
    retry: { maxRetries: 0 },
  });
}

it("admin import: lists supported import formats from GET /api/v1/admin/import/formats", async () => {
  const fetchFn = vi.fn<typeof fetch>(async () =>
    jsonResponse({
      supportedExtensions: [".geojson", ".gpkg", ".zip"],
      formatDescriptions: { ".geojson": "GeoJSON", ".gpkg": "GeoPackage" },
    }),
  );
  const formats = await getImportFormats(makeAdmin(fetchFn));
  expect(formats.supportedExtensions).toContain(".gpkg");
  expect(String(fetchFn.mock.calls[0]?.[0])).toBe("https://honua.example/api/v1/admin/import/formats");
});

it("uploads a file via multipart/form-data to POST /api/v1/admin/import/upload (sync 200)", async () => {
  const calls: { url: string; body: BodyInit | null | undefined }[] = [];
  const fetchFn = vi.fn<typeof fetch>(async (input, init) => {
    calls.push({ url: String(input), body: init?.body });
    return jsonResponse({ success: true, tableName: "parcels", featureCount: 12, format: "GeoJson" });
  });
  const bytes = new TextEncoder().encode('{"type":"FeatureCollection","features":[]}');
  const outcome = await importDataset(makeAdmin(fetchFn), {
    source: { kind: "file", file: bytes, fileName: "parcels.geojson", contentType: "application/geo+json" },
    tableName: "parcels",
    targetSchema: "public",
    targetSrid: 4326,
    loadMode: "Replace",
  });
  expect(outcome.kind).toBe("completed");
  if (outcome.kind === "completed") expect(outcome.result.featureCount).toBe(12);
  expect(calls[0]?.url).toBe("https://honua.example/api/v1/admin/import/upload");
  const form = calls[0]?.body as FormData;
  expect(form.get("TableName")).toBe("parcels");
  expect(form.get("TargetSchema")).toBe("public");
  expect(form.get("TargetSrid")).toBe("4326");
  expect(form.get("LoadMode")).toBe("Replace");
  expect(form.get("OverwriteExisting")).toBeNull();
});

it("maps 409 import.target_exists to HonuaImportTargetExistsError on URL import", async () => {
  const bodies: Record<string, unknown>[] = [];
  const fetchFn = vi.fn<typeof fetch>(async (_input, init) => {
    bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return new Response(
      JSON.stringify({
        type: "https://honua.io/problems/admin",
        title: "Conflict",
        status: 409,
        detail: "A table with this name already exists.",
        code: "import.target_exists",
      }),
      { status: 409, headers: { "Content-Type": "application/problem+json" } },
    );
  });

  const error = await importDataset(makeAdmin(fetchFn), {
    source: { kind: "url", sourceUrl: "https://data.example/parcels.geojson" },
    tableName: "parcels",
    targetSchema: "public",
  }).catch((caught: unknown) => caught);

  expect(error).toBeInstanceOf(HonuaImportTargetExistsError);
  expect(isHonuaImportTargetExistsError(error)).toBe(true);
  expect(error).toMatchObject({
    statusCode: 409,
    errorCode: "import.target_exists",
    tableName: "parcels",
    targetSchema: "public",
  });
  expect(bodies[0]).toEqual({
    sourceUrl: "https://data.example/parcels.geojson",
    tableName: "parcels",
    targetSchema: "public",
  });
});

it("sends loadMode on URL import only when explicitly provided", async () => {
  const bodies: Record<string, unknown>[] = [];
  const fetchFn = vi.fn<typeof fetch>(async (_input, init) => {
    bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return jsonResponse({ success: true, tableName: "parcels", featureCount: 5 });
  });

  const outcome = await importDataset(makeAdmin(fetchFn), {
    source: { kind: "url", sourceUrl: "https://data.example/parcels.geojson" },
    tableName: "parcels",
    targetSchema: "public",
    loadMode: "Append",
  });

  expect(outcome.kind).toBe("completed");
  expect(bodies[0]).toEqual({
    sourceUrl: "https://data.example/parcels.geojson",
    tableName: "parcels",
    targetSchema: "public",
    loadMode: "Append",
  });
});

it("imports from URL via POST /api/v1/admin/import/upload-url and polls 202 jobs to completion", async () => {
  let polls = 0;
  const fetchFn = vi.fn<typeof fetch>(async (input) => {
    const url = String(input);
    if (url.endsWith("/import/upload-url")) {
      return jsonResponse(
        {
          jobId: "imp-42",
          message: "File queued for background processing",
          statusUrl: "/api/v1/admin/import/jobs/imp-42",
          cancelUrl: "/api/v1/admin/import/jobs/imp-42/cancel",
        },
        202,
      );
    }
    polls += 1;
    const status = polls < 2 ? "Processing" : "Completed";
    return jsonResponse({ jobId: "imp-42", status, featuresProcessed: polls * 500, tableName: "roads" });
  });
  const seen: string[] = [];
  const outcome = await importDataset(makeAdmin(fetchFn), {
    source: { kind: "url", sourceUrl: "https://data.example/roads.parquet", fileName: "roads.parquet" },
    tableName: "roads",
    forceBackground: true,
    poll: { pollIntervalMs: 1, maxWaitMs: 5_000, onProgress: (p) => seen.push(String(p.status)) },
  });
  expect(outcome.kind).toBe("job-completed");
  if (outcome.kind === "job-completed") {
    expect(outcome.accepted.jobId).toBe("imp-42");
    expect(outcome.progress.status).toBe("Completed");
  }
  expect(seen).toEqual(["Processing", "Completed"]);
});

it("returns accepted immediately when HTTP 202 is received without poll options", async () => {
  const fetchFn = vi.fn<typeof fetch>(async () =>
    jsonResponse(
      { jobId: "imp-9", message: "Queued", statusUrl: "/api/v1/admin/import/jobs/imp-9", cancelUrl: "/cancel" },
      202,
    ),
  );
  const outcome = await importDataset(makeAdmin(fetchFn), {
    source: { kind: "url", sourceUrl: "https://data.example/a.gpkg" },
    tableName: "assets",
  });
  expect(outcome.kind).toBe("accepted");
  if (outcome.kind === "accepted") expect(outcome.accepted.jobId).toBe("imp-9");
});

it("reads and cancels an import job by jobId", async () => {
  const fetchFn = vi.fn<typeof fetch>(async (input) => {
    if (String(input).endsWith("/cancel")) return jsonResponse({ jobId: "j1", message: "Cancelled" });
    return jsonResponse({ jobId: "j1", status: "Processing", featuresProcessed: 20 });
  });
  const admin = makeAdmin(fetchFn);
  expect((await getImportJobStatus(admin, "j1")).featuresProcessed).toBe(20);
  expect((await cancelImportJob(admin, "j1")).message).toBe("Cancelled");
});

it("validates required tableName and fileName for raw binary uploads", async () => {
  const admin = makeAdmin(vi.fn<typeof fetch>());
  await expect(
    importDataset(admin, { source: { kind: "url", sourceUrl: "https://x.test/a.csv" }, tableName: "  " }),
  ).rejects.toThrow(/tableName/);
  await expect(
    importDataset(admin, { source: { kind: "file", file: new Uint8Array([1, 2]) }, tableName: "pts" }),
  ).rejects.toThrow(/fileName/);
});

it("admin export: downloads a sync CSV stream and exposes filename, bytes, toText, and toStream", async () => {
  const fetchFn = vi.fn<typeof fetch>(
    async () =>
      new Response("id,name\n1,Parcel A\n", {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="parcels_layer0.csv"',
        },
      }),
  );
  const result = await exportLayer(makeAdmin(fetchFn), {
    serviceName: "parcels",
    layerIndex: 0,
    format: "csv",
    where: "status = 'active'",
    bbox: [-122.5, 37.7, -122.3, 37.8],
    outFields: ["id", "name"],
    outSr: 4326,
  });
  expect(result.kind).toBe("stream");
  if (result.kind === "stream") {
    expect(result.filename).toBe("parcels_layer0.csv");
    expect(result.toText()).toContain("Parcel A");
    const reader = result.toStream().getReader();
    const first = await reader.read();
    expect(first.value?.byteLength).toBe(result.bytes.byteLength);
  }
  const url = new URL(String(fetchFn.mock.calls[0]?.[0]));
  expect(url.pathname).toBe("/api/v1/admin/services/parcels/layers/0/export");
  expect(url.searchParams.get("format")).toBe("csv");
  expect(url.searchParams.get("bbox")).toBe("-122.5,37.7,-122.3,37.8");
  expect(url.searchParams.get("outFields")).toBe("id,name");
  expect(url.searchParams.get("outSR")).toBe("4326");
});

it("polls 202 async export via GET /api/v1/admin/operations/{operationId}", async () => {
  let step = 0;
  const fetchFn = vi.fn<typeof fetch>(async (input) => {
    const url = String(input);
    if (url.includes("/export")) {
      return jsonResponse(
        {
          operationId: "exp-99",
          message: "Export queued for background processing.",
          totalFeatures: 120000,
          statusUrl: "/api/v1/admin/operations/exp-99",
        },
        202,
      );
    }
    step += 1;
    if (step === 1) return jsonResponse({ jobId: "exp-99", status: "Processing", processedFeatures: 60000 });
    return jsonResponse({
      jobId: "exp-99",
      status: "Completed",
      processedFeatures: 120000,
      downloadUrl: "https://storage.example/exports/exp-99.parquet",
    });
  });
  const result = await exportLayer(makeAdmin(fetchFn), {
    serviceName: "parcels",
    layerIndex: 0,
    format: "geoparquet",
    poll: { pollIntervalMs: 1, maxWaitMs: 5_000 },
  });
  expect(result.kind).toBe("completed");
  if (result.kind === "completed") {
    expect(result.downloadUrl).toBe("https://storage.example/exports/exp-99.parquet");
    expect(result.progress.processedFeatures).toBe(120000);
  }
});

it("supports status lookup, cancel, and rejects invalid bbox or layerIndex", async () => {
  const fetchFn = vi.fn<typeof fetch>(async (input) => {
    if (String(input).endsWith("/cancel")) return jsonResponse({ cancelled: true });
    return jsonResponse({ jobId: "op-1", status: "Queued" });
  });
  const admin = makeAdmin(fetchFn);
  expect((await getExportOperationStatus(admin, "op-1")).status).toBe("Queued");
  await cancelExportOperation(admin, "op-1");
  await expect(exportLayer(admin, { serviceName: "svc", layerIndex: -1, format: "gpkg" })).rejects.toThrow(
    /layerIndex/,
  );
  await expect(
    exportLayer(admin, { serviceName: "svc", layerIndex: 0, format: "gpkg", bbox: [10, 10, 5, 20] }),
  ).rejects.toThrow(/bbox/);
});

it("preserves parsed application/geo+json payloads on sync plugin exports", async () => {
  const featureCollection = {
    type: "FeatureCollection",
    features: [{ type: "Feature", id: 1, geometry: null, properties: { name: "Parcel A" } }],
  };
  const fetchFn = vi.fn<typeof fetch>(
    async () =>
      new Response(JSON.stringify(featureCollection), {
        status: 200,
        headers: {
          "Content-Type": "application/geo+json; charset=utf-8",
          "Content-Disposition": 'attachment; filename="parcels.geojson"',
        },
      }),
  );
  const result = await exportLayer(makeAdmin(fetchFn), { serviceName: "parcels", layerIndex: 0, format: "geojson" });
  expect(result.kind).toBe("stream");
  if (result.kind === "stream") {
    expect(result.filename).toBe("parcels.geojson");
    expect(result.bytes.byteLength).toBeGreaterThan(0);
    expect(JSON.parse(result.toText())).toEqual(featureCollection);
  }
});
