import { trimSlashes } from "../client-request.js";
import { HonuaHttpError, HonuaValidationError } from "../errors.js";
import { trimTrailingSlashes } from "../http.js";

export interface ZarrOpenOptions {
  readonly fetch?: typeof globalThis.fetch;
  readonly headers?: Readonly<Record<string, string>>;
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
  readChunk(
    arrayPath: string,
    coords: readonly number[],
    options?: { readonly signal?: AbortSignal; readonly headers?: Readonly<Record<string, string>> },
  ): Promise<Uint8Array>;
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

async function fetchJsonOrNull(
  fetchImpl: typeof globalThis.fetch,
  url: string,
  options: ZarrOpenOptions,
): Promise<Record<string, unknown> | null> {
  const res = await fetchImpl(url, {
    headers: { Accept: "application/json", ...options.headers },
    signal: options.signal,
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new HonuaHttpError(res.status, res.statusText || `HTTP ${res.status}`, { url, method: "GET" });
  return (await res.json()) as Record<string, unknown>;
}

function buildChunkKey(coords: readonly number[], sep: string, prefix: string): string {
  if (coords.length === 0) return prefix ? prefix.slice(0, -sep.length) || "c" : "0";
  return `${prefix}${coords.join(sep)}`;
}

/** Fetch a single Zarr chunk binary buffer by array path and grid coordinates. */
export async function readZarrChunk(
  storeOrUrl: ZarrStore | string,
  request: ReadZarrChunkRequest,
): Promise<Uint8Array> {
  const arrayPath = request.arrayPath ?? "";
  if (typeof storeOrUrl !== "string") {
    return storeOrUrl.readChunk(arrayPath, request.coords, {
      headers: request.headers,
      signal: request.signal,
    });
  }
  const fetchImpl = request.fetch ?? globalThis.fetch.bind(globalThis);
  const base = trimTrailingSlashes(storeOrUrl);
  const cleanPath = trimSlashes(arrayPath);
  const format = request.format ?? 2;
  const sep = request.dimensionSeparator ?? (format === 3 ? "/" : ".");
  const prefix = request.chunkKeyPrefix ?? (format === 3 ? `c${sep}` : "");
  const key = buildChunkKey(request.coords, sep, prefix);
  const url = cleanPath ? `${base}/${cleanPath}/${key}` : `${base}/${key}`;
  const res = await fetchImpl(url, { headers: request.headers, signal: request.signal });
  if (!res.ok) throw new HonuaHttpError(res.status, res.statusText || `HTTP ${res.status}`, { url, method: "GET" });
  return new Uint8Array(await res.arrayBuffer());
}

function collectV3Arrays(v3: Record<string, unknown>): Record<string, ZarrArrayMetadata> {
  const arrays: Record<string, ZarrArrayMetadata> = {};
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

async function loadV2Store(
  fetchImpl: typeof globalThis.fetch,
  base: string,
  options: ZarrOpenOptions,
): Promise<{ metadata: Record<string, unknown>; arrays: Record<string, ZarrArrayMetadata> }> {
  const arrays: Record<string, ZarrArrayMetadata> = {};
  const consolidated = await fetchJsonOrNull(fetchImpl, `${base}/.zmetadata`, options);
  if (consolidated && typeof consolidated.metadata === "object" && consolidated.metadata !== null) {
    const entries = consolidated.metadata as Record<string, Record<string, unknown>>;
    for (const [key, val] of Object.entries(entries)) {
      if (key === ".zarray" || key.endsWith("/.zarray")) {
        const arrPath = key === ".zarray" ? "" : key.slice(0, -8);
        const attrKey = arrPath ? `${arrPath}/.zattrs` : ".zattrs";
        arrays[arrPath] = parseV2Array(arrPath, val, entries[attrKey]);
      }
    }
    return { metadata: consolidated, arrays };
  }
  const single = await fetchJsonOrNull(fetchImpl, `${base}/.zarray`, options);
  if (!single) throw new HonuaValidationError(`No Zarr v3 (zarr.json) or v2 (.zmetadata / .zarray) found at ${base}`);
  arrays[""] = parseV2Array("", single);
  return { metadata: single, arrays };
}

/** Open a Zarr v2 (`.zmetadata` / `.zarray`) or v3 (`zarr.json`) store over HTTP. */
export async function openZarrStore(url: string, options: ZarrOpenOptions = {}): Promise<ZarrStore> {
  const base = trimTrailingSlashes(url.trim().replace(/\/(?:zarr\.json|\.zmetadata|\.zarray)$/i, ""));
  if (!base) throw new HonuaValidationError("Zarr store URL must not be empty");
  const fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);

  const v3 = await fetchJsonOrNull(fetchImpl, `${base}/zarr.json`, options);
  const loaded =
    v3 && Number(v3.zarr_format) === 3
      ? { format: 3 as const, metadata: v3, arrays: collectV3Arrays(v3) }
      : { format: 2 as const, ...(await loadV2Store(fetchImpl, base, options)) };

  return {
    url: base,
    format: loaded.format,
    metadata: loaded.metadata,
    arrays: loaded.arrays,
    async readChunk(arrayPath, coords, chunkOpts) {
      const clean = trimSlashes(arrayPath);
      const meta = loaded.arrays[clean] ?? loaded.arrays[""];
      const fmt = meta?.format ?? loaded.format;
      return readZarrChunk(base, {
        arrayPath: clean,
        coords,
        fetch: fetchImpl,
        headers: { ...options.headers, ...chunkOpts?.headers },
        signal: chunkOpts?.signal ?? options.signal,
        format: fmt,
        dimensionSeparator: meta?.dimensionSeparator ?? (fmt === 3 ? "/" : "."),
        ...(meta ? { chunkKeyPrefix: meta.chunkKeyPrefix } : {}),
      });
    },
  };
}
