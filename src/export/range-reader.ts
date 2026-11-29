import { HonuaAbortError } from "../core/errors.js";
import { cancelBody, parseContentRange } from "../core/http-range.js";
import { ResponseBodyLimitError, readBoundedResponseBytes } from "../core/response-body.js";
import { HonuaPublicationError } from "./errors.js";

/** Reads up to 64 KiB (footers and bloom filters among them) are kept for later lookups, first come, up to 1 MiB. */
const CACHED_READ_BYTES = 64 * 1024;
const CACHE_LIMIT_BYTES = 1024 * 1024;

/** A byte-addressable view of a remote artifact, as a Parquet reader expects it. */
export interface RangeFile {
  readonly byteLength: number;
  slice(start: number, end?: number): Promise<ArrayBuffer>;
}

/** One byte range fetched from the artifact; `end` is exclusive. */
export interface PublicationRangeRead {
  readonly start: number;
  readonly end: number;
  readonly bytes: number;
}

/** Observes each range a view fetches from the network; reads served from memory are not fetches. */
export interface RangeMeter {
  record(range: PublicationRangeRead): void;
}

/** Collects the ranges one query fetched, reporting each to an optional progress callback as it arrives. */
export class PublicationReadMeter implements RangeMeter {
  readonly #ranges: PublicationRangeRead[] = [];
  readonly #onRange: ((range: PublicationRangeRead) => void) | undefined;
  #bytes = 0;

  public constructor(onRange?: (range: PublicationRangeRead) => void) {
    this.#onRange = onRange;
  }

  public get bytes(): number {
    return this.#bytes;
  }

  public get ranges(): readonly PublicationRangeRead[] {
    return Object.freeze([...this.#ranges]);
  }

  /** A failing progress callback never fails the read it observes or the queries sharing it. */
  public record(range: PublicationRangeRead): void {
    this.#ranges.push(Object.freeze({ ...range }));
    this.#bytes += range.bytes;
    try {
      this.#onRange?.(range);
    } catch {
      // Progress is advisory; the range is already counted.
    }
  }
}

export interface ArtifactRangeReader {
  readonly url: string;
  readonly byteLength: number;
  /** A view whose reads stop when `signal` aborts; each range it fetches is recorded on `meter`. */
  view(signal?: AbortSignal, meter?: RangeMeter): RangeFile;
}

export function megabytes(bytes: number): string {
  return (bytes / 2 ** 20).toFixed(1);
}

/** A host that answers a range request with the whole file would make every read a full download. */
export function rangeNotServedError(url: string, byteLength: number): HonuaPublicationError {
  return new HonuaPublicationError(
    "query-budget-exceeded",
    `The host of ${url} does not serve byte ranges, so reading it in the browser would download the whole ${megabytes(byteLength)} MB file.`,
    { detail: { url, reason: "range-not-served", fileBytes: byteLength } },
  );
}

export function isRangeNotServed(error: unknown): error is HonuaPublicationError {
  return error instanceof HonuaPublicationError && error.detail?.reason === "range-not-served";
}

function sizeMismatchError(url: string, byteLength: number, detail: Record<string, unknown>): HonuaPublicationError {
  return new HonuaPublicationError(
    "artifact-mismatch",
    `${url} does not hold the ${byteLength}-byte artifact the descriptor names.`,
    { detail: { url, expectedBytes: byteLength, ...detail } },
  );
}

interface RangeRequest {
  readonly start: number;
  readonly end: number;
  readonly signal: AbortSignal | undefined;
}

interface ArtifactRangeSource {
  readonly url: string;
  readonly byteLength: number;
  readonly fetchImpl: typeof fetch;
}

async function checkedResponse(
  { url, byteLength, fetchImpl }: ArtifactRangeSource,
  { start, end, signal }: RangeRequest,
): Promise<Response> {
  const response = await fetchImpl(url, {
    headers: { range: `bytes=${start}-${end - 1}` },
    ...(signal ? { signal } : {}),
  });
  const wholeFile = start === 0 && end === byteLength;
  if (response.status === 206 || (response.status === 200 && wholeFile)) return response;
  await cancelBody(response);
  if (response.status === 200) throw rangeNotServedError(url, byteLength);
  if (response.status === 416) throw sizeMismatchError(url, byteLength, { status: 416, requested: [start, end] });
  throw new HonuaPublicationError(
    "artifact-unavailable",
    `${url} could not be read: the host answered HTTP ${response.status}.`,
    { detail: { url, status: response.status } },
  );
}

async function readRangeBody(
  response: Response,
  { url, byteLength }: Pick<ArtifactRangeSource, "url" | "byteLength">,
  { start, end, signal }: RangeRequest,
): Promise<ArrayBuffer> {
  const expected = end - start;
  try {
    const body = await readBoundedResponseBytes(response, expected, signal);
    if (body.byteLength !== expected) throw sizeMismatchError(url, byteLength, { receivedBytes: body.byteLength });
    return body.buffer;
  } catch (error) {
    if (error instanceof ResponseBodyLimitError) {
      throw sizeMismatchError(url, byteLength, { receivedBytes: error.receivedBytes });
    }
    throw error;
  }
}

/**
 * Reads a published artifact by HTTP range requests only. A response that is
 * not a 206 whose `Content-Range` names exactly the requested bytes of a file
 * of the descriptor's size is refused before its body is read, so a host
 * without range support never costs a full download. A file small enough to
 * be requested whole may also come back as a 200.
 */
export function artifactRangeReader(url: string, byteLength: number, fetchImpl: typeof fetch): ArtifactRangeReader {
  const cache = new Map<string, ArrayBuffer>();
  let cachedBytes = 0;

  async function read(request: RangeRequest): Promise<ArrayBuffer> {
    if (request.signal?.aborted) throw new HonuaAbortError();
    const response = await checkedResponse({ url, byteLength, fetchImpl }, request);
    const expected = request.end - request.start;
    const range = parseContentRange(response.headers.get("content-range"));
    const announced = Number(response.headers.get("content-length") ?? expected);
    const rangeMatches =
      response.status === 200 ||
      (range !== undefined &&
        range.start === request.start &&
        range.end === request.end - 1 &&
        range.total === byteLength);
    if (!rangeMatches || announced !== expected) {
      await cancelBody(response);
      throw sizeMismatchError(url, byteLength, { contentRange: range ?? null, contentLength: announced });
    }
    return readRangeBody(response, { url, byteLength }, request);
  }

  function remember(key: string, body: ArrayBuffer): void {
    if (body.byteLength > CACHED_READ_BYTES || cachedBytes + body.byteLength > CACHE_LIMIT_BYTES) return;
    cache.set(key, body);
    cachedBytes += body.byteLength;
  }

  return Object.freeze({
    url,
    byteLength,
    view(signal?: AbortSignal, meter?: RangeMeter): RangeFile {
      return {
        byteLength,
        async slice(start: number, end = byteLength) {
          if (signal?.aborted) throw new HonuaAbortError();
          const key = `${start}-${end}`;
          const cached = cache.get(key);
          if (cached) return cached;
          const body = await read({ start, end, signal });
          remember(key, body);
          meter?.record({ start, end, bytes: body.byteLength });
          return body;
        },
      };
    },
  });
}
