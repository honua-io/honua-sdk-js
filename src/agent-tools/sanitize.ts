import { isPlainObject } from "./provider-adapters.js";

const MAX_SANITIZE_DEPTH = 32;
const SENSITIVE_KEY_SUBSTRING =
  /token|secret|password|passphrase|credential|apikey|api[-_ ]?key|authorization|bearer|private[-_ ]?key|cookie|connection[-_ ]?(?:string|uri|url|dsn)/i;
const SENSITIVE_AUTH_OR_DSN_SEGMENT = /(?:^|[-_ ])(?:auth|dsn)(?:$|[-_ ])/i;
const SENSITIVE_CAMEL_AUTH_OR_DSN = /(?:^auth|[a-z]Auth|^dsn|[a-z]Dsn)(?:[A-Z0-9]|$)/;

const SCHEME_SEPARATOR = "://";
const SCHEME_CHAR = /[a-z0-9+.-]/i;
const VALID_SCHEME = /^[a-z][a-z0-9+.-]*$/i;
const QUERY_SECRET_PATTERN =
  /([?&](?:token|access_token|api_key|apikey|key|secret|password|passphrase|sig|signature|auth)=)([^&#\s]+)/gi;
const BEARER_TOKEN_PATTERN = /\b(Bearer)\s+[A-Za-z0-9\-._~+/]+=*/gi;
const AUTH_HEADER_BASIC_PATTERN = /((?:Proxy-)?Authorization\s*[:=]\s*Basic)\s+\S+/gi;
const STANDALONE_BASIC_TOKEN_PATTERN = /\b(Basic)\s+([A-Za-z0-9\-._~+/]{6,}={0,2})/gi;

export function isSensitiveAgentKey(key: string): boolean {
  return (
    SENSITIVE_KEY_SUBSTRING.test(key) ||
    SENSITIVE_AUTH_OR_DSN_SEGMENT.test(key) ||
    SENSITIVE_CAMEL_AUTH_OR_DSN.test(key)
  );
}

function looksLikeBasicToken(token: string): boolean {
  const hasDigitOrSymbol = /[0-9+/=_-]/.test(token);
  const hasMixedCase = /[a-z]/.test(token) && /[A-Z]/.test(token.slice(1));
  return hasDigitOrSymbol || hasMixedCase;
}

function findSchemeStart(value: string, sep: number, minIndex: number): number {
  let start = sep;
  while (start > minIndex && SCHEME_CHAR.test(value[start - 1] ?? "")) {
    start -= 1;
  }
  return start;
}

function scrubCredentialedUris(value: string): string {
  if (!value.includes(SCHEME_SEPARATOR)) return value;
  let result = "";
  let cursor = 0;
  while (cursor < value.length) {
    const sep = value.indexOf(SCHEME_SEPARATOR, cursor);
    if (sep < 0) return result + value.slice(cursor);
    const afterSep = sep + SCHEME_SEPARATOR.length;
    const rest = value.slice(afterSep);
    const authorityEnd = rest.search(/[/?#\s]/);
    const authority = authorityEnd < 0 ? rest : rest.slice(0, authorityEnd);
    const atIndex = authority.lastIndexOf("@");
    const scheme = value.slice(findSchemeStart(value, sep, cursor), sep);
    if (atIndex > 0 && VALID_SCHEME.test(scheme)) {
      result += `${value.slice(cursor, afterSep)}[REDACTED]@`;
      cursor = afterSep + atIndex + 1;
    } else {
      result += value.slice(cursor, afterSep);
      cursor = afterSep;
    }
  }
  return result;
}

export function scrubSensitiveString(value: string): string {
  return scrubCredentialedUris(value)
    .replace(QUERY_SECRET_PATTERN, "$1[REDACTED]")
    .replace(BEARER_TOKEN_PATTERN, "$1 [REDACTED]")
    .replace(AUTH_HEADER_BASIC_PATTERN, "$1 [REDACTED]")
    .replace(STANDALONE_BASIC_TOKEN_PATTERN, (match, scheme: string, token: string) =>
      looksLikeBasicToken(token) ? `${scheme} [REDACTED]` : match,
    );
}

function sanitizePlainObject(
  value: Record<string, unknown>,
  depth: number,
  ancestors: ReadonlySet<object>,
): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (isSensitiveAgentKey(key) || child === undefined || typeof child === "function") continue;
    sanitized[key] = sanitizeAgentValue(child, depth + 1, ancestors);
  }
  return sanitized;
}

export function sanitizeAgentValue(value: unknown, depth = 0, ancestors: ReadonlySet<object> = new Set()): unknown {
  if (typeof value === "string") return scrubSensitiveString(value);
  if (typeof value === "bigint") return value.toString();
  if (value === null || typeof value !== "object") return value;
  if (depth > MAX_SANITIZE_DEPTH) return "[MaxDepthExceeded]";
  if (ancestors.has(value)) return "[Circular]";
  const nextAncestors = new Set(ancestors);
  nextAncestors.add(value);
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeAgentValue(item, depth + 1, nextAncestors));
  }
  if (!isPlainObject(value)) return value;
  return sanitizePlainObject(value, depth, nextAncestors);
}

export function sanitizeAgentRecord(record: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  return sanitizeAgentValue(record) as Readonly<Record<string, unknown>>;
}

export function measureUtf8JsonBytes(value: unknown): number {
  const serialized = JSON.stringify(value, (_key, entry: unknown) =>
    typeof entry === "bigint" ? entry.toString() : entry,
  );
  if (serialized === undefined) return 0;
  return new TextEncoder().encode(serialized).byteLength;
}
