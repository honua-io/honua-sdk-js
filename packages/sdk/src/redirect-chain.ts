import { identifyingHeaders, withinPageOrigin } from "./credential-scope.js";
import { REDIRECT_FOLLOWED } from "./edit-receipts.js";
import { HonuaError, createFailureReceipt } from "./errors.js";
import { type Exchange, type ScopedRequest, hasFollowed, isRedirect, send } from "./redirects.js";

const MAX_REDIRECTS = 20;

function refuseRedirect(reason: string, { method, url, headers, response }: Exchange, cause?: unknown): never {
  const status = response.status || undefined;
  const code = "honua.http.redirect_refused";
  const receipt = createFailureReceipt({ kind: "http", code, status, url, method, headers });
  throw new HonuaError(`Redirect refused: ${reason}`, { receipt, cause });
}

/** Stop when the fetch function of the application did not leave the redirect to the SDK. */
function requireUnfollowed(exchange: Exchange): void {
  if (!hasFollowed(exchange)) return;
  const { method, url, headers, response } = exchange;
  const { status } = response;
  const receipt = createFailureReceipt({ kind: "http", code: REDIRECT_FOLLOWED, status, url, method, headers });
  const message =
    'The `fetch` function followed a redirect by itself, so sign-in details may have reached another address. It has to honour `redirect: "manual"`';
  throw new HonuaError(message, { receipt });
}

function redirectTarget(exchange: Exchange): string {
  const { url, response } = exchange;
  try {
    const target = new URL(response.headers.get("location") ?? "", response.url || url);
    if (/^https?:$/.test(target.protocol)) return target.href;
  } catch (cause) {
    refuseRedirect("the new address is not valid", exchange, cause);
  }
  return refuseRedirect("the new address is not HTTP or HTTPS", exchange);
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
  if (!withinPageOrigin(url)) {
    refuseRedirect(
      "a browser cannot follow it with an API key or custom headers. Request the final address, sign in with a bearer token, or serve the app from the same origin",
      exchange,
    );
  }
  try {
    return await fetchImpl(url, { ...follow, mode: "same-origin" });
  } catch (cause) {
    if (init.signal?.aborted) throw cause;
    return refuseRedirect("it could not be followed within this origin", exchange, cause);
  }
}

/** Continue from a reply that is a redirect, or that a redirect led to. */
export async function followRedirects(request: ScopedRequest, first: Exchange): Promise<Response> {
  const { method } = request.init;
  let exchange = first;
  for (let redirects = 0; ; redirects += 1) {
    requireUnfollowed(exchange);
    const { response } = exchange;
    if (!isRedirect(exchange)) return response;
    const target = response.type === "opaqueredirect" ? undefined : redirectTarget(exchange);
    if (method !== "GET" && method !== "HEAD")
      refuseRedirect(`${method} is not sent again. Use the final address`, exchange);
    if (!target) return followInBrowser(request, exchange);
    if (redirects === MAX_REDIRECTS) refuseRedirect("too many redirects", exchange);
    await response.body?.cancel();
    exchange = await send(request, target, await request.headersFor(target));
  }
}
