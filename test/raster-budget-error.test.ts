import { describe, expect, it, vi } from "vitest";

import {
  DEFAULT_RASTER_PROMOTION_PROCESS_ID as COG_DEFAULT_PROCESS_ID,
  HonuaRasterBudgetError as CogRasterBudgetError,
} from "../src/cog/index.js";
import { HonuaClient } from "../src/core/client.js";
import { serializeHonuaError } from "../src/core/error-envelope.js";
import { HonuaHttpError, isHonuaError } from "../src/core/errors.js";
import {
  HonuaRasterBudgetError as CoverageRasterBudgetError,
  HonuaCoverageServiceError,
  createCoverageClient,
  createWcsClient,
} from "../src/coverages/index.js";
import {
  DEFAULT_RASTER_PROMOTION_PROCESS_ID,
  HonuaRasterBudgetError,
  UnifiedRasterSession,
  isHonuaRasterBudgetError,
  parseRasterBudgetError,
} from "../src/raster/index.js";

describe("HonuaRasterBudgetError", () => {
  it("re-exports the same class and default promotion process ID from raster, coverages, and cog", () => {
    expect(CoverageRasterBudgetError).toBe(HonuaRasterBudgetError);
    expect(CogRasterBudgetError).toBe(HonuaRasterBudgetError);
    expect(DEFAULT_RASTER_PROMOTION_PROCESS_ID).toBe("raster.resample");
    expect(COG_DEFAULT_PROCESS_ID).toBe("raster.resample");
  });

  it("maps RFC 7807 HTTP 413 and 429 raster problems from OGC Coverages while leaving ordinary 429s alone", async () => {
    const fetchFn: typeof fetch = vi.fn(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/collections/concurrency/")) {
        return new Response(
          JSON.stringify({
            type: "https://honua.io/problems/raster-concurrency-exceeded",
            title: "Too Many Requests",
            status: 429,
            detail: "Raster concurrency limit reached.",
            code: "RASTER_CONCURRENCY_EXCEEDED",
            surface: "ogc-coverages",
            operation: "get-coverage",
            dimension: "maxConcurrentPerTenant",
            requested: 9,
            limit: 8,
            retryable: true,
            retryAfterSeconds: 7,
          }),
          { status: 429, headers: { "Content-Type": "application/problem+json", "Retry-After": "7" } },
        );
      }
      if (url.includes("/collections/ordinary/")) {
        return new Response(JSON.stringify({ detail: "Rate limit exceeded" }), {
          status: 429,
          headers: { "Content-Type": "application/json", "Retry-After": "3" },
        });
      }
      return new Response(
        JSON.stringify({
          type: "https://honua.io/problems/raster-budget-exceeded",
          title: "Payload Too Large",
          status: 413,
          detail: "Decoded bytes exceed budget.",
          code: "RASTER_BUDGET_EXCEEDED",
          surface: "cog",
          operation: "tile",
          dimension: "maxDecodedBytes",
          requested: 104_857_600,
          limit: 67_108_864,
          promotion: {
            processId: "raster.resample",
            submitUrl: "/ogc/processes/processes/raster.resample/execution",
            guidance: "Use OGC API Processes for large raster exports.",
          },
        }),
        { status: 413, headers: { "Content-Type": "application/problem+json" } },
      );
    });

    const client = new HonuaClient({ baseUrl: "https://honua.example", fetchFn });
    const coverages = createCoverageClient(client);

    const err413 = await coverages.getCoverage("1", { bbox: [-158, 21, -157, 22] }).catch((error: unknown) => error);
    expect(isHonuaRasterBudgetError(err413)).toBe(true);
    expect(isHonuaError(err413)).toBe(true);
    const budget413 = err413 as HonuaRasterBudgetError;
    expect(budget413.statusCode).toBe(413);
    expect(budget413.dimension).toBe("maxDecodedBytes");
    expect(budget413.requested).toBe(104_857_600);
    expect(budget413.limit).toBe(67_108_864);
    expect(budget413.surface).toBe("cog");
    expect(budget413.operation).toBe("tile");
    expect(budget413.retryable).toBe(false);
    expect(budget413.sdkCode).toBe("core.raster.budget-exceeded");
    expect(budget413.promotion).toEqual({
      processId: "raster.resample",
      submitUrl: "/ogc/processes/processes/raster.resample/execution",
      guidance: "Use OGC API Processes for large raster exports.",
    });
    const serialized = serializeHonuaError(budget413);
    expect(serialized.name).toBe("HonuaRasterBudgetError");
    expect(serialized.code).toBe("core.raster.budget-exceeded");
    expect(serialized.receipt?.transportStatus).toBe(413);

    const err429 = await coverages
      .getCoverage("concurrency", { bbox: [-158, 21, -157, 22] })
      .catch((error: unknown) => error);
    expect(err429).toBeInstanceOf(HonuaRasterBudgetError);
    const budget429 = err429 as HonuaRasterBudgetError;
    expect(budget429.statusCode).toBe(429);
    expect(budget429.code).toBe("RASTER_CONCURRENCY_EXCEEDED");
    expect(budget429.dimension).toBe("maxConcurrentPerTenant");
    expect(budget429.retryAfter).toBe(7);
    expect(budget429.retryAfterMs).toBe(7_000);
    expect(budget429.retryable).toBe(true);
    expect(budget429.sdkCode).toBe("core.raster.concurrency-exceeded");

    const plain429 = await coverages
      .getCoverage("ordinary", { bbox: [-158, 21, -157, 22] })
      .catch((error: unknown) => error);
    expect(plain429).toBeInstanceOf(HonuaCoverageServiceError);
    expect(plain429).not.toBeInstanceOf(HonuaRasterBudgetError);
  });

  it("maps WCS OWS ExceptionReport 429 and 413 responses to HonuaRasterBudgetError", async () => {
    const ows429 =
      '<?xml version="1.0" encoding="utf-8"?>' +
      '<ows:ExceptionReport xmlns:ows="http://www.opengis.net/ows/2.0" version="2.0.0">' +
      '<ows:Exception exceptionCode="NoApplicableCode" locator="maxConcurrentGlobal">' +
      "<ows:ExceptionText>Raster concurrency limit reached.</ows:ExceptionText>" +
      "</ows:Exception></ows:ExceptionReport>";
    const fetchFn: typeof fetch = vi.fn(
      async () =>
        new Response(ows429, { status: 429, headers: { "Content-Type": "application/xml", "Retry-After": "12" } }),
    );
    const client = new HonuaClient({ baseUrl: "https://honua.example", fetchFn });
    const wcs = createWcsClient(client, { basePath: "/ogc/services/img/wcs" });

    const error = await wcs.getCoverage("dem", { bbox: [-158, 21, -157, 22] }).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(HonuaRasterBudgetError);
    const budget = error as HonuaRasterBudgetError;
    expect(budget.statusCode).toBe(429);
    expect(budget.surface).toBe("wcs");
    expect(budget.dimension).toBe("maxConcurrentGlobal");
    expect(budget.exceptionCode).toBe("NoApplicableCode");
    expect(budget.retryAfter).toBe(12);
    expect(budget.retryable).toBe(true);
  });

  it("maps GeoServices HTTP 200 error 413 and HTTP 429 envelopes in ImageServer raster sessions", async () => {
    const fetchFn: typeof fetch = vi.fn(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("exportImage")) {
        return new Response(
          JSON.stringify({
            error: {
              code: 429,
              message: "Raster concurrency limit reached.",
              details: ["dimension=maxConcurrentPerTenant; requested=5; limit=4"],
            },
          }),
          { status: 429, headers: { "Content-Type": "application/json", "Retry-After": "5" } },
        );
      }
      return new Response(
        JSON.stringify({
          error: {
            code: 413,
            message: "Raster request exceeded synchronous budget.",
            details: [
              "dimension=maxOutputCells; requested=50000000; limit=16777216",
              "promotion=/ogc/processes/processes/raster.resample/execution",
              "Submit via async geoprocessing.",
            ],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const session = new UnifiedRasterSession(
      { kind: "image-server", id: "img", baseUrl: "https://honua.example", serviceId: "dem", deployment: "honua" },
      { clientOptions: { fetchFn } },
    );

    const inspectErr = await session.inspect().catch((err: unknown) => err);
    expect(inspectErr).toBeInstanceOf(HonuaRasterBudgetError);
    const gs413 = inspectErr as HonuaRasterBudgetError;
    expect(gs413.statusCode).toBe(413);
    expect(gs413.errorCode).toBe(413);
    expect(gs413.dimension).toBe("maxOutputCells");
    expect(gs413.requested).toBe(50_000_000);
    expect(gs413.limit).toBe(16_777_216);
    expect(gs413.promotion).toEqual({
      processId: "raster.resample",
      submitUrl: "/ogc/processes/processes/raster.resample/execution",
      guidance: "Submit via async geoprocessing.",
    });

    const exportErr = await session
      .readWindow({ space: "bbox", bbox: [-158, 21, -157, 22], width: 256, height: 256 })
      .catch((err: unknown) => err);
    expect(exportErr).toBeInstanceOf(HonuaRasterBudgetError);
    const gs429 = exportErr as HonuaRasterBudgetError;
    expect(gs429.statusCode).toBe(429);
    expect(gs429.dimension).toBe("maxConcurrentPerTenant");
    expect(gs429.retryAfter).toBe(5);
    expect(gs429.retryable).toBe(true);
  });

  it("handles legacy process execution URLs, default processId fallback, and plain HTTP 413", () => {
    const legacyUrl = parseRasterBudgetError({
      statusCode: 413,
      body: {
        dimension: "maxOutputCells",
        promotion: { submitUrl: "/ogc/processes/raster.clip/execution" },
      },
    });
    expect(legacyUrl?.promotion?.processId).toBe("raster.clip");

    const defaultFallback = parseRasterBudgetError({
      statusCode: 413,
      body: {
        promotion: { guidance: "Submit asynchronously." },
      },
    });
    expect(defaultFallback?.promotion?.processId).toBe("raster.resample");

    const plain413 = parseRasterBudgetError({ statusCode: 413, body: "Payload too large" });
    expect(plain413).toBeInstanceOf(HonuaRasterBudgetError);
    expect(plain413?.code).toBe("RASTER_BUDGET_EXCEEDED");

    const ordinary500 = parseRasterBudgetError({ statusCode: 500, body: { detail: "boom" } });
    expect(ordinary500).toBeUndefined();
    expect(isHonuaRasterBudgetError(new HonuaHttpError(413, "raw", undefined))).toBe(false);
  });
});
