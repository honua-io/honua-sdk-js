/**
 * Process-scoped registry for statically bound gRPC-Web runtime plugins.
 *
 * Keeps zero runtime imports of optional Buf/Connect peers so REST-only
 * bundles stay peer-free, while allowing browser bundles that pass
 * `grpcWebRuntime: grpcWebRuntimePlugin` or call
 * `registerGrpcWebRuntime(grpcWebRuntimePlugin)` to use gRPC-Web across
 * `HonuaClient`, `createHonuaClient()`, `createHonua()`, and `connect()`
 * without silently downgrading to REST.
 *
 * @module
 */
import type { createClient } from "@connectrpc/connect";
import type { createGrpcWebTransport } from "@connectrpc/connect-web";

import type { FeatureService } from "../gen/geospatial/v1/feature_service_pb.js";
import type * as GrpcAdapterNamespace from "./grpc-adapter.js";
import type { QueryFeaturesRequest } from "./types.js";

/** Statically bound gRPC-Web runtime and adapter bundle. */
export interface GrpcWebRuntimePlugin {
  readonly createClient: typeof createClient;
  readonly createGrpcWebTransport: typeof createGrpcWebTransport;
  readonly FeatureService: typeof FeatureService;
  readonly adapter: typeof GrpcAdapterNamespace;
  readonly normalizeGeoServicesRequest?: (request: QueryFeaturesRequest) => QueryFeaturesRequest;
}

let registeredPlugin: GrpcWebRuntimePlugin | undefined;

/** Register a statically bound gRPC-Web runtime plugin for browser/Node callers. */
export function registerGrpcWebRuntime(plugin: GrpcWebRuntimePlugin): void {
  registeredPlugin = plugin;
}

/** Return the currently registered gRPC-Web runtime plugin, if any. */
export function getRegisteredGrpcWebRuntime(): GrpcWebRuntimePlugin | undefined {
  return registeredPlugin;
}

/** @internal Clear the registered gRPC-Web runtime plugin (tests only). */
export function clearRegisteredGrpcWebRuntime(): void {
  registeredPlugin = undefined;
}
