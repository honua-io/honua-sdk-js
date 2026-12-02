/**
 * Built-in lazy protocol discovery loaders for `connect()` (issue #1410).
 *
 * Every built-in protocol uses the same {@link ConnectProtocolLoader} contract
 * as caller-registered third-party protocols and dynamically imports its
 * discovery adapter only when invoked.
 *
 * @module
 */

import { HONUA_CONNECT_DISCOVERY_SNAPSHOT_VERSION } from "./connect-constants.js";
import { awaitAbortable } from "./connect-endpoint.js";
import type { ConnectTarget } from "./connect-geoservices.js";
import type { ConnectProtocolLoader, ConnectProtocolLoaderContext } from "./connect-loaders.js";
import { unavailableSourceSchemaState } from "./connect-schema.js";
import type { ConnectDiscoverySnapshot, ConnectDiscoverySourceSnapshot, ConnectResolvedProtocol } from "./connect.js";
import { HonuaDiscoveryError } from "./core/errors.js";

/** Deterministic canonical registration order of all built-in `connect()` protocols. */
export const CONNECT_BUILTIN_PROTOCOLS = Object.freeze([
  "geoservices-feature-service",
  "geoservices-map-service",
  "geoservices-image-service",
  "grpc",
  "ogc-features",
  "ogc-records",
  "ogc-tiles",
  "ogc-maps",
  "stac",
  "wfs",
  "wms",
  "wmts",
  "odata",
  "geoparquet",
  "pmtiles",
] as const satisfies readonly ConnectResolvedProtocol[]);

function requireTarget(context: ConnectProtocolLoaderContext): ConnectTarget {
  if (!context.target) {
    throw new HonuaDiscoveryError(
      "invalid-endpoint",
      `Built-in ${context.protocol} loader requires a resolved discovery target.`,
    );
  }
  return context.target;
}

function freezeSnapshot(
  context: ConnectProtocolLoaderContext,
  discovered: {
    readonly retrievedAt: string;
    readonly evidence?: ConnectDiscoverySnapshot["evidence"];
    readonly sources: readonly ConnectDiscoverySourceSnapshot[];
  },
): ConnectDiscoverySnapshot {
  return Object.freeze({
    version: HONUA_CONNECT_DISCOVERY_SNAPSHOT_VERSION,
    identityKey: context.identity.key,
    endpoint: context.identity.endpoint,
    protocol: context.protocol,
    retrievedAt: discovered.retrievedAt,
    evidence: discovered.evidence ?? Object.freeze([]),
    sources: discovered.sources,
  });
}

function withUnavailableSchemas(
  context: ConnectProtocolLoaderContext,
  discovered: { readonly sources: readonly ConnectDiscoverySourceSnapshot[]; readonly retrievedAt: string },
  reason: string,
): readonly ConnectDiscoverySourceSnapshot[] {
  if (!context.sourceSchemaProjection) return discovered.sources;
  return Object.freeze(
    discovered.sources.map((source) =>
      Object.freeze({
        ...source,
        schemaV2State: unavailableSourceSchemaState(
          {
            protocol: context.protocol,
            source: source.locator.url || context.identity.endpoint,
            observedAt: discovered.retrievedAt,
          },
          reason,
        ),
      }),
    ),
  );
}

const loadGeoServices: ConnectProtocolLoader = async (context) => {
  const { discoverGeoServicesSources } = await import("./connect-geoservices.js");
  const discovered = await discoverGeoServicesSources(
    context.client,
    requireTarget(context),
    context.options,
    context.sourceSchemaProjection,
  );
  return freezeSnapshot(context, discovered);
};

const loadGeoServicesImage: ConnectProtocolLoader = async (context) => {
  const { discoverGeoServicesImageSources } = await import("./connect-geoservices.js");
  const discovered = await discoverGeoServicesImageSources(
    context.client,
    requireTarget(context),
    context.options,
    context.sourceSchemaProjection,
  );
  if (discovered.sources.length === 0) {
    throw new HonuaDiscoveryError(
      "unsupported-protocol",
      "ImageServer metadata did not prove an executable raster-catalog Source; use discoverGeoServices() for imagery service and operation discovery.",
      { endpoint: context.identity.endpoint, protocol: context.protocol },
    );
  }
  return freezeSnapshot(context, discovered);
};

const loadGrpc: ConnectProtocolLoader = async (context) => {
  const { discoverGrpcSources } = await import("./connect-grpc.js");
  const discovered = await discoverGrpcSources(context.client, requireTarget(context), {
    ...context.options,
    ...(context.sourceSchemaProjection ? { sourceSchemaProjection: context.sourceSchemaProjection } : {}),
  });
  return freezeSnapshot(context, discovered);
};

const loadOgcFeatures: ConnectProtocolLoader = async (context) => {
  const { discoverOgcFeaturesSnapshot } = await import("./connect-ogc-features.js");
  return discoverOgcFeaturesSnapshot({
    client: context.client,
    identity: context.identity,
    options: context.options,
    sourceSchemaProjection: context.sourceSchemaProjection,
  });
};

