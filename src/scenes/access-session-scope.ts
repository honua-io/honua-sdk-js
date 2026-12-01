import {
  formatCredentialValue,
  hasRawAtInAuthority,
  hasUrlEmbeddedCredentials,
  isPathWithinPrefix,
  isUnambiguousAssetPath,
  isValidValueTemplate,
  sanitizeCallerHeaders,
  stripQueryParam,
} from "./access-security.js";
import {
  type ActiveEnvelope,
  type CesiumResourceDescriptor,
  HonuaSceneAccessSessionError,
  type SceneAccessAffordance,
  type SceneAccessCredentialTransport,
  type SceneAccessScope,
  type SceneAccessSessionErrorCode,
  type SceneAccessSessionStatus,
  TransientSceneRefreshError,
} from "./access-session-types.js";

export const DEFAULT_HEADER_NAME = "X-Honua-Token";
export const DEFAULT_QUERY_PARAM = "token";
export const DEFAULT_ALLOWED_METHODS: readonly string[] = ["GET", "HEAD"];
export const MAX_REDIRECT_HOPS = 3;
export const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function fail(
  code: SceneAccessSessionErrorCode,
  message: string,
  options?: { readonly statusCode?: number; readonly cause?: unknown },
): never {
  throw new HonuaSceneAccessSessionError(code, message, options);
}

export function requireNonEmpty(value: unknown, code: SceneAccessSessionErrorCode, message: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    fail(code, message);
  }
  return value.trim();
}

export function validateAffordancePath(affordance: SceneAccessAffordance): string {
  if (!affordance || affordance.method !== "POST") {
    fail("invalid-affordance", "Access affordance must declare method POST.");
  }
  return requireNonEmpty(affordance.path, "invalid-affordance", "Access affordance must declare a non-empty path.");
}

export function parseInitialScope(affordance: SceneAccessAffordance): SceneAccessScope {
  if (!affordance || typeof affordance !== "object") {
    fail("invalid-affordance", "Access affordance must be an object.");
  }
  const rawOrigin = requireNonEmpty(
    affordance.origin,
    "invalid-affordance",
    "Access affordance must declare an explicit asset origin.",
  );
  const originUrl = parseHttpUrl(rawOrigin, "invalid-affordance");
  const pathPrefix = normalizePathPrefix(
    requireNonEmpty(
      affordance.pathPrefix,
      "invalid-affordance",
      "Access affordance must declare an explicit asset pathPrefix.",
    ),
  );
  const transport = affordance.transport ?? "header";
  if (transport !== "header" && transport !== "query") {
    fail("invalid-affordance", `Unsupported credential transport "${String(transport)}".`);
  }
  return {
    origin: originUrl.origin,
    pathPrefix,
    allowedMethods: [...DEFAULT_ALLOWED_METHODS],
    transport,
    headerName: affordance.headerName ?? DEFAULT_HEADER_NAME,
    queryParam: affordance.queryParam ?? DEFAULT_QUERY_PARAM,
    allowRedirects: affordance.allowRedirects === true,
  };
}

export function parseEnvelopePayload(
  raw: unknown,
  context: {
    expectedSceneId: string;
    baseScope: SceneAccessScope;
    timestamp: number;
    expectedTransport?: SceneAccessCredentialTransport;
  },
): ActiveEnvelope {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    fail("refresh-failed", "Access envelope response must be a JSON object.");
  }
  const record = raw as Record<string, unknown>;
  const token = validateEnvelopeToken(record, context.expectedSceneId);
  const { expiresAtIso, expiresAtMs, refreshAfterIso, refreshAfterMs } = parseEnvelopeTimestamps(
    record,
    context.timestamp,
  );
  const scope = narrowScope(context.baseScope, record, context.expectedTransport);
  return { token, expiresAtIso, expiresAtMs, refreshAfterIso, refreshAfterMs, scope };
}

function validateEnvelopeToken(record: Record<string, unknown>, expectedSceneId: string): string {
  const token = requireNonEmpty(record.token, "refresh-failed", "Access envelope response is missing a token.");
  if (/[\r\n\0]/.test(token)) {
    fail("refresh-failed", "Access envelope token contains illegal control characters.");
  }
  if (record.sceneId !== expectedSceneId) {
    fail("scope-violation", "Access envelope scene ID does not match the requested scene.");
  }
  return token;
}

