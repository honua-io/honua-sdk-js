import { HonuaHttpError, HonuaValidationError } from "./errors.js";
import type { SourceAccess } from "./http.js";
import { readBytes } from "./server-reply.js";

/** Read from the start of a file before anything about it is known. */
const HEAD_BYTES = 16_384;
/** Two parts of a file that are closer than this are cheaper to read together. */
const NEARBY_BYTES = 16_384;
const PARALLEL_READS = 6;

export interface ByteSpan {
  readonly start: number;
  /** The end of the file when it is left out. */
  readonly end?: number;
}

/** A file on a server that is read in parts, or whole when the server does not serve parts. */
export interface RemoteBytes {
  /** The start of the file, and all of it when `isWhole`. */
  readonly head: Uint8Array;
  readonly isWhole: boolean;
  read(span: ByteSpan): Promise<Uint8Array>;
  readAll(): Promise<Uint8Array>;
}

export interface RemoteFile extends SourceAccess {
  readonly url: string;
  readonly signal?: AbortSignal;
}

function readPart({ url, transport, headers, signal }: RemoteFile, { start, end }: ByteSpan) {
  const range = `bytes=${start}-${end === undefined ? "" : end - 1}`;
  return transport.request(url, { headers: { ...headers, Range: range }, signal }, async (response, request) => {
    const isPart = response.status === 206;
    const [, first, size] = /^bytes (\d+)-\d+\/(\d+|\*)$/.exec(response.headers.get("content-range") ?? "") ?? [];
    if (isPart && first !== undefined && Number(first) !== start)
      throw new HonuaValidationError(`The server sent a part from ${first}, not from ${start}`);
    return { isPart, size: Number(size), bytes: new Uint8Array(await readBytes(response, request)) };
  });
}

const PAST_THE_END = 416;

/** The part that starts at a place, or undefined when the file ends before it. */
async function readPartIfAny(file: RemoteFile, span: ByteSpan) {
  try {
    return await readPart(file, span);
  } catch (error) {
    if (error instanceof HonuaHttpError && error.status === PAST_THE_END) return undefined;
    throw error;
  }
}

/** Read on when the server sends less at a time. Without an end, only the server can tell where the file stops. */
async function readUntil(file: RemoteFile, { start, end }: ByteSpan): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let at = start;
  while (end === undefined || at < end) {
    const part =
      end === undefined ? await readPartIfAny(file, { start: at }) : await readPart(file, { start: at, end });
    if (!part) break;
    if (!part.isPart) return part.bytes.subarray(start, end);
    if (!part.bytes.length || (end !== undefined && at + part.bytes.length > end))
      throw new HonuaValidationError(`The server sent ${part.bytes.length} bytes for a part from ${at} to ${end}`);
    parts.push(part.bytes);
    at += part.bytes.length;
  }
  return parts.length === 1 ? parts[0] : joinBytes(parts);
}

export async function openRemoteBytes(file: RemoteFile): Promise<RemoteBytes> {
  const { bytes: head, isPart, size } = await readPart(file, { start: 0, end: HEAD_BYTES });
  const isWhole = !isPart || head.length >= size;
  const fileEnd = Number.isNaN(size) ? undefined : size;
  const read = async ({ start, end = fileEnd }: ByteSpan) =>
    isWhole || (end !== undefined && end <= head.length) ? head.subarray(start, end) : readUntil(file, { start, end });
  return {
    head,
    isWhole,
    read,
    readAll: async () => (isWhole ? head : joinBytes([head, await read({ start: head.length })])),
  };
}

export function joinBytes(parts: readonly Uint8Array[]): Uint8Array {
  const joined = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.length;
  }
  return joined;
}

interface SpanGroup {
  start: number;
  end: number;
  readonly members: number[];
}

function groupNearby(spans: readonly ByteSpan[]): SpanGroup[] {
  const groups: SpanGroup[] = [];
  const inOrder = spans.map((_, index) => index).sort((a, b) => spans[a].start - spans[b].start);
  for (const index of inOrder) {
    const { start, end = Number.POSITIVE_INFINITY } = spans[index];
    const last = groups.at(-1);
    if (last && start - last.end <= NEARBY_BYTES) {
      last.end = Math.max(last.end, end);
      last.members.push(index);
    } else groups.push({ start, end, members: [index] });
  }
  return groups;
}

/** Read several parts of a file, with one request for those that are close together. */
export async function readSpans(file: RemoteBytes, spans: readonly ByteSpan[]): Promise<Uint8Array[]> {
  const parts: Uint8Array[] = new Array(spans.length);
  const groups = groupNearby(spans);
  const readGroup = async ({ start, end, members }: SpanGroup) => {
    const bytes = await file.read({ start, end: Number.isFinite(end) ? end : undefined });
    for (const index of members) {
      const span = spans[index];
      parts[index] = bytes.subarray(span.start - start, span.end === undefined ? undefined : span.end - start);
    }
  };
  for (let next = 0; next < groups.length; next += PARALLEL_READS)
    await Promise.all(groups.slice(next, next + PARALLEL_READS).map(readGroup));
  return parts;
}
