/**
 * Read a user's GeoParquet file or URL into GeoJSON features for a
 * session-only layer, through the same DuckDB-WASM runtime as `geoparquetSource`.
 * A file's bytes are registered with the in-browser runtime only for the read
 * and released afterwards; nothing is uploaded.
 */

import { PROTOCOL_DEFAULT_CAPABILITIES } from "../contract/types.js";
import { GeoparquetRuntime, geoparquetSource } from "./index.js";

export interface GeoparquetSessionReadInput {
  readonly name: string;
  readonly bytes?: Uint8Array;
  readonly url?: string;
  /** Return at most this many features. */
  readonly limit: number;
  readonly signal?: AbortSignal;
}

export interface GeoparquetSessionFeatureCollection {
  readonly type: "FeatureCollection";
  readonly features: readonly {
    readonly type: "Feature";
    readonly geometry: { readonly type: string; readonly coordinates?: unknown } | null;
    readonly properties: Readonly<Record<string, unknown>>;
  }[];
}

/** Assign to `<honua-add-data>`'s `geoparquet` property. */
export interface GeoparquetSessionReader {
  read(input: GeoparquetSessionReadInput): Promise<GeoparquetSessionFeatureCollection>;
  /** Terminate the runtime when this reader created it. */
  dispose(): Promise<void>;
}

export interface GeoparquetSessionReaderOptions {
  /** Share an existing runtime; it is then not disposed by the reader. */
  readonly runtime?: GeoparquetRuntime;
}

let sessionReads = 0;

export function createGeoparquetSessionReader(options: GeoparquetSessionReaderOptions = {}): GeoparquetSessionReader {
  const runtime = options.runtime ?? new GeoparquetRuntime();
  return {
    async read({ name, bytes, url, limit, signal }) {
      sessionReads += 1;
      const registered = bytes ? await registerBytes(runtime, `session-${sessionReads}-${name}`, bytes) : undefined;
      const location = registered ?? url;
      if (!location) throw new TypeError("A GeoParquet session read needs bytes or a URL.");
      try {
        const source = geoparquetSource(
          {
            id: `session-geoparquet-${sessionReads}`,
            protocol: "geoparquet",
            locator: { url: location },
            capabilities: PROTOCOL_DEFAULT_CAPABILITIES.geoparquet,
          },
          { runtime },
        );
        const result = await source.query({
          includeGeometry: true,
          pagination: { limit },
          ...(signal ? { signal } : {}),
        });
        return {
          type: "FeatureCollection",
          features: result.features.map((feature) => ({
            type: "Feature",
            geometry: (feature.geometry ?? null) as GeoparquetSessionFeatureCollection["features"][number]["geometry"],
            properties: feature.attributes,
          })),
        };
      } finally {
        if (registered) await runtime.dropFile(registered);
      }
    },
    dispose: () => (options.runtime ? Promise.resolve() : runtime.dispose()),
  };
}

async function registerBytes(runtime: GeoparquetRuntime, name: string, bytes: Uint8Array): Promise<string> {
  const registeredName = name.replace(/[^A-Za-z0-9._-]/g, "_");
  await runtime.registerFileBuffer(registeredName, bytes);
  return registeredName;
}
