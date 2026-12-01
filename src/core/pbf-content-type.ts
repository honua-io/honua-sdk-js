/**
 * Lightweight protobuf response content-type detector shared by `HonuaClient`
 * and the lazily loaded Esri PBF decoder.
 *
 * @module
 */

/**
 * Check whether a Response has a protobuf content type.
 */
export function isPbfResponse(response: Response): boolean {
  const ct = response.headers.get("content-type") ?? "";
  return ct.includes("application/x-protobuf") || ct.includes("application/protobuf");
}
