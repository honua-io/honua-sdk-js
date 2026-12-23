import type { FlatGeobufOptions } from "./cloud-native/types.js";
import { HonuaValidationError } from "./errors.js";
import { createMemorySource, createRemoteFeatureSource } from "./feature-source.js";
import type { HttpTransport } from "./http.js";
import { resolveLayer } from "./layer.js";
import type { HonuaSource, OpenOptions, SourceLocator, SourceProtocol } from "./types.js";

const PROTOCOLS = new Set(
  "grpc ogc wfs odata geoservices geoparquet flatgeobuf pmtiles cog stac geojson memory".split(" "),
);

export function detectProtocol(url: string, override?: SourceProtocol): Exclude<SourceProtocol, "auto"> {
  if (override && override !== "auto") {
    if (PROTOCOLS.has(override)) return override;
    throw new HonuaValidationError(`Unknown protocol "${override}"`);
  }
  const clean = url.split(/[?#]/)[0].toLowerCase();
  if (clean.endsWith(".parquet") || clean.endsWith(".geoparquet")) return "geoparquet";
  if (clean.endsWith(".fgb")) return "flatgeobuf";
  if (clean.endsWith(".pmtiles")) return "pmtiles";
  if (clean.endsWith(".tif") || clean.endsWith(".tiff") || clean.endsWith(".cog")) return "cog";
  if (/\/stac\b|catalog\.json$/i.test(clean)) return "stac";
  if (clean.endsWith(".geojson") || clean.endsWith(".json")) return "geojson";
  if (/\/odata\b/i.test(clean)) return "odata";
  if (/\/wfs\b/i.test(clean) || /[?&]service=wfs\b/i.test(url)) return "wfs";
  if (/\/collections\//i.test(clean)) return "ogc";
  if (/\/featureserver\/\d+/i.test(clean) || /\/mapserver\/\d+/i.test(clean)) return "geoservices";
  throw new HonuaValidationError(
    `Cannot tell what "${clean}" is. Expected the address of a layer, a collection or a data file, or a "protocol"`,
  );
}

function resolveSourceLocator(
  locator: string | Exclude<SourceLocator, { readonly features: unknown }>,
  transport: HttpTransport,
  options: OpenOptions,
): { readonly url: string; readonly protocol: Exclude<SourceProtocol, "auto">; readonly mergedOptions: OpenOptions } {
  let url: string;
  let explicitProtocol: SourceProtocol | undefined = options.protocol;
  let explicitId = options.id;
  let merged: OpenOptions = options;

  if (typeof locator === "string") {
    url = locator.trim();
    if (!url) throw new HonuaValidationError("Source URL must not be empty");
  } else if ("service" in locator) {
    const layer = resolveLayer(locator, transport, explicitProtocol);
    url = layer.url;
    explicitProtocol = layer.protocol;
    explicitId = locator.id ?? explicitId ?? layer.id;
  } else {
    url = locator.url.trim();
    explicitProtocol = locator.protocol ?? explicitProtocol;
    explicitId = locator.id ?? explicitId;
    merged = {
      ...options,
      objectIdField: locator.objectIdField ?? options.objectIdField,
      typeName: locator.typeName ?? options.typeName,
      namespaceUri: locator.namespaceUri ?? options.namespaceUri,
      geometryProperty: locator.geometryProperty ?? options.geometryProperty,
    };
  }

  const protocol = detectProtocol(url, explicitProtocol);
  return { url, protocol, mergedOptions: { ...merged, id: explicitId, protocol } };
}

export async function openSource<P extends Record<string, unknown> = Record<string, unknown>>(
  locator: string | SourceLocator,
  transport: HttpTransport,
  options: OpenOptions = {},
): Promise<HonuaSource<P>> {
  if (typeof locator === "object" && "features" in locator) {
    return createMemorySource<P>(locator, transport);
  }
  const { url, protocol, mergedOptions } = resolveSourceLocator(locator, transport, options);

  switch (protocol) {
    case "geoparquet": {
      const { createGeoParquetSource } = await import("./geoparquet.js");
      return createGeoParquetSource<P>(url, transport, mergedOptions);
    }
    case "flatgeobuf": {
      const { createFlatGeobufSource } = await import("./cloud-native/flatgeobuf.js");
      return createFlatGeobufSource<P>(url, transport, mergedOptions as FlatGeobufOptions);
    }
    case "pmtiles": {
      const { createPMTilesSource } = await import("./pmtiles.js");
      return createPMTilesSource<P>(url, transport, mergedOptions);
    }
    case "cog": {
      const { createCogSource } = await import("./cog-source.js");
      return createCogSource(url, transport, mergedOptions) as HonuaSource<P>;
    }
    case "memory":
      throw new HonuaValidationError("Memory sources require a features array or FeatureCollection");
    default:
      return createRemoteFeatureSource<P>(url, transport, { ...mergedOptions, protocol });
  }
}
