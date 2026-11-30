const SCHEME_SEPARATOR = "://";
export const DEFAULT_VALUE_TEMPLATE = "{token}";
const SENSITIVE_AMBIENT_HEADERS = new Set(["authorization", "cookie", "proxy-authorization", "x-api-key"]);
const SENSITIVE_QUERY_PARAMS = new Set(["token", "api_key", "apikey", "access_token", "x-api-key"]);

export function isValidValueTemplate(template: unknown): template is string {
  return typeof template === "string" && template.includes("{token}") && !/[\r\n\0]/.test(template);
}

export function formatCredentialValue(token: string, valueTemplate = DEFAULT_VALUE_TEMPLATE): string {
  return valueTemplate.replaceAll("{token}", () => token);
}

export function hasRawAtInAuthority(rawUrl: string): boolean {
  const schemeEnd = rawUrl.indexOf(SCHEME_SEPARATOR);
  if (schemeEnd < 0) return false;
  const rest = rawUrl.slice(schemeEnd + SCHEME_SEPARATOR.length);
  const authorityEnd = rest.search(/[/?#]/);
  const authority = authorityEnd < 0 ? rest : rest.slice(0, authorityEnd);
  return authority.includes("@");
}

export function hasUrlEmbeddedCredentials(rawUrl: string, parsed?: URL): boolean {
  return Boolean(parsed && (parsed.username !== "" || parsed.password !== "")) || hasRawAtInAuthority(rawUrl);
}

export function sanitizeCallerHeaders(
  callerHeaders?: Readonly<Record<string, string>>,
  reservedHeaderName?: string,
): Record<string, string> | undefined {
  if (!callerHeaders) return undefined;
  const reservedLower = reservedHeaderName?.toLowerCase();
  const sanitized: Record<string, string> = {};
  const keysByLower = new Map<string, string>();
  for (const [key, value] of Object.entries(callerHeaders)) {
    const lower = key.toLowerCase();
    if (SENSITIVE_AMBIENT_HEADERS.has(lower) || (reservedLower !== undefined && lower === reservedLower)) {
      continue;
    }
    const existing = keysByLower.get(lower);
    if (existing !== undefined && existing !== key) {
      delete sanitized[existing];
    }
    keysByLower.set(lower, key);
    sanitized[key] = value;
  }
  return Object.keys(sanitized).length > 0 ? sanitized : undefined;
}

export function isUnambiguousAssetPath(pathname: string): boolean {
  // Avoid percent-encoded traversal and separators that intermediaries may decode.
  return !pathname.includes("..") && !pathname.includes("\\") && !/%(?:25|2e|2f|5c)/i.test(pathname);
}

export function isPathWithinPrefix(pathname: string, normalizedPrefix: string): boolean {
  if (!isUnambiguousAssetPath(pathname)) return false;
  const barePrefix = normalizedPrefix.endsWith("/") ? normalizedPrefix.slice(0, -1) : normalizedPrefix;
  return pathname === barePrefix || pathname.startsWith(normalizedPrefix);
}

export function stripQueryParam(url: URL, paramName: string): string {
  const copy = new URL(url.toString());
  const targetLower = paramName.toLowerCase();
  const keysToRemove: string[] = [];
  for (const key of copy.searchParams.keys()) {
    const lower = key.toLowerCase();
    if (lower === targetLower || SENSITIVE_QUERY_PARAMS.has(lower)) {
      keysToRemove.push(key);
    }
  }
  for (const key of keysToRemove) {
    copy.searchParams.delete(key);
  }
  return copy.toString();
}

export function appendDescriptorQuery(descriptor: {
  readonly url: string;
  readonly queryParameters?: Readonly<Record<string, string>>;
}): string {
  if (!descriptor.queryParameters) return descriptor.url;
  const url = new URL(descriptor.url);
  for (const [key, value] of Object.entries(descriptor.queryParameters)) {
    url.searchParams.set(key, value);
  }
  return url.toString();
}
