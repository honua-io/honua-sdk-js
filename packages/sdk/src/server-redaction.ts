import { REDACTED_PLACEHOLDER, mayHoldCredential, redactText } from "./redaction.js";

const SECRET_NAME =
  "[\\w-]{0,40}(?:token|secret|sig|password|passwd|pwd|signature|credentials?|api[-_]?key|authorization|cookie|session[-_]?id)";
const IS_SECRET_NAME = new RegExp(`${SECRET_NAME}$`, "i");
/** Such as `token=…` or `"apiKey": "…"`. */
const SECRET_SETTING = new RegExp(
  `\\b(${SECRET_NAME}(?:["']?\\s*=\\s*|["']\\s*:\\s*)["']?)(?!%5BREDACTED|\\[REDACTED)[^\\s"'&,;<>]+`,
  "gi",
);
/** Such as `X-Api-Key: …` or `apiKey: …`. */
const SECRET_HEADER =
  /\b((?:x-[\w-]{0,40}(?:auth|key|session|token)[\w-]{0,40}|[\w-]{0,40}(?:api|access|secret|subscription)[-_]?key)\s*:\s*)(?!\[REDACTED)[^\s,;]+/gi;
const KNOWN_AUTH_SCHEME =
  /^(?:api[-_]?key|bearer|basic|digest|token|oauth|negotiate|ntlm|dpop|hoba|mutual|aws4-hmac-sha256|scram-[\w-]+)$/i;
/** Such as `Authorization: ApiKey …`. Ordinary lowercase words without a known scheme are kept. */
const AUTHORIZATION = /\b(authorization\s*:\s*)(?:([\w-]+) +)?(?!\[REDACTED)([^\s,;]{8,})/gi;
const isAuthorizationSecret = (scheme: string | undefined, value: string): boolean =>
  (scheme !== undefined && KNOWN_AUTH_SCHEME.test(scheme)) || !/^[a-z]+$/.test(value.replace(/\.+$/, ""));
const redactAuthorization = (match: string, ...groups: [string, string | undefined, string]): string =>
  isAuthorizationSecret(groups[1], groups[2]) ? `${groups[0]}${REDACTED_PLACEHOLDER}` : match;
/** A shorter header value, such as a version, is more likely a part of an ordinary word. */
const MIN_SECRET_LENGTH = 4;
/** Details nested deeper than this say nothing about a failure. */
const MAX_DETAIL_DEPTH = 10;

/** The credentials in the headers of a request, whole and without a scheme such as `Bearer`. */
export const secretsIn = (headers: Readonly<Record<string, string>> = {}): readonly string[] =>
  Object.entries(headers)
    .filter(([name]) => mayHoldCredential(name))
    .flatMap(([, value]) => [value, value.replace(/^\w+ /, "")])
    .filter((value) => value.length >= MIN_SECRET_LENGTH);

/** Replace a credential where it stands alone, and not as a part of a longer word. */
function redactSecret(text: string, secret: string): string {
  const literal = secret.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
  return text.replace(new RegExp(`(?<![A-Za-z0-9])${literal}(?![A-Za-z0-9])`, "g"), REDACTED_PLACEHOLDER);
}

/** Remove credentials that a server repeats in what it says about a request. */
export const redactServerText = (text: string, secrets: readonly string[] = []): string =>
  redactText(secrets.reduce(redactSecret, text))
    .replace(AUTHORIZATION, redactAuthorization)
    .replace(SECRET_SETTING, `$1${REDACTED_PLACEHOLDER}`)
    .replace(SECRET_HEADER, `$1${REDACTED_PLACEHOLDER}`);

/** Copy a server's data without the credentials in its texts and without the values of names such as `accessToken`. */
export function redactServerData<T>(data: T, secrets: readonly string[] = [], depth = 0): T {
  if (typeof data === "string") return redactServerText(data, secrets) as T;
  if (typeof data !== "object" || !data) return data;
  if (depth === MAX_DETAIL_DEPTH) return REDACTED_PLACEHOLDER as T;
  if (Array.isArray(data)) return data.map((item) => redactServerData(item, secrets, depth + 1)) as T;
  const entries = Object.entries(data).map(([name, value]) => [
    name,
    IS_SECRET_NAME.test(name) ? REDACTED_PLACEHOLDER : redactServerData(value, secrets, depth + 1),
  ]);
  return Object.fromEntries(entries) as T;
}
