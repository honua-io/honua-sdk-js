import type { HonuaError, HonuaHttpErrorOptions } from "./errors.js";

export type RequestContext = Pick<HonuaHttpErrorOptions, "url" | "method" | "headers" | "retryAfterMs">;

const loadErrorReader = () => import("./server-error.js");
const PROBLEM_KEYS = new Set(
  "type title status success detail details instance path timestamp code description message messages traceId requestId correlationId".split(
    " ",
  ),
);

const EXCEPTION_REPORT = /^\s*(?:<[?!][^>]*>\s*)*<(?:\w+:)?(?:Service)?ExceptionReport\b/;
export const isExceptionReport = (text: string): boolean => EXCEPTION_REPORT.test(text);

const isErrorStatus = (value: unknown): boolean => Number(value) >= 400 && Number(value) < 600;

/** A status is a number, or a word such as "ok" or "failed". */
function isSuccessStatus(value: unknown): boolean {
  if (typeof value === "string" && Number.isNaN(Number(value)))
    return /^(?:ok|success|succeeded|ready|healthy)$/i.test(value);
  return Number(value) >= 200 && Number(value) < 300;
}

const isErrorKey = (key: string): boolean => key.startsWith("error");

function describesFailure(body: unknown): boolean {
  if (typeof body !== "object" || !body) return typeof body === "string" && isExceptionReport(body);
  const { error, status, code, success, title, detail, description, message, messages } = body as Record<
    string,
    unknown
  >;
  const keys = Object.keys(body);
  const namesErrorStatus = [code, status].some(isErrorStatus);
  const claimsSuccess = success === true || [code, status].some(isSuccessStatus);
  const onlyDescribes = keys.every((key) => isErrorKey(key) || PROBLEM_KEYS.has(key));
  if (Array.isArray(error) ? error.length : error) {
    if (typeof error === "object" || keys.every(isErrorKey)) return true;
    if (typeof error === "string" && (namesErrorStatus || (onlyDescribes && !claimsSuccess))) return true;
  }
  if (status === "error") return Boolean(messages ?? message);
  const saysFailed = success === false || error === true;
  if (message && saysFailed) return true;
  return Boolean(title || detail || description || message) && (saysFailed || namesErrorStatus) && onlyDescribes;
}

/** The error behind a body that describes a failure although it came with a successful status. */
export async function failureIn(body: unknown, request: RequestContext): Promise<HonuaError | undefined> {
  return describesFailure(body) ? explainReply({ status: 200, body }, request) : undefined;
}

/** Reject a failure that the server sent with a successful status. */
export async function rejectFailure(body: unknown, request: RequestContext): Promise<void> {
  const failure = await failureIn(body, request);
  if (failure) throw failure;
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

/** Set aside a reply of which the data is of no use, unless it explains a failure. */
export async function discardReply(response: Response, request: RequestContext): Promise<void> {
  if (isStructured(response)) await readData(response, request);
  else await response.body?.cancel();
}

export function parseBody(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

const contentType = (response: Response): string => response.headers.get("content-type")?.toLowerCase() ?? "";
/** Labelled as JSON or XML. A large binary file is often labelled as plain text, but not as either of these. */
export const isStructured = (response: Response): boolean => /json|xml/.test(contentType(response));
const isTextual = (response: Response): boolean => isStructured(response) || contentType(response).startsWith("text/");

/** Read a reply that may be binary. `body` is set when the server labelled it as text. */
export async function readData(
  response: Response,
  request: RequestContext,
): Promise<{ readonly data: ArrayBuffer; readonly body?: unknown }> {
  const data = await response.arrayBuffer();
  if (!isTextual(response)) return { data };
  const body = parseBody(new TextDecoder().decode(data));
  await rejectFailure(body, request);
  return { data, body };
}

/** Read a binary reply, rejecting a failure that the server sent in its place with a successful status. */
export const readBytes = async (response: Response, request: RequestContext): Promise<ArrayBuffer> =>
  (await readData(response, request)).data;

/** Read a reply with an error status. */
export async function readRefusal(response: Response, request: RequestContext): Promise<HonuaError> {
  const { status, statusText } = response;
  const body = parseBody(await response.text().catch(() => ""));
  return (await loadErrorReader()).serverError({ status, statusText, body }, request);
}

/** Turn a failure found inside a successful reply into an error. */
export async function explainReply(
  reply: { readonly status: number; readonly body: unknown },
  request: RequestContext,
): Promise<HonuaError> {
  return (await loadErrorReader()).serverError(reply, request);
}

export async function readGrpcStatus(status: number, message: string, request: RequestContext): Promise<HonuaError> {
  return (await loadErrorReader()).grpcError(status, message, request);
}