function parseEnvelopeTimestamps(record: Record<string, unknown>, timestamp: number) {
  const expiresAtIso = requireNonEmpty(record.expiresAt, "refresh-failed", "Access envelope is missing expiresAt.");
  const refreshAfterIso = requireNonEmpty(
    record.refreshAfter,
    "refresh-failed",
    "Access envelope is missing refreshAfter.",
  );
  const expiresAtMs = Date.parse(expiresAtIso);
  const refreshAfterMs = Date.parse(refreshAfterIso);
  if (!Number.isFinite(expiresAtMs) || !Number.isFinite(refreshAfterMs)) {
    fail("refresh-failed", "Access envelope timestamps must be valid ISO-8601 values.");
  }
  if (expiresAtMs <= timestamp || refreshAfterMs >= expiresAtMs) {
    fail("refresh-failed", "Access envelope must be unexpired and refreshable before expiration.");
  }
  return { expiresAtIso, expiresAtMs, refreshAfterIso, refreshAfterMs };
}

function narrowScope(
  baseScope: SceneAccessScope,
  record: Record<string, unknown>,
  expectedTransport?: SceneAccessCredentialTransport,
): SceneAccessScope {
  if (
    record.contractVersion !== "2026-08-v1" ||
    !Array.isArray(record.allowedMethods) ||
    !Array.isArray(record.assetScopes) ||
    !Array.isArray(record.transports)
  ) {
    fail("refresh-failed", "Unsupported scene access envelope contract.");
  }
  const allowedMethods = baseScope.allowedMethods.filter((method) =>
    (record.allowedMethods as unknown[]).includes(method),
  );
  const pathPrefix = intersectAssetScopes(baseScope, record.assetScopes);
  const transport = selectEnvelopeTransport(record.transports, expectedTransport);
  return {
    ...baseScope,
    pathPrefix,
    allowedMethods,
    transport: transport.kind,
    valueTemplate: transport.valueTemplate,
    ...(transport.kind === "header" ? { headerName: transport.name } : { queryParam: transport.name }),
  };
}

function intersectAssetScopes(baseScope: SceneAccessScope, assetScopes: readonly unknown[]): string {
  const callerOrigin = new URL(baseScope.origin);
  const callerPort = Number(callerOrigin.port || (callerOrigin.protocol === "https:" ? 443 : 80));
  let pathPrefix: string | undefined;
  for (const candidate of assetScopes) {
    const scope = candidate as Record<string, unknown> | null;
    if (!matchesOriginScope(scope, callerOrigin, callerPort)) continue;
    const prefix = normalizePathPrefix(scope.pathPrefix as string);
    const intersection = computePrefixIntersection(baseScope.pathPrefix, prefix);
    if (intersection && (pathPrefix === undefined || intersection.length < pathPrefix.length)) {
      pathPrefix = intersection;
    }
  }
  if (pathPrefix === undefined) {
    fail("scope-violation", "Envelope has no asset scope matching the scene.");
  }
  return pathPrefix;
}

function matchesOriginScope(
  scope: Record<string, unknown> | null,
  callerOrigin: URL,
  callerPort: number,
): scope is Record<string, unknown> {
  return (
    scope !== null &&
    scope.scheme === callerOrigin.protocol.slice(0, -1) &&
    typeof scope.host === "string" &&
    scope.host.toLowerCase() === callerOrigin.hostname.toLowerCase() &&
    scope.port === callerPort &&
    typeof scope.pathPrefix === "string"
  );
}

function computePrefixIntersection(basePrefix: string, scopePrefix: string): string | undefined {
  if (isPathWithinPrefix(basePrefix, scopePrefix)) return basePrefix;
  if (isPathWithinPrefix(scopePrefix, basePrefix)) return scopePrefix;
  return undefined;
}

function selectEnvelopeTransport(
  rawTransports: readonly unknown[],
  expectedTransport?: SceneAccessCredentialTransport,
): { readonly kind: SceneAccessCredentialTransport; readonly name: string; readonly valueTemplate: string } {
  const transports = rawTransports.filter(
    (
      item,
    ): item is {
      kind: SceneAccessCredentialTransport;
      name: string;
      valueTemplate: string;
      preferred?: boolean;
    } => {
      const t = item as Record<string, unknown> | null;
      return (
        t !== null &&
        (t.kind === "header" || t.kind === "query") &&
        (expectedTransport === undefined || t.kind === expectedTransport) &&
        typeof t.name === "string" &&
        /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(t.name) &&
        isValidValueTemplate(t.valueTemplate)
      );
    },
  );
  const selected = transports.find((item) => item.preferred === true) ?? transports[0];
  if (!selected) {
    fail("refresh-failed", "Envelope has no supported credential transport.");
  }
  return selected;
}

export function assertRequestInScope(rawUrl: string, method: string, scope: SceneAccessScope): URL {
  const parsedUrl = parseHttpUrl(rawUrl, "scope-violation");
  if (parsedUrl.origin !== scope.origin) {
    fail("cross-origin-denied", `Refused to attach scene credentials to cross-origin URL "${parsedUrl.origin}".`);
  }
  if (!isPathWithinPrefix(parsedUrl.pathname, scope.pathPrefix)) {
    fail("scope-violation", `URL path "${parsedUrl.pathname}" is outside authorized prefix "${scope.pathPrefix}".`);
  }
  const normalizedMethod = method.toUpperCase();
  if (!scope.allowedMethods.includes(normalizedMethod)) {
    fail("method-denied", `HTTP method "${normalizedMethod}" is not permitted by the scene access envelope.`);
  }
  return parsedUrl;
}