const loadStac: ConnectProtocolLoader = async (context) => {
  if (!context.stacPolicy) {
    throw new HonuaDiscoveryError("invalid-endpoint", "Built-in STAC loader requires a traversal policy.");
  }
  const { discoverStacSnapshot } = await import("./connect-stac.js");
  return discoverStacSnapshot({
    client: context.client,
    identity: context.identity,
    options: context.options,
    stacPolicy: context.stacPolicy,
    sourceSchemaProjection: context.sourceSchemaProjection,
  });
};

const loadWfs: ConnectProtocolLoader = async (context) => {
  const { discoverWfsSources } = await import("./connect-wfs.js");
  const discovered = await discoverWfsSources(context.client, context.identity, context.options);
  const sources = withUnavailableSchemas(
    context,
    discovered,
    "WFS GetCapabilities does not advertise a feature-field schema.",
  );
  return freezeSnapshot(context, { ...discovered, sources });
};

const loadOdata: ConnectProtocolLoader = async (context) => {
  const { discoverOdataSources } = await import("./connect-odata.js");
  const target = requireTarget(context);
  const discovered = await discoverOdataSources(
    context.client,
    context.identity,
    target.odataBasePath ?? "/odata",
    context.options,
    context.sourceSchemaProjection,
  );
  return freezeSnapshot(context, discovered);
};

const loadOgcRecords: ConnectProtocolLoader = async (context) => {
  const { discoverOgcRecordsSources } = await import("./connect-ogc.js");
  const target = requireTarget(context);
  const discovered = await discoverOgcRecordsSources(
    context.client,
    context.identity,
    target.clientBaseUrl,
    target.ogcBasePath ?? "",
    context.options,
  );
  const sources = withUnavailableSchemas(
    context,
    discovered,
    "OGC API Records metadata does not advertise a feature-field schema.",
  );
  return freezeSnapshot(context, { ...discovered, sources });
};

const loadOgcTiles: ConnectProtocolLoader = async (context) => {
  const { discoverOgcTilesSources } = await import("./connect-ogc.js");
  const target = requireTarget(context);
  const discovered = await discoverOgcTilesSources(
    context.client,
    context.identity,
    target.clientBaseUrl,
    target.ogcBasePath ?? "",
    context.options,
  );
  const sources = withUnavailableSchemas(
    context,
    discovered,
    "OGC API Tiles metadata does not advertise a feature-field schema.",
  );
  return freezeSnapshot(context, { ...discovered, sources });
};

const loadOgcMaps: ConnectProtocolLoader = async (context) => {
  const { discoverOgcMapsSources } = await import("./connect-ogc.js");
  const target = requireTarget(context);
  const discovered = await discoverOgcMapsSources(
    context.client,
    context.identity,
    target.clientBaseUrl,
    target.ogcBasePath ?? "",
    context.options,
  );
  const sources = withUnavailableSchemas(
    context,
    discovered,
    "OGC API Maps metadata does not advertise a feature-field schema.",
  );
  return freezeSnapshot(context, { ...discovered, sources });
};

const loadGeoParquet: ConnectProtocolLoader = async (context) => {
  const profiler = context.options.geoparquet?.profiler;
  if (!profiler) {
    throw new HonuaDiscoveryError(
      "invalid-endpoint",
      "GeoParquet discovery requires a footer metadata reader; pass geoparquet.profiler (for example a GeoparquetRuntime from @honua/sdk-js/cloud-native).",
    );
  }
  const { discoverGeoParquetSources } = await import("./connect-geoparquet.js");
  const discovered = await discoverGeoParquetSources(
    profiler,
    context.identity,
    context.options,
    context.sourceSchemaProjection,
  );
  return freezeSnapshot(context, discovered);
};

const loadPmtiles: ConnectProtocolLoader = async (context) => {
  if (!context.pmtilesLimits) {
    throw new HonuaDiscoveryError("invalid-endpoint", "Built-in PMTiles loader requires discovery limits.");
  }
  const { discoverPmtilesSources } = await import("./connect-pmtiles.js");
  const discovered = await awaitAbortable(
    discoverPmtilesSources(
      context.client,
      context.identity,
      context.options,
      context.pmtilesLimits,
      context.sourceSchemaProjection,
    ),
    context.options.signal,
  );
  return freezeSnapshot(context, discovered);
};

const loadWmsWmts: ConnectProtocolLoader = async (context) => {
  const { discoverWmsWmtsSources } = await import("./connect-wms-wmts.js");
  return discoverWmsWmtsSources(
    context.client,
    context.identity,
    requireTarget(context),
    context.options,
    context.sourceSchemaProjection,
  );
};

/** Build a fresh, frozen registry map of all built-in lazy protocol discovery loaders. */
export function createBuiltinConnectProtocolLoaders(): Readonly<
  Record<ConnectResolvedProtocol, ConnectProtocolLoader>
> {
  return Object.freeze({
    "geoservices-feature-service": loadGeoServices,
    "geoservices-map-service": loadGeoServices,
    "geoservices-image-service": loadGeoServicesImage,
    grpc: loadGrpc,
    "ogc-features": loadOgcFeatures,
    "ogc-records": loadOgcRecords,
    "ogc-tiles": loadOgcTiles,
    "ogc-maps": loadOgcMaps,
    stac: loadStac,
    wfs: loadWfs,
    wms: loadWmsWmts,
    wmts: loadWmsWmts,
    odata: loadOdata,
    geoparquet: loadGeoParquet,
    pmtiles: loadPmtiles,
  });
}
