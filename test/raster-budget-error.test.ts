import { expect, test, vi } from "vitest";

import {
  DEFAULT_RASTER_PROMOTION_PROCESS_ID as COG_DEFAULT_PROCESS_ID,
  HonuaRasterBudgetError as CogRasterBudgetError,
  HonuaCogError,
  openStacCogAsset,
} from "../src/cog/index.js";
import type { StacAssetCandidate } from "../src/connect-stac-static.js";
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
import {
  HonuaZarrError,
  HonuaZarrServiceError,
  HonuaRasterBudgetError as ZarrRasterBudgetError,
  createZarrClient,
  openDirectZarrStore,
} from "../src/zarr/index.js";

function problemResponse413(): Response {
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
}

function problemResponse429(): Response {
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

function coverageBudgetFetch(): typeof fetch {
  return vi.fn(async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("/collections/concurrency/")) return problemResponse429();
    if (url.includes("/collections/ordinary/")) {
      return new Response(JSON.stringify({ detail: "Rate limit exceeded" }), {
        status: 429,
        headers: { "Content-Type": "application/json", "Retry-After": "3" },
      });
    }
    return problemResponse413();
  });
}

function geoServicesBudgetFetch(): typeof fetch {
  return vi.fn(async (input) => {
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
}

test("HonuaRasterBudgetError is re-exported identically from raster, coverages, and cog", () => {
  expect(CoverageRasterBudgetError).toBe(HonuaRasterBudgetError);
  expect(CogRasterBudgetError).toBe(HonuaRasterBudgetError);
  expect(DEFAULT_RASTER_PROMOTION_PROCESS_ID).toBe("raster.resample");
  expect(COG_DEFAULT_PROCESS_ID).toBe("raster.resample");
});

test("maps RFC 7807 HTTP 413 raster problem from OGC Coverages", async () => {
  const coverages = createCoverageClient(
    new HonuaClient({ baseUrl: "https://honua.example", fetchFn: coverageBudgetFetch() }),
  );
  const err = await coverages.getCoverage("1", { bbox: [-158, 21, -157, 22] }).catch((cause: unknown) => cause);
  expect(isHonuaRasterBudgetError(err)).toBe(true);
  expect(isHonuaError(err)).toBe(true);
  const budget = err as HonuaRasterBudgetError;
  expect(budget).toMatchObject({
    statusCode: 413,
    dimension: "maxDecodedBytes",
    requested: 104_857_600,
    limit: 67_108_864,
    surface: "cog",
    operation: "tile",
    retryable: false,
    sdkCode: "core.raster.budget-exceeded",
    promotion: {
      processId: "raster.resample",
      submitUrl: "/ogc/processes/processes/raster.resample/execution",
      guidance: "Use OGC API Processes for large raster exports.",
    },
  });
  const serialized = serializeHonuaError(budget);
  expect(serialized).toMatchObject({ name: "HonuaRasterBudgetError", code: "core.raster.budget-exceeded" });
  expect(serialized.receipt?.transportStatus).toBe(413);
});

test("maps RFC 7807 HTTP 429 concurrency problem while leaving ordinary 429s alone", async () => {
  const coverages = createCoverageClient(
    new HonuaClient({ baseUrl: "https://honua.example", fetchFn: coverageBudgetFetch() }),
  );
  const err429 = await coverages.getCoverage("concurrency", { bbox: [-158, 21, -157, 22] }).catch((c: unknown) => c);
  expect(err429).toBeInstanceOf(HonuaRasterBudgetError);
  expect(err429).toMatchObject({
    statusCode: 429,
    code: "RASTER_CONCURRENCY_EXCEEDED",
    dimension: "maxConcurrentPerTenant",
    retryAfter: 7,
    retryAfterMs: 7_000,
    retryable: true,
    sdkCode: "core.raster.concurrency-exceeded",
  });
  const plain429 = await coverages.getCoverage("ordinary", { bbox: [-158, 21, -157, 22] }).catch((c: unknown) => c);
  expect(plain429).toBeInstanceOf(HonuaCoverageServiceError);
  expect(plain429).not.toBeInstanceOf(HonuaRasterBudgetError);
});

test("maps WCS OWS ExceptionReport 429 (including attribute whitespace) to HonuaRasterBudgetError", async () => {
  const ows429 =
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<ows:ExceptionReport xmlns:ows="http://www.opengis.net/ows/2.0" version="2.0.0">' +
    '<ows:Exception exceptionCode = "NoApplicableCode" locator = "maxConcurrentGlobal">' +
    "<ows:ExceptionText>Raster concurrency limit reached.</ows:ExceptionText>" +
    "</ows:Exception></ows:ExceptionReport>";
  const fetchFn: typeof fetch = vi.fn(
    async () =>
      new Response(ows429, { status: 429, headers: { "Content-Type": "application/xml", "Retry-After": "12" } }),
  );
  const wcs = createWcsClient(new HonuaClient({ baseUrl: "https://honua.example", fetchFn }), {
    basePath: "/ogc/services/img/wcs",
  });
  const error = await wcs.getCoverage("dem", { bbox: [-158, 21, -157, 22] }).catch((err: unknown) => err);
  expect(error).toBeInstanceOf(HonuaRasterBudgetError);
  expect(error).toMatchObject({
    statusCode: 429,
    surface: "wcs",
    dimension: "maxConcurrentGlobal",
    exceptionCode: "NoApplicableCode",
    retryAfter: 12,
    retryable: true,
  });
});

test("maps GeoServices HTTP 200 error 413 and HTTP 429 envelopes in ImageServer raster sessions", async () => {
  const session = new UnifiedRasterSession(
    { kind: "image-server", id: "img", baseUrl: "https://honua.example", serviceId: "dem", deployment: "honua" },
    { clientOptions: { fetchFn: geoServicesBudgetFetch() } },
  );
  const gs413 = await session.inspect().catch((err: unknown) => err);
  expect(gs413).toBeInstanceOf(HonuaRasterBudgetError);
  expect(gs413).toMatchObject({
    statusCode: 413,
    errorCode: 413,
    dimension: "maxOutputCells",
    requested: 50_000_000,
    limit: 16_777_216,
    promotion: {
      processId: "raster.resample",
      submitUrl: "/ogc/processes/processes/raster.resample/execution",
      guidance: "Submit via async geoprocessing.",
    },
  });
  const gs429 = await session
    .readWindow({ space: "bbox", bbox: [-158, 21, -157, 22], width: 256, height: 256 })
    .catch((err: unknown) => err);
  expect(gs429).toBeInstanceOf(HonuaRasterBudgetError);
  expect(gs429).toMatchObject({ statusCode: 429, dimension: "maxConcurrentPerTenant", retryAfter: 5, retryable: true });
});

test("handles legacy process execution URLs, default processId fallback, and plain HTTP 413", () => {
  const legacyUrl = parseRasterBudgetError({
    statusCode: 413,
    body: { dimension: "maxOutputCells", promotion: { submitUrl: "/ogc/processes/raster.clip/execution" } },
  });
  expect(legacyUrl?.promotion?.processId).toBe("raster.clip");
  const defaultFallback = parseRasterBudgetError({
    statusCode: 413,
    body: { promotion: { guidance: "Submit asynchronously." } },
  });
  expect(defaultFallback?.promotion?.processId).toBe("raster.resample");
  const plain413 = parseRasterBudgetError({ statusCode: 413, body: "Payload too large" });
  expect(plain413).toBeInstanceOf(HonuaRasterBudgetError);
  expect(plain413?.code).toBe("RASTER_BUDGET_EXCEEDED");
  expect(parseRasterBudgetError({ statusCode: 500, body: { detail: "boom" } })).toBeUndefined();
  expect(isHonuaRasterBudgetError(new HonuaHttpError(413, "raw", undefined))).toBe(false);
});

test("maps WCS 1.0/1.1 ServiceExceptionReport XML (prefixed, unprefixed, self-closing) to HonuaRasterBudgetError", async () => {
  const xml413 =
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<ogc:ServiceExceptionReport xmlns:ogc="http://www.opengis.net/ogc" version="1.2.0">' +
    '<ogc:ServiceException code="InvalidParameterValue" locator="maxOutputCells">' +
    "Output cells exceed &lt;limit&gt; (parameter: maxOutputCells)" +
    "</ogc:ServiceException></ogc:ServiceExceptionReport>";
  const fetchFn: typeof fetch = vi.fn(
    async () => new Response(xml413, { status: 413, headers: { "Content-Type": "application/vnd.ogc.se_xml" } }),
  );
  const wcs = createWcsClient(new HonuaClient({ baseUrl: "https://honua.example", fetchFn }), {
    basePath: "/ogc/services/img/wcs",
  });
  const err = await wcs.getCoverage("dem", { bbox: [-158, 21, -157, 22] }).catch((cause: unknown) => cause);
  expect(err).toBeInstanceOf(HonuaRasterBudgetError);
  expect(err).toMatchObject({
    statusCode: 413,
    surface: "wcs",
    dimension: "maxOutputCells",
    exceptionCode: "InvalidParameterValue",
    message: "Output cells exceed <limit> (parameter: maxOutputCells)",
  });
  const selfClosing = parseRasterBudgetError({
    statusCode: 429,
    body: '<ServiceExceptionReport><ServiceException code="NoApplicableCode" locator="maxConcurrentGlobal"/></ServiceExceptionReport>',
    headers: { "retry-after": "9" },
  });
  expect(selfClosing).toMatchObject({
    statusCode: 429,
    dimension: "maxConcurrentGlobal",
    exceptionCode: "NoApplicableCode",
    retryAfter: 9,
  });
});

test("parseRetryAfter ignores whitespace-only Retry-After headers instead of returning 0 ms", () => {
  const blank = new HonuaHttpError(429, "throttled", undefined, {
    responseHeaders: new Headers({ "Retry-After": "   " }),
  });
  expect(blank.receipt.retryAfterMs).toBeUndefined();
  const padded = new HonuaHttpError(429, "throttled", undefined, {
    responseHeaders: new Headers({ "Retry-After": " 12 " }),
  });
  expect(padded.receipt.retryAfterMs).toBe(12_000);
});

const COG_BUDGET_CANDIDATE: StacAssetCandidate = {
  id: "item:cog",
  state: "classified",
  kind: "cog",
  confidence: "high",
  documentUrl: "https://data.example/items/item.json",
  objectType: "item",
  objectId: "item",
  collectionId: "imagery",
  itemId: "item",
  assetKey: "visual",
  href: "https://data.example/scenes/item.tif",
  mediaType: "image/tiff; application=geotiff; profile=cloud-optimized",
  roles: ["data"],
  metadata: { crs: ["EPSG:4326"] },
  evidence: [
    { kind: "media-type", value: "image/tiff; application=geotiff; profile=cloud-optimized", supports: ["cog"] },
  ],
  provenance: [{ source: "https://data.example/items/item.json", retrievedAt: "2026-07-16T08:00:00.000Z" }],
};

test("surfaces HonuaRasterBudgetError from COG range 413/429 while preserving plain 429 as HonuaCogError", async () => {
  const decoderFactory = () => ({
    inspect: async ({ readRange }: { readRange: (r: { offset: number; length: number }) => Promise<Uint8Array> }) => {
      await readRange({ offset: 0, length: 64 });
      throw new Error("unreachable");
    },
    readWindow: async () => {
      throw new Error("unreachable");
    },
  });
  const cog413 = openStacCogAsset(COG_BUDGET_CANDIDATE, {
    decoderFactory,
    fetchFn: vi.fn(async () => problemResponse413()),
  });
  await expect(cog413.inspect()).rejects.toMatchObject({
    name: "HonuaRasterBudgetError",
    statusCode: 413,
    dimension: "maxDecodedBytes",
  });
  const cog429 = openStacCogAsset(COG_BUDGET_CANDIDATE, {
    decoderFactory,
    fetchFn: vi.fn(async () => problemResponse429()),
  });
  await expect(cog429.inspect()).rejects.toMatchObject({
    name: "HonuaRasterBudgetError",
    statusCode: 429,
    retryAfter: 7,
  });
  const plain429 = openStacCogAsset(COG_BUDGET_CANDIDATE, {
    decoderFactory,
    fetchFn: vi.fn(async () => new Response(JSON.stringify({ detail: "slow down" }), { status: 429 })),
  });
  const plainErr = await plain429.inspect().catch((cause: unknown) => cause);
  expect(plainErr).toBeInstanceOf(HonuaCogError);
  expect(plainErr).not.toBeInstanceOf(HonuaRasterBudgetError);
});

test("surfaces HonuaRasterBudgetError from Zarr server tile and direct store 413/429 responses", async () => {
  expect(ZarrRasterBudgetError).toBe(HonuaRasterBudgetError);
  const tile413 = createZarrClient(
    new HonuaClient({ baseUrl: "https://honua.example", fetchFn: vi.fn(async () => problemResponse413()) }),
  );
  await expect(
    tile413.tile({ layerId: 1, tileMatrixSetId: "WebMercatorQuad", z: 0, x: 0, y: 0 }),
  ).rejects.toBeInstanceOf(HonuaRasterBudgetError);
  const tilePlain429 = createZarrClient(
    new HonuaClient({
      baseUrl: "https://honua.example",
      fetchFn: vi.fn(async () => new Response(JSON.stringify({ detail: "limit" }), { status: 429 })),
    }),
  );
  const plainTileErr = await tilePlain429
    .tile({ layerId: 1, tileMatrixSetId: "WebMercatorQuad", z: 0, x: 0, y: 0 })
    .catch((cause: unknown) => cause);
  expect(plainTileErr).toBeInstanceOf(HonuaZarrServiceError);
  const direct429 = openDirectZarrStore({
    url: "https://data.example/temp.zarr",
    fetchFn: vi.fn(async () => problemResponse429()),
  });
  await expect(direct429.inspect()).rejects.toMatchObject({
    name: "HonuaRasterBudgetError",
    statusCode: 429,
    retryAfter: 7,
  });
  const directPlain429 = openDirectZarrStore({
    url: "https://data.example/temp.zarr",
    fetchFn: vi.fn(async () => new Response(JSON.stringify({ detail: "limit" }), { status: 429 })),
  });
  const directPlainErr = await directPlain429.inspect().catch((cause: unknown) => cause);
  expect(directPlainErr).toBeInstanceOf(HonuaZarrError);
  expect(directPlainErr).not.toBeInstanceOf(HonuaRasterBudgetError);
});

test("accounts COG 413/429 error-body reads against the transfer budget and ledger", async () => {
  const decoderFactory = () => ({
    inspect: async ({ readRange }: { readRange: (r: { offset: number; length: number }) => Promise<Uint8Array> }) => {
      await readRange({ offset: 0, length: 64 });
      throw new Error("unreachable");
    },
    readWindow: async () => {
      throw new Error("unreachable");
    },
  });
  const body = JSON.stringify({ detail: "budget exceeded", dimension: "maxDecodedBytes" });
  const session = openStacCogAsset(COG_BUDGET_CANDIDATE, {
    decoderFactory,
    limits: { maxMetadataBytes: 100, maxTotalBytes: 100 },
    fetchFn: vi.fn(
      async () => new Response(body, { status: 413, headers: { "Content-Type": "application/problem+json" } }),
    ),
  });
  await expect(session.inspect()).rejects.toMatchObject({ name: "HonuaRasterBudgetError", statusCode: 413 });
  expect(session.transfer().bytesFetched).toBe(new TextEncoder().encode(body).byteLength);
  expect(session.transfer().metadataBytes).toBe(new TextEncoder().encode(body).byteLength);
  await expect(session.inspect()).rejects.toMatchObject({ code: "byte-limit-exceeded" });
});
