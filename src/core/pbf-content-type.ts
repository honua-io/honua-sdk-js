/**
 * Lightweight protobuf response content-type detector and lazy decoder loader
 * shared by `HonuaClient` and the Esri PBF decoder.
 *
 * @module
 */

type DecodePbfQueryResponseFn = typeof import("./pbf-decoder.js").decodePbfQueryResponse;

let cachedDecodePbf: DecodePbfQueryResponseFn | undefined;
let pbfDecoderPromise: Promise<DecodePbfQueryResponseFn> | undefined;

/**
 * Check whether a Response has a protobuf content type.
 */
export function isPbfResponse(response: Response): boolean {
  const ct = response.headers.get("content-type") ?? "";
  return ct.includes("application/x-protobuf") || ct.includes("application/protobuf");
}

/** Return the cached PBF decoder if already loaded without triggering I/O. */
export function getCachedPbfDecoder(): DecodePbfQueryResponseFn | undefined {
  return cachedDecodePbf;
}

/** Lazily load and cache `decodePbfQueryResponse` from `./pbf-decoder.js`. */
export function loadPbfDecoder(): Promise<DecodePbfQueryResponseFn> {
  if (cachedDecodePbf) return Promise.resolve(cachedDecodePbf);
  if (!pbfDecoderPromise) {
    pbfDecoderPromise = import("./pbf-decoder.js").then(
      (mod) => {
        cachedDecodePbf = mod.decodePbfQueryResponse;
        return mod.decodePbfQueryResponse;
      },
      (error) => {
        pbfDecoderPromise = undefined;
        throw error;
      },
    );
  }
  return pbfDecoderPromise;
}
