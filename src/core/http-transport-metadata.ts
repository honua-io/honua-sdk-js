import {
  HONUA_DEFAULT_METADATA_STALE_IF_ERROR_MS,
  type HonuaMetadataRequestOptions,
  honuaCacheValidatorFromHeaders,
  honuaMetadataRequestHeaders,
  isHonuaCacheEntryFresh,
  normalizeHonuaMetadataRequestOptions,
  withHonuaCacheState,
  withoutHonuaCacheState,
} from "./cache-state.js";
import { GeoServicesEnvelopeFailure } from "./http-failure-recovery.js";
import {
  DEFAULT_METADATA_CACHE_MAX_ENTRIES,
  type MetadataCacheEntry,
  createMetadataCacheState,
  metadataRefreshErrorId,
  parseSuccessfulJsonBody,
  resolveRequestUrl,
} from "./http-transport-helpers.js";
import { toGeoServicesError } from "./request-pipeline.js";
import type { HonuaRequestContext } from "./types.js";

export type NormalizedMetadataOptions = ReturnType<typeof normalizeHonuaMetadataRequestOptions>;

export function metadataKeyFingerprint(cacheKey: string, maxResponseBytes: number | undefined): string {
  return `metadata:${cacheKey}${maxResponseBytes === undefined ? "" : `:max-response-bytes:${maxResponseBytes}`}`;
}

/** Bounded in-memory HTTP validator cache for metadata JSON endpoints. */
export class MetadataCacheStore {
  private readonly entries = new Map<string, MetadataCacheEntry>();

  public clear(keyPrefix?: string): void {
    if (!keyPrefix) {
      this.entries.clear();
      return;
    }
    const prefix = `metadata:${keyPrefix}`;
    for (const key of this.entries.keys()) {
      if (key.startsWith(prefix)) this.entries.delete(key);
    }
  }

  public lookupFresh<T>(
    keyFingerprint: string,
    options: NormalizedMetadataOptions,
  ): { readonly cached: MetadataCacheEntry<T> | undefined; readonly freshValue: T | undefined } {
    const cached = this.entries.get(keyFingerprint) as MetadataCacheEntry<T> | undefined;
    const bypass = options.cache === "bypass";
    const now = Date.now();
    if (bypass || options.refresh || !cached || !isHonuaCacheEntryFresh(cached.cachedAtMs, now, options.ttlMs)) {
      return { cached, freshValue: undefined };
    }
    return {
      cached,
      freshValue: withHonuaCacheState(
        cached.body,
        createMetadataCacheState(cached, "hit", {
          now,
          ttlMs: options.ttlMs,
          staleIfErrorMs: options.staleIfErrorMs,
        }),
      ),
    };
  }

  public async revalidateNotModified<T>(input: {
    readonly response: Response;
    readonly runAfter: () => Promise<void>;
    readonly cached: MetadataCacheEntry<T> | undefined;
    readonly keyFingerprint: string;
    readonly metadataOptions: NormalizedMetadataOptions;
  }): Promise<{ value: T } | undefined> {
    const { response, runAfter, cached, keyFingerprint, metadataOptions } = input;
    if (response.status !== 304 || !cached || metadataOptions.cache === "bypass") return undefined;
    await runAfter();
    const validator = honuaCacheValidatorFromHeaders(response.headers) ?? cached.validator;
    const updatedEntry: MetadataCacheEntry<T> = {
      ...cached,
      cachedAtMs: Date.now(),
      ...(validator ? { validator } : {}),
    };
    this.setEntry(keyFingerprint, updatedEntry);
    return {
      value: withHonuaCacheState(
        updatedEntry.body,
        createMetadataCacheState(updatedEntry, "refreshed", {
          now: Date.now(),
          ttlMs: metadataOptions.ttlMs,
          staleIfErrorMs: metadataOptions.staleIfErrorMs,
          revalidatedAt: new Date().toISOString(),
        }),
      ),
    };
  }

