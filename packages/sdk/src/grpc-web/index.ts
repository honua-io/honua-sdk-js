/**
 * Unary gRPC-Web calls and their binary frames.
 * @packageDocumentation
 */

import { clientTransport } from "../http.js";
import type { HonuaClient } from "../types.js";
import { type GrpcWebUnaryOptions, type GrpcWebUnaryResult, sendUnary } from "./unary.js";

export {
  GRPC_WEB_DATA_FLAG,
  GRPC_WEB_TRAILER_FLAG,
  decodeGrpcWebFrames,
  encodeGrpcWebFrame,
} from "./unary.js";
export type { GrpcWebDecodedFrames, GrpcWebUnaryOptions, GrpcWebUnaryResult } from "./unary.js";

/** Execute a unary gRPC-Web binary call (`application/grpc-web+proto`) on the client's server. */
export async function callGrpcWebUnary(
  client: HonuaClient,
  methodPath: string,
  request: Uint8Array | (GrpcWebUnaryOptions & { readonly data: Uint8Array }),
): Promise<GrpcWebUnaryResult> {
  const { data, signal } = request instanceof Uint8Array ? { data: request } : request;
  const path = methodPath.startsWith("/") ? methodPath : `/${methodPath}`;
  return sendUnary(clientTransport(client), path, { data, signal });
}
