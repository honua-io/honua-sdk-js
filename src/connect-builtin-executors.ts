/**
 * Lazy-loaded built-in discovery executors for `connect()`.
 *
 * Loaded on demand by `createBuiltinConnectProtocolLoaders()` only when a
 * built-in protocol loader is invoked at runtime.
 *
 * @module
 */

import { HONUA_CONNECT_DISCOVERY_SNAPSHOT_VERSION } from "./connect-constants.js";
import { awaitAbortable } from "./connect-endpoint.js";
import { discoverGeoParquetSources } from "./connect-geoparquet.js";
import {
  type ConnectTarget,
  discoverGeoServicesImageSources,
  discoverGeoServicesSources,
} from "./connect-geoservices.js";
import { discoverGrpcSources } from "./connect-grpc.js";
import type { ConnectProtocolLoader, ConnectProtocolLoaderContext } from "./connect-loaders.js";
import { discoverOdataSources } from "./connect-odata.js";
import {
  discoverOgcFeaturesSnapshot,
  discoverOgcMapsSources,
  discoverOgcRecordsSources,
  discoverOgcTilesSources,
  discoverStacSnapshot,
} from "./connect-ogc.js";
import { discoverPmtilesSources } from "./connect-pmtiles.js";
import { unavailableSourceSchemaState } from "./connect-schema.js";
import { discoverWfsSources } from "./connect-wfs.js";
import { discoverWmsWmtsSources } from "./connect-wms-wmts.js";
import type { ConnectDiscoverySnapshot, ConnectDiscoverySourceSnapshot, ConnectResolvedProtocol } from "./connect.js";
import { createDatasetWithAdapterSeeds } from "./contract/source.js";
import { HonuaClient } from "./core/client.js";
import { HonuaDiscoveryError } from "./core/errors.js";

export { HonuaClient, createDatasetWithAdapterSeeds };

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
  const discovered = await discoverGeoServicesSources(
    context.client,
    requireTarget(context),
    context.options,
    context.sourceSchemaProjection,
  );
  return freezeSnapshot(context, discovered);
};

const loadGeoServicesImage: ConnectProtocolLoader = async (context) => {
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
  const discovered = await discoverGrpcSources(context.client, requireTarget(context), {
    ...context.options,
    ...(context.sourceSchemaProjection ? { sourceSchemaProjection: context.sourceSchemaProjection } : {}),
  });
  return freezeSnapshot(context, discovered);
};

const loadOgcFeatures: ConnectProtocolLoader = async (context) =>
  discoverOgcFeaturesSnapshot({
    client: context.client,
    identity: context.identity,
    options: context.options,
    sourceSchemaProjection: context.sourceSchemaProjection,
  });

const loadStac: ConnectProtocolLoader = async (context) => {
  if (!context.stacPolicy) {
    throw new HonuaDiscoveryError("invalid-endpoint", "Built-in STAC loader requires a traversal policy.");
  }
  return discoverStacSnapshot({
    client: context.client,
    identity: context.identity,
    options: context.options,
    stacPolicy: context.stacPolicy,
    sourceSchemaProjection: context.sourceSchemaProjection,
  });
};

const loadWfs: ConnectProtocolLoader = async (context) => {
  const discovered = await discoverWfsSources(context.client, context.identity, context.options);
  const sources = withUnavailableSchemas(
    context,
    discovered,
    "WFS GetCapabilities does not advertise a feature-field schema.",
  );
  return freezeSnapshot(context, { ...discovered, sources });
};

const loadOdata: ConnectProtocolLoader = async (context) => {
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

const loadWmsWmts: ConnectProtocolLoader = async (context) =>
  discoverWmsWmtsSources(
    context.client,
    context.identity,
    requireTarget(context),
    context.options,
    context.sourceSchemaProjection,
  );

const EXECUTORS: Readonly<Record<ConnectResolvedProtocol, ConnectProtocolLoader>> = Object.freeze({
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

export { resolveConnectTarget } from "./connect-geoservices.js";
export { discoverOgcProcessesMetadata } from "./connect-ogc.js";
export { validateCachedPmtilesSnapshot } from "./connect-pmtiles-cache-validation.js";
export { normalizePmtilesDiscoveryLimits, pmtilesDiscoveryPolicyIdentity } from "./connect-pmtiles.js";
export {
  normalizeStacStaticTraversalPolicy,
  stacStaticTraversalPolicyIdentity,
  validateCachedStacStaticInspection,
} from "./connect-stac-static.js";
export { assertCachedTransport, defaultFeatureServiceTransport } from "./connect-transport.js";

export function invokeBuiltinConnectLoader(
  protocol: ConnectResolvedProtocol,
  context: ConnectProtocolLoaderContext,
): Promise<ConnectDiscoverySnapshot> {
  return EXECUTORS[protocol](context);
}
