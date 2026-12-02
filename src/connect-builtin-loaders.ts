/**
 * Built-in lazy protocol discovery loaders for `connect()`.
 *
 * Every built-in protocol uses the same {@link ConnectProtocolLoader} contract
 * as caller-registered third-party protocols and dynamically imports its
 * discovery executors only when invoked.
 *
 * @module
 */

import type { ConnectProtocolLoader } from "./connect-loaders.js";
import type { ConnectResolvedProtocol } from "./connect.js";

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

/** Build a fresh, frozen registry map of all built-in lazy protocol discovery loaders. */
export function createBuiltinConnectProtocolLoaders(): Readonly<
  Record<ConnectResolvedProtocol, ConnectProtocolLoader>
> {
  const loaders = {} as Record<ConnectResolvedProtocol, ConnectProtocolLoader>;
  for (const protocol of CONNECT_BUILTIN_PROTOCOLS) {
    loaders[protocol] = async (context) => {
      const { invokeBuiltinConnectLoader } = await import("./connect-builtin-executors.js");
      return invokeBuiltinConnectLoader(protocol, context);
    };
  }
  return Object.freeze(loaders);
}
