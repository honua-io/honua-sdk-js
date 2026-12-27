import { HonuaHttpError, HonuaValidationError } from "../errors.js";
import { type HttpTransport, clientTransport, trimSlashes, trimTrailingSlashes } from "../http.js";
import { readBytes } from "../server-reply.js";
import type { HonuaClient } from "../types.js";

export interface ZarrOpenOptions {
  readonly signal?: AbortSignal;
}

export interface ReadZarrChunkRequest extends ZarrOpenOptions {
  readonly arrayPath?: string;
  readonly coords: readonly number[];
  readonly format?: 2 | 3;
  readonly dimensionSeparator?: string;
  readonly chunkKeyPrefix?: string;
}

export interface ZarrArrayMetadata {
  readonly format: 2 | 3;
  readonly path: string;
  readonly shape: readonly number[];
  readonly chunks: readonly number[];
  readonly dataType: string;
  readonly fillValue?: unknown;
  readonly dimensionSeparator: string;
  readonly chunkKeyPrefix: string;
  readonly attributes?: Readonly<Record<string, unknown>>;
  readonly raw: unknown;
}

export interface ZarrStore {
  readonly url: string;
  readonly format: 2 | 3;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly arrays: Readonly<Record<string, ZarrArrayMetadata>>;
  /**
   * The stored bytes of one chunk, or null when the store leaves the chunk out because every value in it is the
   * array's `fillValue`. Storage can answer 403 for a missing file. That counts as left out once another chunk of the
   * array was read, while the store can still be read, and when the storage gives the same answer for a file that it
   * cannot have. Otherwise it is an error, because the caller may not be allowed to read the array.
   */
  readChunk(
    arrayPath: string,
    coords: readonly number[],
    options?: { readonly signal?: AbortSignal },
  ): Promise<Uint8Array | null>;
}

function parseV2Array(path: string, raw: Record<string, unknown>, attrs?: Record<string, unknown>): ZarrArrayMetadata {
  const shape = Array.isArray(raw.shape) ? raw.shape.map(Number) : [];
  const chunks = Array.isArray(raw.chunks) ? raw.chunks.map(Number) : [];
  return {
    format: 2,
    path,
    shape,
    chunks,
    dataType: String(raw.dtype ?? "<f4"),
    fillValue: raw.fill_value,
    dimensionSeparator: typeof raw.dimension_separator === "string" ? raw.dimension_separator : ".",
    chunkKeyPrefix: "",
    attributes: attrs,
    raw,
  };
}

function parseV3Array(path: string, raw: Record<string, unknown>): ZarrArrayMetadata {
  const shape = Array.isArray(raw.shape) ? raw.shape.map(Number) : [];
  const chunkGrid = raw.chunk_grid as { configuration?: { chunk_shape?: number[] } } | undefined;
  const chunks = Array.isArray(chunkGrid?.configuration?.chunk_shape)
    ? chunkGrid.configuration.chunk_shape.map(Number)
    : [];
  const encoding = raw.chunk_key_encoding as { name?: string; configuration?: { separator?: string } } | undefined;
  const sep = encoding?.configuration?.separator ?? (encoding?.name === "v2" ? "." : "/");
  const chunkKeyPrefix = encoding?.name === "v2" ? "" : `c${sep}`;
  return {
    format: 3,
    path,
    shape,
    chunks,
    dataType: String(raw.data_type ?? "float32"),
    fillValue: raw.fill_value,
    dimensionSeparator: sep,
    chunkKeyPrefix,
    attributes: raw.attributes as Record<string, unknown> | undefined,
    raw,
  };
}

/** How an opened asset reaches its store: the headers were set for that one asset. */
interface ZarrRequestOptions extends ZarrOpenOptions {
  readonly headers?: Readonly<Record<string, string>>;
}

const hasStatus = (error: unknown, status: number): boolean =>
  error instanceof HonuaHttpError && error.status === status;
const isMissing = (error: unknown): boolean => hasStatus(error, 404);

/** Object storage answers 403 for a file that does not exist to a caller who may not list the files. */
const mayBeMissing = (error: unknown): boolean => isMissing(error) || hasStatus(error, 403);

