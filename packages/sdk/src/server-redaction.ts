import { REDACTED_PLACEHOLDER, redactText } from "./redaction.js";

const SECRET_NAME =
  "[\\w-]{0,40}(?:token|secret|password|passwd|pwd|signature|credentials?|api[-_]?key|authorization|cookie|session[-_]?id)";
const IS_SECRET_NAME = new RegExp(`${SECRET_NAME}$`, "i");
/** Such as `token=…` or `"apiKey": "…"`. */
const SECRET_SETTING = new RegExp(
  `\\b(${SECRET_NAME}(?:["']?\\s*=\\s*|["']\\s*:\\s*)["']?)(?!%5BREDACTED|\\[REDACTED)[^\\s"'&,;<>]+`,
  "gi",
);
/** Such as `X-Api-Key: …`. */
const SECRET_HEADER = /\b(x-[\w-]{0,40}(?:auth|key|session|token)[\w-]{0,40}\s*:\s*)(?!\[REDACTED)[^\s,;]+/gi;
/** Details nested deeper than this say nothing about a failure. */
const MAX_DETAIL_DEPTH = 10;

/** Remove credentials that a server repeats in what it says about a request. */
export const redactServerText = (text: string): string =>
  redactText(text)
    .replace(SECRET_SETTING, `$1${REDACTED_PLACEHOLDER}`)
    .replace(SECRET_HEADER, `$1${REDACTED_PLACEHOLDER}`);

/** Copy a server's data without the credentials in its texts and without the values of names such as `accessToken`. */
export function redactServerData<T>(data: T, depth = 0): T {
  if (typeof data === "string") return redactServerText(data) as T;
  if (typeof data !== "object" || !data) return data;
  if (depth === MAX_DETAIL_DEPTH) return REDACTED_PLACEHOLDER as T;
  if (Array.isArray(data)) return data.map((item) => redactServerData(item, depth + 1)) as T;
  const entries = Object.entries(data).map(([name, value]) => [
    name,
    IS_SECRET_NAME.test(name) ? REDACTED_PLACEHOLDER : redactServerData(value, depth + 1),
  ]);
  return Object.fromEntries(entries) as T;
}
