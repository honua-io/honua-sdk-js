import { type CallLimit, limitCall } from "./call-limit.js";
import {
  headersWithinOrigin,
  identifyingHeaders,
  isUnencryptedRemote,
  sameOrigin,
  withinPageOrigin,
} from "./credential-scope.js";
import { HonuaError, HonuaNetworkError, HonuaValidationError, isTokenRefusal, parseRetryAfterMs } from "./errors.js";
import { mayHoldCredential } from "./redaction.js";
import { fetchWithinScope } from "./redirects.js";
import { type RequestContext, readRefusal, readReply } from "./server-reply.js";
import type { FeatureEdits, HonuaClient, HonuaOptions, HonuaSource } from "./types.js";

/** A server that asks for a longer wait is reported to the caller instead. */
const MAX_RETRY_WAIT_MS = 10_000;
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_RETRIES = 2;
const DEFAULT_MAX_REPLY_BYTES = 64 * 1024 * 1024;

export interface HttpRequestOptions {
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
  /** Address the headers were set for, when it is not the requested one; only its origin receives them. */
  readonly headersFor?: string;
  readonly body?: BodyInit | null;
  readonly signal?: AbortSignal;
  readonly cache?: RequestCache;
  readonly timeoutMs?: number;
  /** Extra attempts. Only GET and HEAD requests are repeated by default. */
  readonly retries?: number;
}

interface SentRequest {
  url: string;
  readonly method: string;
  headers: Record<string, string>;
}

/** The token of one call, asked for once and replaced at most once. */
interface SignInSession {
  token?: string;
  renewed?: boolean;
  retried?: number;
  refusal?: HonuaError;
}

interface Call {
  readonly sent: SentRequest;
  readonly limit: CallLimit;
  readonly session: SignInSession;
}

/** Reads a body while the timeout still applies. `request` describes the final address, for errors. */
export type ResponseReader<T> = (response: Response, request: RequestContext) => Promise<T>;

export interface HttpTransport {
  readonly defaultLayerProtocol: "grpc" | "geoservices";
  readonly baseUrl?: string;
  readonly timeoutMs: number;
  readonly retries: number;
  resolveUrl(pathOrUrl: string): string;
  /** Whether a request to this address, with these headers of its own, says who sends it. */
  identifiesCaller(url: string, headers?: Readonly<Record<string, string>>): boolean;
  request<T = Response>(url: string, options?: HttpRequestOptions, consume?: ResponseReader<T>): Promise<T>;
  json<T = unknown>(url: string, options?: HttpRequestOptions): Promise<T>;
}

export function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return end === value.length ? value : value.slice(0, end);
}

