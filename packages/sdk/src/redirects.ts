import { sameOrigin } from "./credential-scope.js";

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export interface ScopedRequest {
  readonly url: string;
  readonly init: RequestInit & { readonly method: string };
  /** Headers that may be sent to `url`. */
  readonly headers: Record<string, string>;
  readonly fetchImpl: typeof globalThis.fetch;
  /** Headers that may be sent to the next address in a redirect chain. */
  headersFor(url: string): Promise<Record<string, string>>;
}

export interface Exchange {
  readonly method: string;
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly response: Response;
}

export async function send({ init, fetchImpl }: ScopedRequest, url: string, headers: Record<string, string>) {
  const response = await fetchImpl(url, { ...init, headers, redirect: "manual" });
  return { method: init.method, url, headers, response };
}

/** Whether the fetch function followed a redirect. One that does not say so still names the address it reached. */
export const hasFollowed = ({ url, response }: Exchange): boolean =>
  response.redirected ?? (Boolean(response.url) && !sameOrigin(response.url, url));

export const isRedirect = ({ response }: Exchange): boolean =>
  response.type === "opaqueredirect" || (REDIRECT_STATUSES.has(response.status) && response.headers.has("location"));

/** Send a request, choosing its headers again for every redirect. Only reads follow a redirect. */
export async function fetchWithinScope(request: ScopedRequest): Promise<Response> {
  const exchange = await send(request, request.url, request.headers);
  if (!hasFollowed(exchange) && !isRedirect(exchange)) return exchange.response;
  return (await import("./redirect-chain.js")).followRedirects(request, exchange);
}