  public async storeResponse<T>(input: {
    readonly cloneForInterceptors: boolean;
    readonly response: Response;
    readonly runAfter: () => Promise<void>;
    readonly deadlineSignal: AbortSignal | undefined;
    readonly cached: MetadataCacheEntry<T> | undefined;
    readonly keyFingerprint: string;
    readonly metadataOptions: NormalizedMetadataOptions;
  }): Promise<T> {
    const { cloneForInterceptors, response, runAfter, deadlineSignal, cached, keyFingerprint, metadataOptions } = input;
    const body = await parseSuccessfulJsonBody(cloneForInterceptors ? response.clone() : response, {
      maxResponseBytes: metadataOptions.maxResponseBytes,
      signal: deadlineSignal,
    });
    const envelopeError = toGeoServicesError(response.status, body, response.headers);
    if (envelopeError) throw new GeoServicesEnvelopeFailure(envelopeError);
    await runAfter();
    const cleanBody = withoutHonuaCacheState(body) as T;
    const validator = honuaCacheValidatorFromHeaders(response.headers);
    const sourceUpdatedAt = response.headers.get("last-modified") ?? undefined;
    const entry: MetadataCacheEntry<T> = {
      body: cleanBody,
      cachedAtMs: Date.now(),
      keyFingerprint,
      ...(validator ? { validator } : {}),
      ...(sourceUpdatedAt ? { sourceUpdatedAt } : {}),
    };
    const bypass = metadataOptions.cache === "bypass";
    const status = bypass ? "bypass" : cached ? "refreshed" : "miss";
    if (!bypass) this.setEntry(keyFingerprint, entry);
    const meta = {
      now: Date.now(),
      ttlMs: metadataOptions.ttlMs,
      staleIfErrorMs: metadataOptions.staleIfErrorMs,
      ...(status === "refreshed" ? { revalidatedAt: new Date().toISOString() } : {}),
    };
    return withHonuaCacheState(cleanBody, createMetadataCacheState(entry, status, meta));
  }

  private setEntry<T>(key: string, entry: MetadataCacheEntry<T>): void {
    this.entries.set(key, entry);
    while (this.entries.size > DEFAULT_METADATA_CACHE_MAX_ENTRIES) {
      const oldest = [...this.entries.entries()].sort((a, b) => a[1].cachedAtMs - b[1].cachedAtMs)[0];
      if (!oldest) return;
      this.entries.delete(oldest[0]);
    }
  }
}

export async function buildMetadataRequestContext<T>(input: {
  readonly baseUrl: string;
  readonly path: string;
  readonly metadataOptions: NormalizedMetadataOptions;
  readonly cached: MetadataCacheEntry<T> | undefined;
  readonly composeHeaders: (...headersList: Array<HeadersInit | undefined>) => Promise<Record<string, string>>;
}): Promise<HonuaRequestContext> {
  const bypass = input.metadataOptions.cache === "bypass";
  return {
    url: resolveRequestUrl(input.baseUrl, input.path),
    path: input.path,
    method: "GET",
    init: {
      method: "GET",
      headers: await input.composeHeaders(
        honuaMetadataRequestHeaders({
          accept: "application/json",
          refresh: input.metadataOptions.refresh || Boolean(input.cached),
          bypass,
          validator: input.cached?.validator,
        }),
      ),
    },
  };
}

export function staleMetadataFallback<T>(
  cached: MetadataCacheEntry<T> | undefined,
  options: NormalizedMetadataOptions,
  error: unknown,
): T | undefined {
  if (!cached || options.cache === "bypass" || !options.staleIfError) return undefined;
  const staleIfErrorMs = options.staleIfErrorMs ?? HONUA_DEFAULT_METADATA_STALE_IF_ERROR_MS;
  if (Date.now() - cached.cachedAtMs > staleIfErrorMs) return undefined;
  return withHonuaCacheState(
    cached.body,
    createMetadataCacheState(cached, "stale", {
      now: Date.now(),
      ttlMs: options.ttlMs,
      staleIfErrorMs: options.staleIfErrorMs,
      refreshErrorId: metadataRefreshErrorId(error),
    }),
  );
}

export { normalizeHonuaMetadataRequestOptions, type HonuaMetadataRequestOptions };
