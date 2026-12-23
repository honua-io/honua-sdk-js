const COMMENTS = /\/\*[\s\S]*?\*\/|(?<!:)\/\/.*$/gm;

const DIRECT_NETWORK_CALLS = [
  /\bfetch\s*\(/g,
  /(?<!typeof\s)\b(?:globalThis|window|self)\.fetch\b/g,
  /\bnew\s+(?:WebSocket|EventSource|XMLHttpRequest)\b/g,
  /\.sendBeacon\s*\(/g,
  /\.fromUrl\s*\(/g,
];

const NETWORK_MODULES = new Set(["packages/sdk/src/http.ts", "packages/sdk/src/stream-connection.ts"]);

/** Requests that would miss the client's sign-in, timeout, retries and typed errors. */
export function findDirectNetworkCalls(path, source) {
  if (NETWORK_MODULES.has(path)) return [];
  const code = source.replace(COMMENTS, "");
  return DIRECT_NETWORK_CALLS.flatMap((pattern) => code.match(pattern) ?? []);
}

const HTTP_ERROR_MODULES = new Set(["packages/sdk/src/errors.ts", "packages/sdk/src/server-error.ts"]);

/** HTTP errors built without the server's explanation, status rules and receipt. */
export function findUnreadHttpErrors(path, source) {
  if (HTTP_ERROR_MODULES.has(path)) return [];
  return source.replace(COMMENTS, "").match(/\bnew\s+Honua(?:Http|Auth|RateLimit)Error\b/g) ?? [];
}
