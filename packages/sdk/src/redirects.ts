import { identifyingHeaders, sameOrigin } from "./credential-scope.js";
import { HonuaError, createFailureReceipt } from "./errors.js";

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 20;

export interface ScopedRequest {
  readonly url: string;
  readonly init: RequestInit & { readonly method: string };
  /** Headers that may be sent to `url`. */
  readonly headers: Record<string, string>;
  readonly fetchImpl: typeof globalThis.fetch;
  /** Headers that may be sent to the next address in a redirect chain. */
  headersFor(url: string): Promise<Record<string, string>>;
}

interface Exchange {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly response: Response;
}

function refuseRedirect(reason: string, { url, headers, response }: Exchange, method: string, cause?: unknown): never {
  const status = response.status || undefined;
  const code = "honua.http.redirect_refused";
  const receipt = createFailureReceipt({ kind: "http", code, status, url, method, headers });
  throw new HonuaError(`Redirect refused: ${reason}`, { receipt, cause });
}

function redirectTarget(exchange: Exchange, method: string): string | undefined {
  const { url, response } = exchange;
  const location = REDIRECT_STATUSES.has(response.status) ? response.headers.get("location") : null;
  if (!location) return undefined;
  try {
    const target = new URL(location, response.url || url);
    if (/^https?:$/.test(target.protocol)) return target.href;
  } catch (cause) {
    refuseRedirect("the new address is not valid", exchange, method, cause);
  }
  return refuseRedirect("the new address is not HTTP or HTTPS", exchange, method);
}

/**
 * Browsers hide the redirect address, so headers cannot be chosen for it. Let the browser follow only where it
 * keeps the caller's headers from another origin: it removes `Authorization` itself, and `same-origin` mode stops
 * at the page's own origin.
 */
async function followInBrowser(request: ScopedRequest, exchange: Exchange): Promise<Response> {
  const { fetchImpl, init } = request;
  const { url, headers } = exchange;
  const follow: RequestInit = { ...init, headers, redirect: "follow" };
  if (identifyingHeaders(headers).every((name) => name === "authorization")) return fetchImpl(url, follow);
  if (!sameOrigin(url, globalThis.location?.origin ?? "")) {
    refuseRedirect(
      "a browser cannot follow it with an API key or custom headers. Request the final address, sign in with a bearer token, or serve the app from the same origin",
      exchange,
      init.method,
    );
  }
  try {
    return await fetchImpl(url, { ...follow, mode: "same-origin" });
  } catch (cause) {
    if (init.signal?.aborted) throw cause;
    return refuseRedirect("it could not be followed within this origin", exchange, init.method, cause);
  }
}

/** Send a request, choosing its headers again for every redirect. Only reads follow a redirect. */
export async function fetchWithinScope(request: ScopedRequest): Promise<Response> {
  const { fetchImpl, init } = request;
  const reads = init.method === "GET" || init.method === "HEAD";
  let { url, headers } = request;
  for (let redirects = 0; ; redirects += 1) {
    const response = await fetchImpl(url, { ...init, headers, redirect: "manual" });
    const exchange = { url, headers, response };
    const hidden = response.type === "opaqueredirect";
    const target = hidden ? undefined : redirectTarget(exchange, init.method);
    if (!hidden && !target) return response;
    if (!reads) refuseRedirect(`${init.method} is not sent again. Use the final address`, exchange, init.method);
    if (hidden) return followInBrowser(request, exchange);
    if (redirects === MAX_REDIRECTS) refuseRedirect("too many redirects", exchange, init.method);
    await response.body?.cancel();
    url = target as string;
    headers = await request.headersFor(url);
  }
}
