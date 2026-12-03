/**
 * Lightweight protobuf response content-type detector and decoder helper
 * shared by `HonuaClient` and the Esri PBF decoder.
 *
 * @module
 */

import { decodePbfQueryResponse } from "./pbf-decoder.js";

type DecodePbfQueryResponseFn = typeof decodePbfQueryResponse;

/**
 * Check whether a Response has a protobuf content type.
 */
export function isPbfResponse(response: Response): boolean {
  const ct = response.headers.get("content-type") ?? "";
  return ct.includes("application/x-protobuf") || ct.includes("application/protobuf");
}

/** Return the PBF decoder synchronously without triggering extra I/O. */
export function getCachedPbfDecoder(): DecodePbfQueryResponseFn | undefined {
  return decodePbfQueryResponse;
}

/** Return `decodePbfQueryResponse` from `./pbf-decoder.js`. */
export function loadPbfDecoder(): Promise<DecodePbfQueryResponseFn> {
  return Promise.resolve(decodePbfQueryResponse);
}
