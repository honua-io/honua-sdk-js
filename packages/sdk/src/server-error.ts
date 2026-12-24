import {
  HonuaAbortError,
  HonuaAuthError,
  type HonuaError,
  HonuaHttpError,
  type HonuaHttpErrorOptions,
  HonuaRateLimitError,
  classifyHttpStatus,
} from "./errors.js";
import { redactServerData, redactServerText, secretsIn } from "./server-redaction.js";
import { type RequestContext, isExceptionReport } from "./server-reply.js";
import type { HonuaFieldFailure } from "./types.js";

type Json = Readonly<Record<string, unknown>>;

interface Explanation extends Pick<HonuaHttpErrorOptions, "correlationId" | "requestId" | "retryable"> {
  readonly headline?: string;
  readonly serverDetails: readonly string[];
  readonly serverCode?: string;
  /** Set when the server names its own error code instead of repeating an HTTP status. */
  readonly code?: string;
  /** HTTP equivalent of the server's code, for a failure sent with a successful status. */
  readonly status?: number;
  readonly fieldErrors?: readonly HonuaFieldFailure[];
  readonly retryAfterMs?: number;
  readonly details?: Json;
}

const MAX_TEXT_LENGTH = 1_000;
const MAX_CODE_POINT = 0x10ffff;
const MAX_XML_LENGTH = 10_000;
/** HTTP equivalents of gRPC statuses 0 to 16. */
const GRPC_HTTP_STATUSES = [200, 499, 500, 400, 504, 404, 409, 403, 429, 400, 409, 400, 501, 500, 503, 500, 401];
const [GRPC_CANCELLED, GRPC_ABORTED] = [1, 10];
const RECEIPT_DETAILS = ["serverFeature", "serverVersion", "clientVersion", "expectedVersion", "conflict"];

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const objectOr = (value: unknown): Json => (isObject(value) ? value : {});
const listOr = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

/** Trimmed text; OData may wrap it as `{ lang, value }`. */
function textOf(value: unknown): string | undefined {
  if (typeof value === "string") return value.trim() || undefined;
  return isObject(value) ? textOf(value.value) : undefined;
}

const firstText = (...values: unknown[]): string | undefined => values.map(textOf).find(Boolean);
const joined = (...parts: (string | undefined)[]): string => [...new Set(parts.filter(Boolean))].join(": ");

function statusOfCode(code: string | undefined): number | undefined {
  if (!code) return undefined;
  const number = Number(code);
  if (number >= 400 && number < 600) return number;
  if (/not.?supported|not.?implemented/i.test(code)) return 501;
  if (/not.?found|not.?defined/i.test(code)) return 404;
  return /^(?:invalid|missing|bad)/i.test(code) ? 400 : undefined;
}

function describeEntry(entry: unknown): string | undefined {
  const { field, target, path, message, detail } = objectOr(entry);
  const text = firstText(entry, message, detail);
  return text && joined(firstText(field, target, path), text);
}

function readFieldErrors(entries: readonly unknown[]): HonuaFieldFailure[] {
  return entries.filter(isObject).map((entry) => {
    const texts = ["code", "path", "field", "message"].filter((key) => typeof entry[key] === "string");
    const itemIndex = typeof entry.itemIndex === "number" ? { itemIndex: entry.itemIndex } : {};
    return { ...Object.fromEntries(texts.map((key) => [key, entry[key]])), ...itemIndex };
  });
}

/** Problem details list field errors as `{ field: [messages] }`. */
function problemFieldErrors(errors: unknown): HonuaFieldFailure[] {
  return Object.entries(objectOr(errors)).flatMap(([field, messages]) =>
    (Array.isArray(messages) ? messages : [messages]).map((message) => ({ field, message: String(message) })),
  );
}

function receiptDetails(body: Json): Json {
  const present = RECEIPT_DETAILS.filter((key) => body[key] !== undefined);
  return { ...objectOr(body.details), ...Object.fromEntries(present.map((key) => [key, body[key]])) };
}

function explainJson(body: Json): Explanation {
  const failure = objectOr(body.error);
  const receipt = objectOr(body.receipt);
  const pick = (key: string) => firstText(body[key], receipt[key]);
  const messages = listOr(body.messages);
  const headline =
    joined(textOf(body.title), textOf(body.detail)) ||
    firstText(body.message, failure.message, body.description, body.error_description, messages[0], body.error);
  const code = [body.code, failure.code, receipt.code].find(
    (value) => String(value) !== "0" && (textOf(value) ?? typeof value === "number"),
  );
  const serverCode = code !== undefined ? String(code) : body.error_description ? textOf(body.error) : undefined;
  const listed = readFieldErrors(listOr(body.fieldErrors ?? receipt.fieldErrors));
  const fieldErrors = [...listed, ...problemFieldErrors(body.errors)];
  const described = [body.error, body.details, failure.details, body.errors, messages.slice(1), fieldErrors].flatMap(
    listOr,
  );
  const requestId = pick("requestId");
  const waitSeconds = failure.retryAfterSeconds;
  return {
    headline,
    serverDetails: described.map(describeEntry).filter((text): text is string => !!text && text !== headline),
    serverCode,
    code: Number.isNaN(Number(serverCode)) ? serverCode : undefined,
    status: statusOfCode(serverCode) ?? statusOfCode(String(body.status)),
    fieldErrors,
    requestId,
    correlationId: pick("correlationId") ?? requestId,
    retryable: typeof failure.retryable === "boolean" ? failure.retryable : undefined,
    retryAfterMs: typeof waitSeconds === "number" && waitSeconds >= 0 ? waitSeconds * 1000 : undefined,
    details: receiptDetails(body),
  };
}

