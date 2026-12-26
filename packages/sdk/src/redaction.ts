export const REDACTED_PLACEHOLDER = "[REDACTED]";
/** The placeholder as it is written in an address. */
const REDACTED_PARAMETER = "%5BREDACTED%5D";

/** Headers that describe a request or a reply. Any other header may hold a credential. */
const DESCRIPTIVE_HEADER =
  /^(?:accept(?:-\w+)?|cache-control|content-(?:crs|encoding|language|length|location|range|type)|date|etag|expires|grpc-(?:message|status)|idempotency-key|if-[\w-]+|last-(?:event-id|modified)|link|location|prefer|range|retry-after|server|traceparent|user-agent|vary|www-authenticate|x-(?:correlation-id|grpc-web|request-id))$/i;

/** Query parameters that say what is asked for. Any other parameter may hold a credential. */
const DESCRIPTIVE_PARAMETER =
  /^(?:\$?(?:count|filter|format|orderby|select|skip|top)|bbox|crs|datetime|f|filter-lang|geometry(?:type)?|insr|layers|limit|objectids|offset|orderbyfields|outfields|outsr|outstatistics|properties|request|result(?:offset|recordcount|type)|return(?:countonly|extentonly|geometry|idsonly|z)|service|sortby|spatialrel|typenames?|version|where)$/i;

const CREDENTIAL_PATTERNS: readonly [RegExp, string][] = [
  [/\b(?:Bearer|Basic|Digest)\s+[A-Za-z0-9._~+/=%-]{8,}/gi, "[REDACTED_AUTH]"],
  [/\b[a-z][a-z0-9+.-]{1,31}:\/\/(?:[^\s/@:]{1,128}:[^\s/@]{0,128}|:[^\s/@]{1,128})@/gi, "[REDACTED_URL_CREDENTIALS]@"],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g, "[REDACTED_JWT]"],
];
const QUERY_PARAMETER = /([?&;#])([^=?&;#\s"'<>]{1,200})=([^&;#\s"'<>]*)/g;

/** Whether a header with this name may hold a credential. Only headers known to describe a message do not. */
export const mayHoldCredential = (header: string): boolean => !DESCRIPTIVE_HEADER.test(header.trim());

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
    out[key.toLowerCase()] = mayHoldCredential(key) ? REDACTED_PLACEHOLDER : redactText(value);
  }
  return out;
}

/** Remove everything from an address that may hold a credential: the user, the fragment and unknown parameters. */
export function redactUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    parsed.username = "";
    parsed.password = "";
    parsed.hash = "";
    return redactText(parsed.href);
  } catch {
    return redactText(rawUrl.split("#")[0]);
  }
}

/** Remove credentials from a text, also from the addresses that it quotes. */
export function redactText(text: string): string {
  const withoutParameters = text.replace(QUERY_PARAMETER, (setting, separator, name) =>
    DESCRIPTIVE_PARAMETER.test(name) ? setting : `${separator}${name}=${REDACTED_PARAMETER}`,
  );
  return CREDENTIAL_PATTERNS.reduce(
    (result, [pattern, replacement]) => result.replace(pattern, replacement),
    withoutParameters,
  );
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