/** Keep relative endpoints relative and leave the query and fragment intact. */
export function operationPath(base: string, operation: string): string {
  if (!operation) return base;
  const split = base.search(/[?#]/);
  const path = trimTrailingSlashes(split < 0 ? base : base.slice(0, split));
  const suffix = split < 0 ? "" : base.slice(split);
  const hostOnly = /^(?:\w+:)?\/\/[^/]+$/.test(path);
  const present = !hostOnly && path.toLowerCase().endsWith(`/${operation.toLowerCase()}`);
  return (present ? path : `${path}/${operation}`) + suffix;
}

export function operationUrl(base: string, operation: string): URL {
  return new URL(operationPath(base, operation));
}

function trimLeadingSlashes(value: string): string {
  let start = 0;
  while (start < value.length && value.charCodeAt(start) === 47) {
    start += 1;
  }
  return start === 0 ? value : value.slice(start);
}

export function trimSlashes(value: string): string {
  return trimLeadingSlashes(trimTrailingSlashes(value));
}

export function sourceIdFromUrl(url: string, extension: RegExp, fallback: string): string {
  const path = url.split(/[?#]/, 1)[0];
  return path.split("/").pop()?.replace(extension, "") || fallback;
}

/** Header names differ only in case, so an own header must not be sent beside the one it replaces. */
function overriding(base: Record<string, string> = {}, own: Record<string, string> = {}): Record<string, string> {
  const replaced = new Set(Object.keys(own).map((name) => name.toLowerCase()));
  return { ...Object.fromEntries(Object.entries(base).filter(([name]) => !replaced.has(name.toLowerCase()))), ...own };
}

const signsInItself = (headers: Record<string, string> = {}): boolean =>
  Object.keys(headers).some((name) => name.toLowerCase() === "authorization");

const bearer = (token: string): string => (token.startsWith("Bearer ") ? token : `Bearer ${token}`);

const received = (response: Response, sent: SentRequest, maxReplyBytes: number): RequestContext => ({
  maxReplyBytes,
  sentHeaders: sent.headers,
  method: sent.method,
  url: response.url || sent.url,
  headers: { ...sent.headers, ...Object.fromEntries(response.headers) },
  retryAfterMs: parseRetryAfterMs(response.headers.get("retry-after")),
});

function asHonuaError(cause: unknown, { sent, limit }: Call): HonuaError {
  if (cause instanceof HonuaError) return cause;
  if (limit.signal.aborted) return limit.signal.reason;
  const text = cause instanceof Error ? cause.message : "Network request failed";
  if (!(cause instanceof SyntaxError || cause instanceof RangeError))
    return new HonuaNetworkError(text, { ...sent, cause });
  return new HonuaError(`Unreadable reply: ${text}`, { ...sent, cause, code: "honua.reply.unreadable" });
}

const CLIENT_TRANSPORTS = new WeakMap<object, HttpTransport>();

export function bindClientTransport(client: HonuaClient, transport: HttpTransport): void {
  CLIENT_TRANSPORTS.set(client, transport);
}

export function clientTransport(client: HonuaClient): HttpTransport {
  const transport = CLIENT_TRANSPORTS.get(client);
  if (!transport) throw new HonuaValidationError("Expected the client returned by createHonua()");
  return transport;
}

/** How a source reaches its address, for tiles and statistics requested on its behalf. */
export interface SourceAccess {
  /** Attribute that holds the feature ID, for edits that write it. */
  readonly readIdField?: (edits: FeatureEdits, signal?: AbortSignal) => Promise<string>;
  readonly transport: HttpTransport;
  readonly headers?: Readonly<Record<string, string>>;
  /** The library that the caller passed in to read this source. */
  readonly driver?: unknown;
}

const SOURCE_ACCESS = new WeakMap<object, SourceAccess>();

export function withSourceAccess<S extends HonuaSource<any>>(source: S, access: SourceAccess): S {
  SOURCE_ACCESS.set(source, access);
  return source;
}

export const sourceAccess = (source: HonuaSource<any>): SourceAccess | undefined => SOURCE_ACCESS.get(source);

function requireEncryption(target: string, headers: Readonly<Record<string, string>>): void {
  if (!isUnencryptedRemote(target) || !Object.keys(headers).some(mayHoldCredential)) return;
  const message =
    "Sign-in details are not sent over unencrypted HTTP to another host. Use an https:// address, or pass `allowInsecureHttp: true`";
  throw new HonuaError(message, { kind: "auth", code: "honua.auth.insecure_http", url: target });
}

const isAbsolute = (address: string): boolean => /^(?:https?|wss?):\/\//i.test(address);

/** The address on the origin of the page when it has none itself, or the address as it is where there is no page. */
function withinPage(address: string): string {
  const page = globalThis.location?.href;
  return !isAbsolute(address) && page && isAbsolute(page) ? new URL(address, page).href : address;
}

export function createHttpTransport(options: HonuaOptions = {}): HttpTransport {
  const rawBase = options.baseUrl ?? options.url;
  const baseUrl = rawBase ? trimTrailingSlashes(withinPage(rawBase)) : undefined;
  const fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const retries = options.retries ?? DEFAULT_RETRIES;
  const { maxReplyBytes = DEFAULT_MAX_REPLY_BYTES } = options;
  if (!(maxReplyBytes > 0)) throw new HonuaValidationError("maxReplyBytes must be a positive number");

  function resolveUrl(pathOrUrl: string): string {
    if (isAbsolute(pathOrUrl)) return pathOrUrl;
    if (!baseUrl) {
      return pathOrUrl;
    }
    if (!isAbsolute(baseUrl))
      throw new HonuaValidationError(`baseUrl "${rawBase}" needs its scheme and host, because no page tells them`);
    return `${baseUrl}/${trimLeadingSlashes(pathOrUrl)}`;
  }

  async function askToken(...refused: [{ readonly rejectedToken: string }?]): Promise<string | undefined> {
    const { token } = options;
    if (typeof token !== "function") return token;
    try {
      return await token(...refused);
    } catch (cause) {
      const code = "honua.auth.token_unavailable";
      throw new HonuaError("The token callback failed", { kind: "auth", code, cause });
    }
  }

  const signInHeaders = (token?: string): Record<string, string> =>
    overriding(options.headers, {
      ...(options.apiKey ? { "X-API-Key": options.apiKey } : {}),
      ...(token ? { Authorization: bearer(token) } : {}),
    });

  const receivesSignIn = (target: string): boolean =>
    baseUrl ? sameOrigin(target, baseUrl) : withinPageOrigin(target);

  const identifiesCaller: HttpTransport["identifiesCaller"] = (url, headers) =>
    identifyingHeaders({ ...headers, ...(receivesSignIn(url) && signInHeaders(options.token && "?")) }).length > 0;

  /** Ask for a token to replace a refused one; without another token the refusal stands. */
  async function replacementToken(refusal: HonuaError, rejectedToken = ""): Promise<string> {
    const next = await askToken({ rejectedToken });
    if (!next || next === rejectedToken) throw refusal;
    return next;
  }

  async function send(requested: string, req: HttpRequestOptions, call: Call): Promise<Response> {
    const { session, sent, limit } = call;
    const { refusal } = session;
    if (refusal) {
      Object.assign(session, { refusal: undefined, renewed: true });
      session.token = await replacementToken(refusal, session.token);
    }
    const headersFor = async (target: string) => {
      const own = headersWithinOrigin(req.headers, req.headersFor ?? requested, target);
      const signsIn = receivesSignIn(target);
      sent.url = target;
      if (!options.allowInsecureHttp)
        requireEncryption(target, { ...own, ...(signsIn && signInHeaders(options.token && "?")) });
      if (signsIn && !signsInItself(own) && !("token" in session)) session.token = await askToken();
      sent.headers = signsIn ? overriding(signInHeaders(session.token), own) : { ...own };
      return sent.headers;
    };
    const { method } = sent;
    const init = { method, body: req.body, signal: limit.signal, ...(req.cache ? { cache: req.cache } : {}) };
    const headers = await headersFor(requested);
    limit.signal.throwIfAborted();
    const response = await fetchWithinScope({ url: requested, headers, init, fetchImpl, headersFor });
    if (response.ok) return response;
    throw await readRefusal(response, received(response, sent, maxReplyBytes));
  }

  /** Decide whether a failed attempt is followed by another one, and wait for it. */
  async function prepareRetry(error: HonuaError, retriesLeft: number, { session, limit, sent }: Call): Promise<number> {
    const sentToken = !!session.token && sent.headers.Authorization === bearer(session.token);
    const canRenew = typeof options.token === "function" && sentToken && !session.renewed;
    if (canRenew && isTokenRefusal(error.status)) {
      session.refusal = error;
      return retriesLeft;
    }
    const delay = error.retryAfterMs ?? Math.min(2_000, 150 * 2 ** (session.retried ?? 0));
    if (!error.retryable || !retriesLeft || delay > Math.min(MAX_RETRY_WAIT_MS, limit.remainingMs())) throw error;
    session.retried = (session.retried ?? 0) + 1;
    await limit.wait(delay);
    return retriesLeft - 1;
  }

  async function executeRequest<T>(
    urlOrPath: string,
    req: HttpRequestOptions = {},
    consume?: ResponseReader<T>,
  ): Promise<T> {
    const requested = resolveUrl(urlOrPath);
    const method = req.method ?? "GET";
    const sent: SentRequest = { url: requested, method, headers: {} };
    const limit = limitCall(req.timeoutMs ?? timeoutMs, req.signal, sent);
    const call: Call = { sent, limit, session: {} };
    let handedOver = false;
    let retriesLeft = req.retries ?? (method === "GET" || method === "HEAD" ? retries : 0);
    try {
      for (;;) {
        try {
          const response = await limit.race(send(requested, req, call));
          handedOver = !consume;
          return consume
            ? await limit.raceReader(consume(response, received(response, sent, maxReplyBytes)))
            : (response as T);
        } catch (cause) {
          retriesLeft = await prepareRetry(asHonuaError(cause, call), retriesLeft, call);
        }
      }
    } finally {
      limit.release(handedOver);
    }
  }

  function json<T = unknown>(urlOrPath: string, req: HttpRequestOptions = {}): Promise<T> {
    return executeRequest<T>(
      urlOrPath,
      {
        ...req,
        headers: { Accept: "application/json", ...req.headers },
      },
      readReply<T>,
    );
  }

  return {
    baseUrl,
    defaultLayerProtocol: options.transport === "grpc-web" ? "grpc" : "geoservices",
    timeoutMs,
    retries,
    resolveUrl,
    identifiesCaller,
    request: executeRequest,
    json,
  };
}
