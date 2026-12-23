import {
  CLIENT_TRANSPORTS,
  type HttpRequestOptions,
  type HttpTransport,
  createHttpTransport,
  createSingleAttemptTransport,
  trimTrailingSlashes,
} from "./http.js";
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

function clientTransport(client: ClientRequestInput): HttpTransport {
  if (typeof client === "string") return createSingleAttemptTransport({ baseUrl: client });
  const custom = client as RequestClientLike;
  if (typeof custom.request === "function") {
    return createSingleAttemptTransport({
      baseUrl: custom.baseUrl ?? custom.url,
      headers: custom.headers,
      fetch: async (url, init) => custom.request!(String(url), init),
    });
  }
  return CLIENT_TRANSPORTS.get(client as object) ?? createHttpTransport(client as HonuaOptions);
}

export async function sendClientRequest(
  client: ClientRequestInput,
  path: string,
  options: HttpRequestOptions = {},
): Promise<Response> {
  return clientTransport(client).request(path, options);
}

export async function sendClientJson<T = unknown>(
  client: ClientRequestInput,
  path: string,
  options: HttpRequestOptions & { readonly consume?: (response: Response) => Promise<T> } = {},
): Promise<T> {
  const { consume = (response: Response) => response.json(), ...request } = options;
  const headers = { Accept: "application/json", ...request.headers };
  return clientTransport(client).request<T>(path, { ...request, headers }, consume);
}