export function buildAuthorizedDescriptor(
  parsedUrl: URL,
  envelope: ActiveEnvelope,
  callerHeaders?: Readonly<Record<string, string>>,
): CesiumResourceDescriptor {
  const paramName = envelope.scope.queryParam ?? DEFAULT_QUERY_PARAM;
  const cleanUrl = stripQueryParam(parsedUrl, paramName);
  const credentialValue = formatCredentialValue(envelope.token, envelope.scope.valueTemplate);
  if (envelope.scope.transport === "query") {
    const safeHeaders = sanitizeCallerHeaders(callerHeaders);
    return {
      url: cleanUrl,
      ...(safeHeaders ? { headers: safeHeaders } : {}),
      queryParameters: { [paramName]: credentialValue },
    };
  }
  const headerName = envelope.scope.headerName ?? DEFAULT_HEADER_NAME;
  const safeHeaders = sanitizeCallerHeaders(callerHeaders, headerName);
  return { url: cleanUrl, headers: { ...safeHeaders, [headerName]: credentialValue } };
}

export function resolveRedirectTarget(
  location: string | null,
  currentUrl: URL,
  context: {
    readonly scope: SceneAccessScope;
    readonly method: string;
    readonly hop: number;
    readonly status: number;
  },
): URL {
  if (!context.scope.allowRedirects || context.hop === MAX_REDIRECT_HOPS) {
    fail("redirect-denied", "Redirect refused to prevent scene credential forwarding.", {
      statusCode: context.status,
    });
  }
  if (!location) {
    fail("redirect-denied", "Redirect response omitted Location header.", {
      statusCode: context.status,
    });
  }
  if (hasRawAtInAuthority(location)) {
    fail("scope-violation", "Scene asset URL must not include embedded credentials.");
  }
  let nextUrl: URL;
  try {
    nextUrl = new URL(location, currentUrl);
  } catch {
    fail("redirect-denied", "Redirect Location header is not a valid URL.", {
      statusCode: context.status,
    });
  }
  return assertRequestInScope(nextUrl.toString(), context.method, context.scope);
}

export function parseHttpUrl(rawUrl: string, code: SceneAccessSessionErrorCode): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    fail(code, "Invalid scene asset URL.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    fail(code, `Unsupported URL protocol "${parsed.protocol}".`);
  }
  if (hasUrlEmbeddedCredentials(rawUrl, parsed)) {
    fail(code, "Scene asset URL must not include embedded credentials.");
  }
  return parsed;
}

export function normalizePathPrefix(prefix: string): string {
  const trimmed = prefix.trim();
  if (!trimmed.startsWith("/") || !isUnambiguousAssetPath(trimmed)) {
    fail("invalid-affordance", `Invalid asset pathPrefix "${prefix}".`);
  }
  return trimmed.endsWith("/") ? trimmed : `${trimmed}/`;
}

export function resolveCurrentStatus(
  status: SceneAccessSessionStatus,
  active: ActiveEnvelope | undefined,
  timestamp: number,
): SceneAccessSessionStatus {
  if (status === "disposed" || status === "refreshing") return status;
  if (!active) return "idle";
  return timestamp >= active.expiresAtMs ? "expired" : "active";
}

export function classifyAcquisitionError(cause: unknown, secretToken?: string): HonuaSceneAccessSessionError {
  if (cause instanceof HonuaSceneAccessSessionError) return cause;
  const statusCode =
    cause &&
    typeof cause === "object" &&
    "statusCode" in cause &&
    typeof (cause as { statusCode: unknown }).statusCode === "number"
      ? (cause as { statusCode: number }).statusCode
      : undefined;
  const rawMessage = cause instanceof Error ? cause.message : "Failed to acquire scene access envelope.";
  const safeMessage = secretToken ? rawMessage.replaceAll(secretToken, "[redacted]") : rawMessage;
  if (statusCode === 401) return new HonuaSceneAccessSessionError("unauthorized", safeMessage, { statusCode: 401 });
  if (statusCode === 403) return new HonuaSceneAccessSessionError("forbidden", safeMessage, { statusCode: 403 });
  if (statusCode === undefined || statusCode === 429 || statusCode >= 500) {
    return new TransientSceneRefreshError("refresh-failed", safeMessage, { statusCode });
  }
  return new HonuaSceneAccessSessionError("refresh-failed", safeMessage, { statusCode });
}

export function awaitWithSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}