const XML_ENTITIES = new Map(Object.entries({ lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" }));

function entityText(name: string): string | undefined {
  if (!name.startsWith("#")) return XML_ENTITIES.get(name);
  const code = Number(name.replace(/^#x/i, "0x").replace("#", ""));
  return code > 0 && code <= MAX_CODE_POINT ? String.fromCodePoint(code) : undefined;
}

function xmlText(markup: string): string {
  return markup
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>|<[^>]*>/g, (_tag, text = " ") => text.replaceAll("&", "&amp;"))
    .replace(/&(#?\w+);/g, (entity, name) => entityText(name) ?? entity)
    .replace(/\s+/g, " ")
    .trim();
}

function explainXml(text: string): Explanation {
  const pattern = /<(?:\w+:)?(?:Service)?Exception\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?(?:Service)?Exception>)/g;
  const exceptions = [...text.slice(0, MAX_XML_LENGTH).matchAll(pattern)];
  const attribute = (name: RegExp) => exceptions.map(([, attributes]) => name.exec(attributes)?.[1]).find(Boolean);
  const [headline, ...others] = exceptions.map(([, , content = ""]) => xmlText(content)).filter(Boolean);
  const locator = attribute(/\blocator=["']([^"']*)["']/);
  const code = attribute(/\b(?:exceptionCode|code)=["']([^"']*)["']/);
  return {
    headline,
    serverDetails: locator ? [...others, xmlText(locator)] : others,
    serverCode: code,
    code,
    status: statusOfCode(code),
  };
}

function explain(body: unknown): Explanation {
  if (isObject(body)) return explainJson(body);
  const text = textOf(body);
  if (text && isExceptionReport(text)) return explainXml(text);
  return { headline: text?.startsWith("<") ? undefined : text?.slice(0, MAX_TEXT_LENGTH), serverDetails: [] };
}

function composeMessage({ headline, serverDetails }: Explanation, fallback: string): string {
  if (!headline || !serverDetails.length) return headline ?? joined(fallback, ...serverDetails);
  return `${headline.replace(/[.:]$/, "")}: ${serverDetails.join("; ")}`;
}

/** Codes and request IDs are for programs. They stay as they are when a header has the same value. */
function explainSafely(body: unknown, { sentHeaders }: RequestContext): Explanation {
  const { headline, serverDetails, details, fieldErrors, ...identifiers } = explain(body);
  const secrets = secretsIn(sentHeaders);
  return {
    ...redactServerData(identifiers),
    ...redactServerData({ headline, serverDetails, details }, secrets),
    fieldErrors: redactServerData(fieldErrors)?.map((failure) => ({
      ...failure,
      message: redactServerData(failure.message, secrets),
    })),
  };
}

/** The one place that turns a server's refusal, in any protocol, into a typed error. */
export function serverError(
  reply: { readonly status: number; readonly statusText?: string; readonly body: unknown },
  request: RequestContext,
): HonuaHttpError {
  const {
    headline,
    status: impliedStatus = 500,
    serverDetails,
    details,
    ...explained
  } = explainSafely(reply.body, request);
  const refusesSignIn = explained.serverCode === "498" || explained.serverCode === "499";
  const status = reply.status < 400 || refusesSignIn ? impliedStatus : reply.status;
  const message = composeMessage({ headline, serverDetails }, explained.code || reply.statusText || `HTTP ${status}`);
  const { serverCode } = explained;
  const options = {
    ...request,
    ...explained,
    retryAfterMs: request.retryAfterMs ?? explained.retryAfterMs,
    status,
    body: reply.body,
    serverDetails,
    details: {
      ...details,
      ...(serverCode ? { serverCode } : {}),
      ...(serverDetails.length ? { serverDetails } : {}),
    },
  };
  if (classifyHttpStatus(status) === "auth") return new HonuaAuthError(message, options);
  return status === 429 ? new HonuaRateLimitError(message, options) : new HonuaHttpError(status, message, options);
}

function decodeGrpcMessage(message: string): string {
  try {
    return decodeURIComponent(message);
  } catch {
    return message;
  }
}

export function grpcError(grpcStatus: number, message: string, request: RequestContext): HonuaError {
  const text = message
    ? redactServerText(decodeGrpcMessage(message), secretsIn(request.sentHeaders))
    : `gRPC status ${grpcStatus}`;
  const code = `honua.grpc.${grpcStatus}`;
  if (grpcStatus === GRPC_CANCELLED) return new HonuaAbortError(text, { ...request, code });
  const status = GRPC_HTTP_STATUSES[grpcStatus] ?? 500;
  const options = { ...request, code, serverCode: String(grpcStatus), status };
  if (classifyHttpStatus(status) === "auth") return new HonuaAuthError(text, options);
  if (status === 429) return new HonuaRateLimitError(text, options);
  return new HonuaHttpError(status, text, grpcStatus === GRPC_ABORTED ? { ...options, retryable: true } : options);
}
