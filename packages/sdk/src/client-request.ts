import { HonuaHttpError } from "./errors.js";
import { CLIENT_TRANSPORTS, type HttpRequestOptions, createHttpTransport, trimTrailingSlashes } from "./http.js";
import type { HonuaClient, HonuaOptions } from "./types.js";

export function trimSlashes(value: string): string {
  const trimmed = trimTrailingSlashes(value);
  let start = 0;
  while (start < trimmed.length && trimmed.charCodeAt(start) === 47) start += 1;
  return start === 0 ? trimmed : trimmed.slice(start);
}

export interface RequestClientLike {
  readonly baseUrl?: string;
  readonly url?: string;
  request?(path: string, init?: RequestInit): Promise<Response>;
  readonly fetch?: typeof globalThis.fetch;
  readonly headers?: Readonly<Record<string, string>>;
}

export type ClientRequestInput = string | HonuaClient | HonuaOptions | RequestClientLike;

function resolveTargetUrl(baseUrl: string | undefined, path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const base = baseUrl ? trimTrailingSlashes(baseUrl) : "";
  return base ? `${base}${path}` : path;
}

export async function sendClientRequest(
  clientOrUrl: ClientRequestInput,
  path: string,
  options: HttpRequestOptions = {},
): Promise<Response> {
  const method = options.method ?? "GET";
  if (typeof clientOrUrl === "string") {
    const url = resolveTargetUrl(clientOrUrl, path);
    const res = await globalThis.fetch(url, {
      method,
      headers: options.headers,
      body: options.body,
      signal: options.signal,
    });
    if (!res.ok) throw new HonuaHttpError(res.status, res.statusText || `HTTP ${res.status}`, { url, method });
    return res;
  }
  const custom = clientOrUrl as RequestClientLike;
  if (typeof custom.request === "function") {
    const url = resolveTargetUrl(custom.baseUrl ?? custom.url, path);
    const res = await custom.request(url, {
      method,
      headers: { ...custom.headers, ...options.headers },
      body: options.body,
      signal: options.signal,
    });
    if (!res.ok) throw new HonuaHttpError(res.status, res.statusText || `HTTP ${res.status}`, { url, method });
    return res;
  }
  const transport = CLIENT_TRANSPORTS.get(clientOrUrl as object) ?? createHttpTransport(clientOrUrl as HonuaOptions);
  return transport.request(path, options);
}

export async function sendClientJson<T = unknown>(
  clientOrUrl: ClientRequestInput,
  path: string,
  options: HttpRequestOptions & { readonly consume?: (response: Response) => Promise<T> } = {},
): Promise<T> {
  const { consume = (response: Response) => response.json(), ...request } = options;
  const init = { ...request, headers: { Accept: "application/json", ...request.headers } };
  if (typeof clientOrUrl === "string" || typeof (clientOrUrl as RequestClientLike).request === "function") {
    return consume(await sendClientRequest(clientOrUrl, path, init));
  }
  const transport = CLIENT_TRANSPORTS.get(clientOrUrl as object) ?? createHttpTransport(clientOrUrl as HonuaOptions);
  return transport.request<T>(path, init, consume);
}
