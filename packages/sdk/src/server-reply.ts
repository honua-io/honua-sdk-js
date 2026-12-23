import type { HonuaError, HonuaHttpErrorOptions } from "./errors.js";

export type RequestContext = Pick<HonuaHttpErrorOptions, "url" | "method" | "headers" | "retryAfterMs">;

const loadErrorReader = () => import("./server-error.js");
const PROBLEM_KEYS = new Set(
  "error type title status detail details instance code description message errors traceId requestId correlationId".split(
    " ",
  ),
);

const EXCEPTION_REPORT = /^\s*(?:<[?!][^>]*>\s*)*<(?:\w+:)?(?:Service)?ExceptionReport\b/;
export const isExceptionReport = (text: string): boolean => EXCEPTION_REPORT.test(text);

const isErrorStatus = (value: unknown): boolean => Number(value) >= 400 && Number(value) < 600;

function describesFailure(body: unknown): boolean {
  if (typeof body !== "object" || !body) return typeof body === "string" && isExceptionReport(body);
  const { error, status, code, title, detail, description, message, messages } = body as Record<string, unknown>;
  const keys = Object.keys(body);
  if (Array.isArray(error) ? error.length : error)
    return typeof error === "object" || keys.every((key) => key.startsWith("error"));
  if (status === "error") return Boolean(messages ?? message);
  const isExplained = Boolean(title || detail || description || message);
  return isExplained && [code, status].some(isErrorStatus) && keys.every((key) => PROBLEM_KEYS.has(key));
}

/** Reject a failure that the server sent with a successful status. */
export async function rejectFailure(body: unknown, request: RequestContext): Promise<void> {
  if (describesFailure(body)) throw (await loadErrorReader()).serverError({ status: 200, body }, request);
}

/** Read a JSON reply, rejecting a failure that the server sent with a successful status. */
export async function readReply<T>(
  response: Response,
  request: RequestContext,
  parse: (text: string) => unknown = JSON.parse,
): Promise<T> {
  const text = await response.text();
  const body = isExceptionReport(text) ? text : parse(text);
  await rejectFailure(body, request);
  return body as T;
}

export function parseBody(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** Read a reply with an error status. */
export async function readRefusal(response: Response, request: RequestContext): Promise<HonuaError> {
  const { status, statusText } = response;
  const body = parseBody(await response.text().catch(() => ""));
  return (await loadErrorReader()).serverError({ status, statusText, body }, request);
}

/** Explain a reply that claims success but is not in the protocol of the request, such as an error page of a proxy. */
export async function foreignReply(text: string, request: RequestContext): Promise<HonuaError> {
  return (await loadErrorReader()).serverError({ status: 200, body: parseBody(text) }, request);
}

export async function readGrpcStatus(status: number, message: string, request: RequestContext): Promise<HonuaError> {
  return (await loadErrorReader()).grpcError(status, message, request);
}
