import {
  type HonuaErrorOptions,
  HonuaSdkError,
  type HonuaTerminalFailureReceipt,
  mergeHonuaErrorContext,
} from "../core/error-envelope.js";
import type { HonuaHttpError } from "../core/errors.js";

/** Default OGC API Processes identifier advertised for raster budget promotion. */
export const DEFAULT_RASTER_PROMOTION_PROCESS_ID = "raster.resample" as const;

const HTTP_PAYLOAD_TOO_LARGE = 413;
const HTTP_TOO_MANY_REQUESTS = 429;
const RASTER_PROBLEM_TYPES = new Set([
  "https://honua.io/problems/raster-budget-exceeded",
  "https://honua.io/problems/raster-concurrency-exceeded",
]);
const RASTER_PROBLEM_CODES = new Set(["RASTER_BUDGET_EXCEEDED", "RASTER_CONCURRENCY_EXCEEDED"]);
const RASTER_SURFACES = new Set(["imageserver", "wms", "ogc-coverages", "wcs", "cog", "zarr", "elevation", "raster"]);
const OWS_EXCEPTION_RE = /<(?:[\w.-]+:)?Exception\b([^>]*)>/i;
const OWS_TEXT_RE = /<(?:[\w.-]+:)?ExceptionText\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?ExceptionText>/i;
const XML_ATTR_RE = /(\b[A-Za-z_][\w.-]*)\s*=\s*["']([^"']*)["']/g;
const BREACH_RE = /dimension=([^;\s]+);\s*requested=(\d+);\s*limit=(\d+)/;
const PROMOTION_URL_RE = /\/ogc\/processes\/(?:processes\/)?([^/?#]+)\/execution/;
const XML_ENTITIES: Readonly<Record<string, string>> = {
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
  "&amp;": "&",
};

/** Structured async-promotion guidance returned when a synchronous raster budget is exceeded. */
export interface HonuaRasterPromotionHint {
  readonly processId?: string;
  readonly submitUrl?: string;
  readonly guidance?: string;
}

/** Structured fields carried by {@link HonuaRasterBudgetError}. */
export interface HonuaRasterBudgetErrorOptions extends HonuaErrorOptions {
  readonly dimension?: string;
  readonly requested?: number;
  readonly limit?: number;
  readonly retryAfter?: number;
  readonly retryAfterMs?: number;
  readonly promotion?: HonuaRasterPromotionHint;
  readonly surface?: string;
  readonly operation?: string;
  readonly code?: string;
  readonly exceptionCode?: string;
  readonly body?: unknown;
  readonly errorCode?: number;
}

/** Input shape for {@link parseRasterBudgetError}. */
export interface RasterBudgetParseInput {
  readonly statusCode: number;
  readonly message?: string;
  readonly body?: unknown;
  readonly headers?: Pick<Headers, "get"> | Readonly<Record<string, string | readonly string[]>>;
  readonly surface?: string;
  readonly cause?: unknown;
  readonly receipt?: HonuaTerminalFailureReceipt;
}

/**
 * Thrown when a synchronous raster request exceeds a server budget (HTTP 413)
 * or raster concurrency limit (HTTP 429) across RFC 7807 Problem Details,
 * WCS OWS ExceptionReport XML, and GeoServices error envelopes.
 */
export class HonuaRasterBudgetError extends HonuaSdkError {
  public readonly statusCode: number;
  public readonly dimension: string | undefined;
  public readonly requested: number | undefined;
  public readonly limit: number | undefined;
  public readonly retryAfter: number | undefined;
  public readonly retryAfterMs: number | undefined;
  public readonly promotion: HonuaRasterPromotionHint | undefined;
  public readonly surface: string | undefined;
  public readonly operation: string | undefined;
  public readonly code: string | undefined;
  public readonly exceptionCode: string | undefined;
  public readonly body: unknown;
  public readonly errorCode: number | undefined;
  public readonly receipt: HonuaTerminalFailureReceipt | undefined;

  public constructor(statusCode: number, message: string, options: HonuaRasterBudgetErrorOptions = {}) {
    const isConcurrency = statusCode === HTTP_TOO_MANY_REQUESTS || options.code === "RASTER_CONCURRENCY_EXCEEDED";
    const resolvedRetryAfter = resolveRetryAfterSeconds(options);
    const receipt = options.terminalReceipt;
    super(isConcurrency ? "core.raster.concurrency-exceeded" : "core.raster.budget-exceeded", message, {
      ...options,
      requestId: options.requestId ?? receipt?.correlationId,
      context: mergeHonuaErrorContext(buildBudgetContext(statusCode, options, resolvedRetryAfter), options.context),
    });
    this.name = "HonuaRasterBudgetError";
    this.statusCode = statusCode;
    this.dimension = options.dimension;
    this.requested = options.requested;
    this.limit = options.limit;
    this.retryAfter = resolvedRetryAfter;
    this.retryAfterMs =
      options.retryAfterMs ?? (resolvedRetryAfter !== undefined ? Math.round(resolvedRetryAfter * 1_000) : undefined);
    this.promotion = options.promotion ? Object.freeze({ ...options.promotion }) : undefined;
    this.surface = options.surface;
    this.operation = options.operation;
    this.code = options.code ?? (isConcurrency ? "RASTER_CONCURRENCY_EXCEEDED" : "RASTER_BUDGET_EXCEEDED");
    this.exceptionCode = options.exceptionCode;
    this.body = options.body;
    this.errorCode = options.errorCode;
    this.receipt = receipt;
  }
}

/** Narrowing type guard for {@link HonuaRasterBudgetError}. */
export function isHonuaRasterBudgetError(error: unknown): error is HonuaRasterBudgetError {
  return error instanceof HonuaRasterBudgetError;
}

/** Parse a {@link HonuaRasterBudgetError} from a {@link HonuaHttpError}, or `undefined` if unrelated. */
export function parseRasterBudgetErrorFromHttpError(
  error: HonuaHttpError,
  surface?: string,
): HonuaRasterBudgetError | undefined {
  return parseRasterBudgetError({
    statusCode: error.statusCode,
    message: error.message,
    body: error.body,
    headers: error.receipt.protocolMetadata.initial,
    surface,
    cause: error,
    receipt: error.receipt,
  });
}

/** Parse a {@link HonuaRasterBudgetError} across RFC 7807, WCS OWS XML, and GeoServices envelopes. */
export function parseRasterBudgetError(input: RasterBudgetParseInput): HonuaRasterBudgetError | undefined {
  const retryAfter = extractRetryAfterSeconds(input.headers, input.receipt);
  const body = input.body;
  if (isRecord(body)) {
    const rawText = optionalString(body.raw);
    if (rawText && Object.keys(body).length === 1) return parseTextRasterBudgetError(input, rawText, retryAfter);
    return parseObjectRasterBudgetError(input, body, retryAfter);
  }
  if (typeof body === "string") return parseTextRasterBudgetError(input, body, retryAfter);
  return input.statusCode === HTTP_PAYLOAD_TOO_LARGE ? buildPlain413Error(input, retryAfter) : undefined;
}

function buildBudgetContext(
  statusCode: number,
  options: HonuaRasterBudgetErrorOptions,
  retryAfter: number | undefined,
): Readonly<Record<string, unknown>> {
  return {
    statusCode,
    ...(options.code ? { code: options.code } : {}),
    ...(options.surface ? { surface: options.surface } : {}),
    ...(options.operation ? { operation: options.operation } : {}),
    ...(options.dimension ? { dimension: options.dimension } : {}),
    ...(options.requested !== undefined ? { requested: options.requested } : {}),
    ...(options.limit !== undefined ? { limit: options.limit } : {}),
    ...(retryAfter !== undefined ? { retryAfter } : {}),
    ...(options.exceptionCode ? { exceptionCode: options.exceptionCode } : {}),
    ...(options.promotion?.processId ? { promotionProcessId: options.promotion.processId } : {}),
    ...(options.promotion?.submitUrl ? { promotionSubmitUrl: options.promotion.submitUrl } : {}),
  };
}

function parseObjectRasterBudgetError(
  input: RasterBudgetParseInput,
  body: Readonly<Record<string, unknown>>,
  retryAfter: number | undefined,
): HonuaRasterBudgetError | undefined {
  if (isRecord(body.error)) return parseGeoServicesEnvelope(input, body.error, retryAfter);
  const isProblem =
    input.statusCode === HTTP_PAYLOAD_TOO_LARGE ||
    (input.statusCode === HTTP_TOO_MANY_REQUESTS && isRasterProblemBody(body));
  return isProblem ? buildProblemJsonError(input, body, retryAfter) : undefined;
}

function parseTextRasterBudgetError(
  input: RasterBudgetParseInput,
  text: string,
  retryAfter: number | undefined,
): HonuaRasterBudgetError | undefined {
  if (input.statusCode === HTTP_PAYLOAD_TOO_LARGE || input.statusCode === HTTP_TOO_MANY_REQUESTS) {
    const ows = parseOwsExceptionXml(text);
    if (ows) {
      return new HonuaRasterBudgetError(input.statusCode, ows.message, {
        dimension: ows.locator,
        surface: input.surface ?? "wcs",
        code: input.statusCode === HTTP_TOO_MANY_REQUESTS ? "RASTER_CONCURRENCY_EXCEEDED" : "RASTER_BUDGET_EXCEEDED",
        exceptionCode: ows.code,
        retryAfter,
        body: input.body,
        cause: input.cause,
        terminalReceipt: input.receipt,
      });
    }
  }
  return input.statusCode === HTTP_PAYLOAD_TOO_LARGE ? buildPlain413Error(input, retryAfter) : undefined;
}

function baseEnvelopeFields(input: RasterBudgetParseInput, retryAfter: number | undefined) {
  return { retryAfter, body: input.body, cause: input.cause, terminalReceipt: input.receipt };
}

function buildProblemJsonError(
  input: RasterBudgetParseInput,
  body: Readonly<Record<string, unknown>>,
  retryAfter: number | undefined,
): HonuaRasterBudgetError {
  const message =
    optionalString(body.detail) ?? optionalString(body.title) ?? input.message ?? `HTTP ${input.statusCode}`;
  return new HonuaRasterBudgetError(input.statusCode, message, {
    ...baseEnvelopeFields(input, retryAfter ?? optionalInteger(body.retryAfterSeconds)),
    dimension: optionalString(body.dimension),
    requested: optionalInteger(body.requested),
    limit: optionalInteger(body.limit),
    promotion: parsePromotionObject(body.promotion),
    surface: optionalString(body.surface) ?? input.surface,
    operation: optionalString(body.operation),
    code: optionalString(body.code),
  });
}

function parseGeoServicesEnvelope(
  input: RasterBudgetParseInput,
  errorObj: Readonly<Record<string, unknown>>,
  retryAfter: number | undefined,
): HonuaRasterBudgetError | undefined {
  const envelopeCode = optionalInteger(errorObj.code);
  const status =
    envelopeCode === HTTP_PAYLOAD_TOO_LARGE || envelopeCode === HTTP_TOO_MANY_REQUESTS
      ? envelopeCode
      : input.statusCode;
  if (status !== HTTP_PAYLOAD_TOO_LARGE && status !== HTTP_TOO_MANY_REQUESTS) return undefined;
  const parsed = parseGeoServicesDetails(errorObj.details);
  if (status !== HTTP_PAYLOAD_TOO_LARGE && parsed.dimension === undefined && parsed.promotion === undefined) {
    return undefined;
  }
  const message = optionalString(errorObj.message) ?? input.message ?? `Raster request rejected (${status}).`;
  return new HonuaRasterBudgetError(status, message, {
    ...baseEnvelopeFields(input, retryAfter),
    ...parsed,
    surface: input.surface ?? "imageserver",
    code: status === HTTP_TOO_MANY_REQUESTS ? "RASTER_CONCURRENCY_EXCEEDED" : "RASTER_BUDGET_EXCEEDED",
    errorCode: envelopeCode ?? status,
  });
}

function buildPlain413Error(input: RasterBudgetParseInput, retryAfter: number | undefined): HonuaRasterBudgetError {
  return new HonuaRasterBudgetError(
    HTTP_PAYLOAD_TOO_LARGE,
    input.message ?? "Raster request exceeded synchronous budget.",
    { ...baseEnvelopeFields(input, retryAfter), code: "RASTER_BUDGET_EXCEEDED", surface: input.surface },
  );
}

function isRasterProblemBody(body: Readonly<Record<string, unknown>>): boolean {
  const type = optionalString(body.type);
  const code = optionalString(body.code);
  const surface = optionalString(body.surface);
  return (
    (type !== undefined && RASTER_PROBLEM_TYPES.has(type)) ||
    (code !== undefined && RASTER_PROBLEM_CODES.has(code)) ||
    (surface !== undefined && RASTER_SURFACES.has(surface)) ||
    "dimension" in body ||
    "promotion" in body
  );
}

function parsePromotionObject(value: unknown): HonuaRasterPromotionHint | undefined {
  if (!isRecord(value)) return undefined;
  const submitUrl = optionalString(value.submitUrl) ?? optionalString(value.submit_url);
  const guidance = optionalString(value.guidance);
  const explicitProcessId = optionalString(value.processId) ?? optionalString(value.process_id);
  if (!explicitProcessId && !submitUrl && !guidance) return undefined;
  const processId =
    explicitProcessId ??
    (submitUrl ? extractPromotionProcessId(submitUrl) : undefined) ??
    DEFAULT_RASTER_PROMOTION_PROCESS_ID;
  return Object.freeze({ processId, ...(submitUrl ? { submitUrl } : {}), ...(guidance ? { guidance } : {}) });
}

function parseGeoServicesDetails(details: unknown): {
  readonly dimension?: string;
  readonly requested?: number;
  readonly limit?: number;
  readonly promotion?: HonuaRasterPromotionHint;
} {
  if (!Array.isArray(details)) return {};
  let dimension: string | undefined;
  let requested: number | undefined;
  let limit: number | undefined;
  let submitUrl: string | undefined;
  let guidance: string | undefined;
  for (const entry of details) {
    if (typeof entry !== "string") continue;
    const breach = BREACH_RE.exec(entry);
    if (breach) {
      dimension = breach[1];
      requested = Number.parseInt(breach[2] ?? "", 10);
      limit = Number.parseInt(breach[3] ?? "", 10);
    } else if (entry.startsWith("promotion=")) {
      submitUrl = entry.slice("promotion=".length).trim() || undefined;
    } else if (submitUrl !== undefined && guidance === undefined && entry.trim().length > 0) {
      guidance = entry.trim();
    }
  }
  const promotion =
    submitUrl !== undefined || guidance !== undefined
      ? Object.freeze({
          processId:
            (submitUrl ? extractPromotionProcessId(submitUrl) : undefined) ?? DEFAULT_RASTER_PROMOTION_PROCESS_ID,
          ...(submitUrl ? { submitUrl } : {}),
          ...(guidance ? { guidance } : {}),
        })
      : undefined;
  return { dimension, requested, limit, promotion };
}

function extractPromotionProcessId(submitUrl: string): string | undefined {
  const match = PROMOTION_URL_RE.exec(submitUrl);
  if (!match?.[1]) return undefined;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

function parseOwsExceptionXml(xml: string): { code: string; locator?: string; message: string } | undefined {
  const match = OWS_EXCEPTION_RE.exec(xml);
  if (!match) return undefined;
  const attrs: Record<string, string> = Object.create(null);
  for (const attr of (match[1] ?? "").matchAll(XML_ATTR_RE)) {
    const key = attr[1]?.toLowerCase();
    if (key) attrs[key] = decodeXmlEntities(attr[2] ?? "");
  }
  const code = attrs.exceptioncode || "NoApplicableCode";
  const locator = optionalString(attrs.locator);
  const textMatch = OWS_TEXT_RE.exec(xml);
  const stripped = textMatch?.[1] ? decodeXmlEntities(textMatch[1].replace(/<[^>]+>/g, "").trim()) : "";
  return { code, ...(locator ? { locator } : {}), message: stripped || `WCS request failed with ${code}.` };
}

const decodeXmlEntities = (value: string): string =>
  value.replace(/&(lt|gt|quot|apos|amp);/g, (m) => XML_ENTITIES[m] ?? m);

function extractRetryAfterSeconds(
  headers: RasterBudgetParseInput["headers"],
  receipt: HonuaTerminalFailureReceipt | undefined,
): number | undefined {
  const raw = readHeader(headers, "retry-after");
  if (raw) {
    const numeric = Number(raw);
    if (Number.isFinite(numeric) && numeric >= 0) return numeric;
    const timestamp = Date.parse(raw);
    if (Number.isFinite(timestamp)) return Math.max(0, (timestamp - Date.now()) / 1_000);
  }
  return receipt?.retryAfterMs !== undefined && Number.isFinite(receipt.retryAfterMs)
    ? Math.max(0, receipt.retryAfterMs / 1_000)
    : undefined;
}

function readHeader(headers: RasterBudgetParseInput["headers"], name: string): string | undefined {
  if (!headers) return undefined;
  if (typeof (headers as { get?: unknown }).get === "function") {
    return optionalString((headers as Pick<Headers, "get">).get(name));
  }
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target) return optionalString(Array.isArray(value) ? value[0] : value);
  }
  return undefined;
}

function resolveRetryAfterSeconds(options: HonuaRasterBudgetErrorOptions): number | undefined {
  if (options.retryAfter !== undefined && Number.isFinite(options.retryAfter) && options.retryAfter >= 0)
    return options.retryAfter;
  if (options.retryAfterMs !== undefined && Number.isFinite(options.retryAfterMs) && options.retryAfterMs >= 0)
    return options.retryAfterMs / 1_000;
  return options.terminalReceipt?.retryAfterMs !== undefined
    ? Math.max(0, options.terminalReceipt.retryAfterMs / 1_000)
    : undefined;
}

const optionalString = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim().length > 0 ? v.trim() : undefined;
const optionalInteger = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isSafeInteger(v) ? v : undefined;
const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