/** The address of a file in the store. The query of the store's address, such as a signature, belongs to each file. */
function fileUrl(storeUrl: string, path: string): string {
  const end = storeUrl.search(/[?#]|$/);
  return `${trimTrailingSlashes(storeUrl.slice(0, end))}/${path}${storeUrl.slice(end)}`;
}

async function fetchJsonOrNull(
  transport: HttpTransport,
  url: string,
  { headers, signal }: ZarrRequestOptions,
): Promise<Record<string, unknown> | null> {
  try {
    return await transport.json<Record<string, unknown>>(url, { headers, signal });
  } catch (error) {
    if (mayBeMissing(error)) return null;
    throw error;
  }
}

function buildChunkKey(coords: readonly number[], sep: string, prefix: string): string {
  if (coords.length === 0) return prefix ? prefix.slice(0, -sep.length) || "c" : "0";
  return `${prefix}${coords.join(sep)}`;
}

/** Fetch a single Zarr chunk by store address, array path and grid coordinates. A chunk that the store leaves out is a 404 error. */
export async function readZarrChunk(
  client: HonuaClient,
  storeUrl: string,
  request: ReadZarrChunkRequest,
): Promise<Uint8Array> {
  return fetchChunk(clientTransport(client), storeUrl, request);
}

async function fetchChunk(
  transport: HttpTransport,
  storeUrl: string,
  request: ReadZarrChunkRequest & ZarrRequestOptions,
): Promise<Uint8Array> {
  const cleanPath = trimSlashes(request.arrayPath ?? "");
  const format = request.format ?? 2;
  const sep = request.dimensionSeparator ?? (format === 3 ? "/" : ".");
  const prefix = request.chunkKeyPrefix ?? (format === 3 ? `c${sep}` : "");
  const key = buildChunkKey(request.coords, sep, prefix);
  const url = fileUrl(storeUrl, cleanPath ? `${cleanPath}/${key}` : key);
  const { headers, signal } = request;
  return transport.request(url, { headers, signal }, async (...reply) => new Uint8Array(await readBytes(...reply)));
}

/** Whether the array has a chunk at these coordinates of its grid. */
const hasChunk = ({ shape, chunks }: ZarrArrayMetadata, coords: readonly number[]): boolean =>
  coords.length === shape.length &&
  coords.every((at, axis) => Number.isInteger(at) && at >= 0 && at * chunks[axis] < shape[axis]);

function collectV3Arrays(v3: Record<string, unknown>): Record<string, ZarrArrayMetadata> {
  const arrays: Record<string, ZarrArrayMetadata> = Object.create(null);
  if (v3.node_type === "array") {
    arrays[""] = parseV3Array("", v3);
  } else if (v3.consolidated_metadata && typeof v3.consolidated_metadata === "object") {
    const meta = (v3.consolidated_metadata as { metadata?: Record<string, Record<string, unknown>> }).metadata ?? {};
    for (const [k, v] of Object.entries(meta)) {
      if (v?.node_type === "array") arrays[k] = parseV3Array(k, v);
    }
  }
  return arrays;
}

interface LoadedStore {
  readonly format: 2 | 3;
  /** The metadata file that the store has. */
  readonly file: string;
  readonly metadata: Record<string, unknown>;
  readonly arrays: Record<string, ZarrArrayMetadata>;
}

async function loadV2Store(
  transport: HttpTransport,
  base: string,
  options: ZarrRequestOptions,
): Promise<Pick<LoadedStore, "file" | "metadata" | "arrays">> {
  const arrays: Record<string, ZarrArrayMetadata> = Object.create(null);
  const consolidated = await fetchJsonOrNull(transport, fileUrl(base, ".zmetadata"), options);
  if (consolidated && typeof consolidated.metadata === "object" && consolidated.metadata !== null) {
    const entries = consolidated.metadata as Record<string, Record<string, unknown>>;
    for (const [key, val] of Object.entries(entries)) {
      if (key === ".zarray" || key.endsWith("/.zarray")) {
        const arrPath = key === ".zarray" ? "" : key.slice(0, -8);
        const attrKey = arrPath ? `${arrPath}/.zattrs` : ".zattrs";
        arrays[arrPath] = parseV2Array(arrPath, val, entries[attrKey]);
      }
    }
    return { file: ".zmetadata", metadata: consolidated, arrays };
  }
  const { headers, signal } = options;
  const single = await transport
    .json<Record<string, unknown>>(fileUrl(base, ".zarray"), { headers, signal })
    .catch((error: unknown) => {
      if (!isMissing(error)) throw error;
      const store = base.replace(/[?#].*$/, "");
      throw new HonuaValidationError(`No Zarr v3 (zarr.json) or v2 (.zmetadata / .zarray) found at ${store}`);
    });
  arrays[""] = parseV2Array("", single);
  return { file: ".zarray", metadata: single, arrays };
}

/** Open a Zarr v2 (`.zmetadata` / `.zarray`) or v3 (`zarr.json`) store over HTTP. */
export async function openZarrStore(
  client: HonuaClient,
  url: string,
  options: ZarrOpenOptions = {},
): Promise<ZarrStore> {
  return openZarrStoreOver(clientTransport(client), url, options);
}

/** The address of a store, also from that of one of its metadata files. */
function storeAddress(url: string): string {
  const address = url.trim();
  const end = address.search(/[?#]|$/);
  const path = trimTrailingSlashes(address.slice(0, end).replace(/\/(?:zarr\.json|\.zmetadata|\.zarray)$/i, ""));
  if (!path) throw new HonuaValidationError("Zarr store URL must not be empty");
  return path + address.slice(end);
}

/** A name that no store has. */
const ABSENT_FILE = ".honua-absent-file";

/**
 * Tells what a store means by status 403 for a chunk. It hides that the file is missing when it gives the same answer
 * for a file that it cannot have, while the caller may still read the metadata.
 */
function createRefusalCheck(transport: HttpTransport, base: string, metadataFile: string) {
  let hidesMissing = false;
  return async (request: ZarrRequestOptions): Promise<boolean> => {
    const statusOf = async (file: string): Promise<number | undefined> => {
      try {
        // A copy in the cache of the browser does not show that the store can still be read.
        return await transport.request(
          fileUrl(base, file),
          { ...request, cache: "no-store" },
          async ({ body, status }) => {
            await body?.cancel();
            return status;
          },
        );
      } catch (error) {
        if (error instanceof HonuaHttpError) return error.status;
        throw error;
      }
    };
    const refusesAbsent = hidesMissing || (await statusOf(ABSENT_FILE)) === 403;
    hidesMissing = refusesAbsent && (await statusOf(metadataFile)) === 200;
    return !hidesMissing;
  };
}

async function loadStore(transport: HttpTransport, base: string, options: ZarrRequestOptions): Promise<LoadedStore> {
  const v3 = await fetchJsonOrNull(transport, fileUrl(base, "zarr.json"), options);
  return v3 && Number(v3.zarr_format) === 3
    ? { format: 3, file: "zarr.json", metadata: v3, arrays: collectV3Arrays(v3) }
    : { format: 2, ...(await loadV2Store(transport, base, options)) };
}

/** How the files of the chunks of an array are named. */
function chunkNames(array: ZarrArrayMetadata | undefined, storeFormat: 2 | 3) {
  const format = array?.format ?? storeFormat;
  return {
    format,
    dimensionSeparator: array?.dimensionSeparator ?? (format === 3 ? "/" : "."),
    ...(array ? { chunkKeyPrefix: array.chunkKeyPrefix } : {}),
  };
}

export async function openZarrStoreOver(
  transport: HttpTransport,
  url: string,
  options: ZarrRequestOptions,
): Promise<ZarrStore> {
  const base = storeAddress(url);
  const loaded = await loadStore(transport, base, options);
  const isRefused = createRefusalCheck(transport, base, loaded.file);
  /** The arrays of which a chunk was read. */
  const readable = new Set<string>();

  return {
    url: base,
    format: loaded.format,
    metadata: loaded.metadata,
    arrays: loaded.arrays,
    async readChunk(arrayPath, coords, chunkOpts) {
      const clean = trimSlashes(arrayPath);
      const array = Object.hasOwn(loaded.arrays, clean) ? loaded.arrays[clean] : undefined;
      const requestOptions = { headers: options.headers, signal: chunkOpts?.signal ?? options.signal };
      try {
        const bytes = await fetchChunk(transport, base, {
          arrayPath: clean,
          coords,
          ...requestOptions,
          ...chunkNames(array ?? loaded.arrays[""], loaded.format),
        });
        readable.add(clean);
        return bytes;
      } catch (error) {
        const mayBeLeftOut = array && hasChunk(array, coords);
        if (mayBeLeftOut && isMissing(error)) return null;
        const mayBeHidden = mayBeLeftOut && readable.has(clean) && hasStatus(error, 403);
        if (mayBeHidden && !(await isRefused(requestOptions))) return null;
        throw error;
      }
    },
  };
}
