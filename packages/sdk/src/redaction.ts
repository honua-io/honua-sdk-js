/** Canonical 6 sensitive HTTP headers redacted at every error, receipt, and telemetry boundary. */
export const REDACTED_HEADERS: ReadonlySet<string> = new Set([
  "authorization",
  "cookie",
  "proxy-authorization",
  "set-cookie",
  "x-api-key",
  "x-honua-token",
]);

export const REDACTED_PLACEHOLDER = "[REDACTED]";

const SENSITIVE_QUERY_PARAMS = new Set([
  "token",
  "access_token",
  "refresh_token",
  "api_key",
  "apikey",
  "x-api-key",
  "key",
  "sig",
  "signature",
  "password",
  "pwd",
  "secret",
  "auth",
]);

const CREDENTIAL_PATTERNS: readonly [RegExp, string][] = [
  [/\b(?:Bearer|Basic|Digest)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "[REDACTED_AUTH]"],
  [/\b[a-z][a-z0-9+.-]{1,31}:\/\/[^\s/@:]{1,128}:[^\s/@]{1,128}@/gi, "[REDACTED_URL_CREDENTIALS]@"],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g, "[REDACTED_JWT]"],
];

export function isSensitiveHeader(name: string): boolean {
  const lower = name.trim().toLowerCase();
  if (REDACTED_HEADERS.has(lower)) return true;
  return lower.includes("api-key") || lower.includes("apikey") || lower.includes("secret") || lower.includes("token");
}

export function redactHeaders(
  headers?: Headers | Readonly<Record<string, string | readonly string[] | undefined>>,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  const entries: [string, string][] =
    typeof (headers as Headers).forEach === "function"
      ? Array.from((headers as Headers).entries())
      : Object.entries(headers)
          .filter((entry): entry is [string, string | readonly string[]] => entry[1] !== undefined)
          .map(([k, v]) => [k, Array.isArray(v) ? v.join(", ") : String(v)]);

  for (const [key, value] of entries) {
    out[key.toLowerCase()] = isSensitiveHeader(key) ? REDACTED_PLACEHOLDER : redactText(value);
  }
  return out;
}

export function redactUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.username || parsed.password) {
      parsed.username = "";
      parsed.password = "";
    }
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (SENSITIVE_QUERY_PARAMS.has(key.toLowerCase())) {
        parsed.searchParams.set(key, REDACTED_PLACEHOLDER);
      }
    }
    return parsed.toString();
  } catch {
    return redactText(rawUrl);
  }
}

export function redactText(text: string): string {
  let result = text;
  for (const [pattern, replacement] of CREDENTIAL_PATTERNS) {
    result = result.replace(pattern, replacement);
  }
  return result;
}

const HTML_ESCAPE_MAP: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value).replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}
