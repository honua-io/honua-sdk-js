import { HonuaHttpError, HonuaValidationError } from "../errors.js";
import { CLIENT_TRANSPORTS, createHttpTransport } from "../http.js";
import type { HonuaClient, HonuaOptions } from "../types.js";

export const GRPC_WEB_DATA_FLAG = 0x00;
export const GRPC_WEB_TRAILER_FLAG = 0x80;

export interface GrpcWebDecodedFrames {
  readonly messages: readonly Uint8Array[];
  readonly trailers: Readonly<Record<string, string>>;
}

export interface GrpcWebClientLike {
  readonly baseUrl?: string;
  readonly url?: string;
  request?(path: string, init?: RequestInit): Promise<Response>;
  readonly fetch?: typeof globalThis.fetch;
  readonly headers?: Readonly<Record<string, string>>;
}

export type GrpcWebClientInput = string | HonuaClient | HonuaOptions | GrpcWebClientLike;

export interface GrpcWebUnaryOptions {
  readonly headers?: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
}

export interface GrpcWebUnaryResult {
  readonly data: Uint8Array;
  readonly messages: readonly Uint8Array[];
  readonly trailers: Readonly<Record<string, string>>;
  readonly status: number;
}

/** Encode a single gRPC-Web binary frame (`1-byte flags + 4-byte BE length + payload`). */
export function encodeGrpcWebFrame(payload: Uint8Array, flags = GRPC_WEB_DATA_FLAG): Uint8Array {
  const out = new Uint8Array(5 + payload.byteLength);
  out[0] = flags & 0xff;
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  view.setUint32(1, payload.byteLength, false);
  out.set(payload, 5);
  return out;
}

/** Decode all data and trailer frames from a gRPC-Web binary response payload. */
export function decodeGrpcWebFrames(buffer: Uint8Array): GrpcWebDecodedFrames {
  const messages: Uint8Array[] = [];
  const trailers: Record<string, string> = {};
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const decoder = new TextDecoder();

  let offset = 0;
  while (offset < buffer.byteLength) {
    if (offset + 5 > buffer.byteLength) {
      throw new HonuaValidationError("Truncated gRPC-Web frame header");
    }
    const flags = buffer[offset];
    const length = view.getUint32(offset + 1, false);
    offset += 5;
    if (offset + length > buffer.byteLength) {
      throw new HonuaValidationError(`Truncated gRPC-Web frame body (expected ${length} bytes)`);
    }
    const body = buffer.slice(offset, offset + length);
    offset += length;

    if ((flags & GRPC_WEB_TRAILER_FLAG) !== 0) {
      const text = decoder.decode(body);
      for (const line of text.split(/\r?\n/)) {
        const colon = line.indexOf(":");
        if (colon <= 0) continue;
        const key = line.slice(0, colon).trim().toLowerCase();
        const val = line.slice(colon + 1).trim();
        if (key) trailers[key] = val;
      }
    } else {
      messages.push(body);
    }
  }

  return { messages, trailers };
}

/** Execute a unary gRPC-Web binary call (`application/grpc-web+proto`) using standard `fetch` + `Uint8Array`. */
export async function callGrpcWebUnary(
  clientOrUrl: GrpcWebClientInput,
  methodPath: string,
  requestBytes: Uint8Array,
  options: GrpcWebUnaryOptions = {},
): Promise<GrpcWebUnaryResult> {
  const cleanPath = methodPath.startsWith("/") ? methodPath : `/${methodPath}`;
  const framed = encodeGrpcWebFrame(requestBytes, GRPC_WEB_DATA_FLAG);
  const body = new Uint8Array(framed);
  const headers: Record<string, string> = {
    "Content-Type": "application/grpc-web+proto",
    Accept: "application/grpc-web+proto",
    "X-Grpc-Web": "1",
    ...options.headers,
  };

  let res: Response;
  if (typeof clientOrUrl === "string") {
    const url = `${clientOrUrl.replace(/\/+$/, "")}${cleanPath}`;
    res = await globalThis.fetch(url, { method: "POST", headers, body, signal: options.signal });
    if (!res.ok) throw new HonuaHttpError(res.status, res.statusText || `HTTP ${res.status}`, { url, method: "POST" });
  } else if (typeof (clientOrUrl as GrpcWebClientLike).request === "function") {
    const custom = clientOrUrl as GrpcWebClientLike;
    const base = (custom.baseUrl ?? custom.url ?? "").replace(/\/+$/, "");
    const url = base ? `${base}${cleanPath}` : cleanPath;
    res = await custom.request!(url, {
      method: "POST",
      headers: { ...custom.headers, ...headers },
      body,
      signal: options.signal,
    });
    if (!res.ok) throw new HonuaHttpError(res.status, res.statusText || `HTTP ${res.status}`, { url, method: "POST" });
  } else {
    const transport = CLIENT_TRANSPORTS.get(clientOrUrl as object) ?? createHttpTransport(clientOrUrl as HonuaOptions);
    res = await transport.request(cleanPath, { method: "POST", headers, body, signal: options.signal });
  }

  const rawBytes = new Uint8Array(await res.arrayBuffer());
  const decoded = decodeGrpcWebFrames(rawBytes);
  const statusStr = decoded.trailers["grpc-status"] ?? res.headers.get("grpc-status") ?? "0";
  const grpcStatus = Number.parseInt(statusStr, 10);
  if (Number.isFinite(grpcStatus) && grpcStatus !== 0) {
    const msg = decoded.trailers["grpc-message"] ?? res.headers.get("grpc-message") ?? `gRPC status ${grpcStatus}`;
    throw new HonuaHttpError(502, decodeURIComponent(msg), {
      code: `honua.grpc.${grpcStatus}`,
      url: res.url || cleanPath,
      method: "POST",
    });
  }

  return {
    data: decoded.messages[0] ?? new Uint8Array(0),
    messages: decoded.messages,
    trailers: decoded.trailers,
    status: 0,
  };
}
