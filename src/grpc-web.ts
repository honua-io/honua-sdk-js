/**
 * Browser gRPC-Web client with statically bound optional Buf/Connect peers.
 * Install the three runtime peers before importing this opt-in entrypoint.
 * REST consumers should keep using the default or honua entrypoint.
 * @packageDocumentation
 */
import { createClient } from "@connectrpc/connect";
import { createGrpcWebTransport } from "@connectrpc/connect-web";

import type { GrpcAdapterModule, GrpcWebRuntimeHandles } from "./core/client-grpc.js";
import { HonuaClient as BaseHonuaClient } from "./core/client.js";
import { normalizeGeoServicesGrpcRequest } from "./core/geoservices-grpc-bridge.js";
import * as grpcAdapter from "./core/grpc-adapter.js";
import { type GrpcWebRuntimePlugin, registerGrpcWebRuntime } from "./core/grpc-runtime-registry.js";
import {
  type CreateHonuaClientOptions,
  type SelectHonuaTransportOptions,
  createHonuaClientWith,
  selectHonuaTransportWith,
} from "./core/transport-selection.js";
import type { HonuaClientOptions, HonuaTransport } from "./core/types.js";
import { FeatureService } from "./gen/geospatial/v1/feature_service_pb.js";

/**
 * Statically bound gRPC-Web runtime plugin for browser and Node bundlers.
 * Pass this via `grpcWebRuntime: grpcWebRuntimePlugin` or call
 * `registerGrpcWebRuntime(grpcWebRuntimePlugin)` explicitly so tree-shaking
 * bundlers retain it and `createHonuaClient()`, `createHonua()`, and `connect()`
 * use gRPC-Web without silently downgrading to REST.
 */
export const grpcWebRuntimePlugin: GrpcWebRuntimePlugin = Object.freeze({
  createClient,
  createGrpcWebTransport,
  FeatureService,
  adapter: grpcAdapter,
  normalizeGeoServicesRequest: normalizeGeoServicesGrpcRequest,
});

export type { GrpcWebRuntimePlugin };
export { registerGrpcWebRuntime };

registerGrpcWebRuntime(grpcWebRuntimePlugin);

export type GrpcWebClientOptions = Omit<HonuaClientOptions, "transport"> & { transport?: "grpc-web" };

/** A native client whose transport and adapters can be bundled for the browser. */
export class HonuaClient extends BaseHonuaClient {
  public constructor(options: GrpcWebClientOptions) {
    super({ ...options, transport: "grpc-web" });
  }

  protected override loadGrpcWebRuntime(): Promise<GrpcWebRuntimeHandles> {
    return Promise.resolve({ createClient, createGrpcWebTransport, FeatureService });
  }

  protected override loadGrpcAdapter(): Promise<GrpcAdapterModule> {
    return Promise.resolve(grpcAdapter);
  }
}

function clientForTransport({
  transport,
  ...clientOptions
}: HonuaClientOptions & { readonly transport: HonuaTransport }): BaseHonuaClient {
  return transport === "grpc-web"
    ? new HonuaClient(clientOptions)
    : new BaseHonuaClient({ ...clientOptions, transport });
}

/**
 * Browser variant of the root `createHonuaClient`: probes with this entrypoint's
 * statically bound gRPC-Web runtime and returns its {@link HonuaClient} when the
 * server answers gRPC-Web, or a REST client otherwise. Pass `transport` to skip
 * the probe.
 */
export function createHonuaClient(options: CreateHonuaClientOptions): Promise<BaseHonuaClient> {
  return createHonuaClientWith(options, clientForTransport);
}

/** Browser variant of `selectHonuaTransport` from `@honua/sdk-js/honua`, probing with this entrypoint's bound runtime. */
export function selectHonuaTransport(options: SelectHonuaTransportOptions): Promise<HonuaTransport> {
  return selectHonuaTransportWith(options, clientForTransport);
}

export { HONUA_TRANSPORT_PROBE_TIMEOUT_MS } from "./core/transport-selection.js";
export type {
  CreateHonuaClientOptions,
  HonuaTransportPreference,
  SelectHonuaTransportOptions,
} from "./core/transport-selection.js";
