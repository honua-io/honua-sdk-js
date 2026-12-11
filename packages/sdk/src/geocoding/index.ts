import type { BBox } from "geojson";
import { createHttpTransport } from "../http.js";
import type { HonuaOptions } from "../types.js";

export interface GeocodeResult {
  readonly label: string;
  readonly coordinates: readonly [number, number];
  readonly bbox?: BBox;
  readonly score?: number;
}

export interface HonuaGeocoder {
  forward(
    query: string,
    options?: { readonly limit?: number; readonly signal?: AbortSignal },
  ): Promise<readonly GeocodeResult[]>;
  reverse(
    coordinates: readonly [number, number],
    options?: { readonly signal?: AbortSignal },
  ): Promise<GeocodeResult | null>;
}

export function createGeocoder(options: HonuaOptions): HonuaGeocoder {
  const transport = createHttpTransport(options);

  return {
    async forward(query, opts) {
      const params = new URLSearchParams({ q: query });
      if (opts?.limit !== undefined) params.set("limit", String(opts.limit));
      const payload = await transport.json<{ results?: GeocodeResult[] }>(`/api/v1/geocode?${params.toString()}`, {
        signal: opts?.signal,
      });
      return Array.isArray(payload.results) ? payload.results : [];
    },

    async reverse([lng, lat], opts) {
      const payload = await transport.json<{ result?: GeocodeResult | null }>(
        `/api/v1/geocode/reverse?lng=${encodeURIComponent(String(lng))}&lat=${encodeURIComponent(String(lat))}`,
        { signal: opts?.signal },
      );
      return payload.result ?? null;
    },
  };
}
