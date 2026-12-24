import { HonuaValidationError } from "../errors.js";
import type { HttpTransport } from "../http.js";
import { type RequestContext, explainReply, parseBody, readGrpcStatus, readReplyBytes } from "../server-reply.js";

export const GRPC_WEB_DATA_FLAG = 0x00;
export const GRPC_WEB_TRAILER_FLAG = 0x80;
/** Compressed frames count too, although they cannot be read. Text never starts with these bytes. */
const startsFrame = (flags: number) => (flags & 0x7e) === 0;
const FRAME_FLAGS: ReadonlySet<number> = new Set([GRPC_WEB_DATA_FLAG, GRPC_WEB_TRAILER_FLAG]);

export interface GrpcWebDecodedFrames {
  readonly messages: readonly Uint8Array[];
  readonly trailers: Readonly<Record<string, string>>;
}

export interface GrpcWebUnaryOptions {
  readonly data?: Uint8Array;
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
    if (!FRAME_FLAGS.has(flags)) throw new HonuaValidationError("Unsupported gRPC-Web frame flags");
    const length = view.getUint32(offset + 1, false);
    offset += 5;
    if (offset + length > buffer.byteLength) {
      throw new HonuaValidationError(`Truncated gRPC-Web frame body (expected ${length} bytes)`);
    }
    const body = buffer.slice(offset, offset + length);
    offset += length;

    if ((flags & GRPC_WEB_TRAILER_FLAG) !== 0) {
      if (offset !== buffer.byteLength) throw new HonuaValidationError("Unexpected frame after gRPC-Web trailers");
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

async function assertGrpcStatus(decoded: GrpcWebDecodedFrames, res: Response, request: RequestContext) {
  const statusStr = decoded.trailers["grpc-status"] ?? res.headers.get("grpc-status");
  if (!statusStr || !/^\d+$/.test(statusStr)) throw new HonuaValidationError("Missing or malformed grpc-status");
  const grpcStatus = Number.parseInt(statusStr, 10);
  if (grpcStatus === 0) return;
  const message = decoded.trailers["grpc-message"] ?? res.headers.get("grpc-message") ?? "";
  throw await readGrpcStatus(grpcStatus, message, request);
}

interface UnaryRequest {
  readonly data: Uint8Array;
  readonly headers?: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
  /** Extra attempts, for a method that only reads. */
  readonly retries?: number;
}

export function sendUnary(transport: HttpTransport, url: string, request: UnaryRequest): Promise<GrpcWebUnaryResult> {
  const headers = {
    "Content-Type": "application/grpc-web+proto",
    Accept: "application/grpc-web+proto",
    "X-Grpc-Web": "1",
    ...request.headers,
  };
  const body = new Uint8Array(encodeGrpcWebFrame(request.data));
  return transport.request(
    url,
    { method: "POST", headers, body, signal: request.signal, retries: request.retries },
    async (response, context) => {
      const bytes = new Uint8Array(await readReplyBytes(response, context));
      // A proxy may answer with its own error page or object.
      if (bytes.length && !startsFrame(bytes[0]))
        throw await explainReply({ status: 200, body: parseBody(new TextDecoder().decode(bytes)) }, context);
      const decoded = decodeGrpcWebFrames(bytes);
      await assertGrpcStatus(decoded, response, context);
      return { data: decoded.messages[0] ?? new Uint8Array(0), ...decoded, status: 0 };
    },
  );
}
