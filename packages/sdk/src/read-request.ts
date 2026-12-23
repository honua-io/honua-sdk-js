import type { HttpRequestOptions } from "./http.js";
import type { RequestContext } from "./server-reply.js";
import type { SourceProtocol } from "./types.js";

/** Servers and proxies commonly refuse a longer address. */
const MAX_ADDRESS_LENGTH = 2_000;

type Payload = Record<string, unknown>;
export interface ReadRequest {
  readonly url: string;
  readonly options: Pick<HttpRequestOptions, "method" | "headers" | "body">;
  /** Takes the reply out of the envelope that a request in the body can bring. */
  readonly unwrap?: (payload: Payload, request: RequestContext) => Promise<Payload>;
}

/** A read of this address, with its parameters in the body when they are long and the protocol has a way to do so. */
export async function readRequest(address: string, protocol: SourceProtocol): Promise<ReadRequest> {
  const isLong = address.length > MAX_ADDRESS_LENGTH;
  const inBody = isLong ? (await import("./long-read.js")).longRead(address, protocol) : undefined;
  return inBody ?? { url: address, options: {} };
}
