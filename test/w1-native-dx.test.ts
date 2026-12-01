import { afterEach, expect, it, vi } from "vitest";
import { StacCogAssetSession } from "../src/cog/session.js";
import { PROTOCOL_DEFAULT_CAPABILITIES, createDataset } from "../src/contract/index.js";
import { HonuaClient } from "../src/core/client.js";
import {
  clearRegisteredGrpcWebRuntime,
  getRegisteredGrpcWebRuntime,
  registerGrpcWebRuntime,
} from "../src/core/grpc-runtime-registry.js";
import { createHonuaClient } from "../src/core/transport-selection.js";
import { GeoparquetRuntime, geoparquetResolver } from "../src/geoparquet/index.js";
import { grpcWebRuntimePlugin } from "../src/grpc-web.js";
import { createHonua, createHonuaKernel } from "../src/kernel/index.js";
import {
  buildGrpcLayerLocator,
  buildQuickMountQuery,
  resolveCloudNativeLocator,
} from "../src/kernel/native-helpers.js";
import { mountSourceToMapLibre } from "../src/map/source-to-maplibre.js";
import { explainQuery } from "../src/query-planner/planner.js";
import { UnifiedRasterSession } from "../src/raster/index.js";
import { HonuaMapRuntime } from "../src/runtime/runtime.js";
import { DirectZarrSession } from "../src/zarr/direct-session.js";

afterEach(() => {
  registerGrpcWebRuntime(grpcWebRuntimePlugin);
});

function makeFakeGrpcConnection() {
  const descriptor = {
    id: "0",
    protocol: "grpc" as const,
    locator: { url: "https://gis.example", serviceId: "parcels", layerId: 0 },
    capabilities: PROTOCOL_DEFAULT_CAPABILITIES.grpc,
  };
  const dataset = createDataset({
    id: "ds",
    client: new HonuaClient({ baseUrl: "https://gis.example" }),
    skipCompatibilityCheck: true,
    sources: [descriptor],
  });
  return {
    dataset,
    inspection: {
      endpoint: "https://gis.example",
      protocol: "grpc" as const,
      defaultSourceId: "0",
      sources: [
        {
          descriptor,
          capabilities: descriptor.capabilities,
          discovery: "declared" as const,
          provenance: [{ source: "declared" as const }],
          capabilityDecisions: [],
        },
      ],
      diagnostics: [],
      cacheStatus: "miss" as const,
      cacheIdentity: {
        endpoint: "https://gis.example",
        protocol: "grpc" as const,
        authorizationScopeFingerprint: "public",
      },
    },
    source: () => dataset.source("0")!,
  };
}

function makeFakeMapLibreSource() {
  const descriptor = {
    id: "s1",
    protocol: "ogc-features" as const,
    locator: { url: "https://gis.example/ogc/features", collectionId: "s1" },
    capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-features"],
  };
  const fetchFn: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        type: "FeatureCollection",
        features: [{ type: "Feature", id: 1, properties: { id: 1 }, geometry: { type: "Point", coordinates: [0, 0] } }],
      }),
      { status: 200, headers: { "content-type": "application/geo+json" } },
    );
  return createDataset({
    id: "ds",
    client: new HonuaClient({ baseUrl: "https://gis.example", fetchFn }),
    skipCompatibilityCheck: true,
    sources: [descriptor],
  }).source("s1")!;
}

function makeFakeMapLibreRenderer(options: { readonly ready?: Promise<void>; readonly onDispose?: () => void } = {}) {
  const mountedQueries: unknown[] = [];
  const renderer = {
    kind: "maplibre" as const,
    environments: ["browser", "node"] as const,
    peer: {},
    defaultOwnership: () => "borrowed" as const,
    mount: async (_target: unknown, req: { planQuery: () => Promise<{ ir: { query: unknown } }> }) => {
      mountedQueries.push((await req.planQuery()).ir.query);
      return {
        kind: "maplibre" as const,
        raw: {},
        ownership: "borrowed" as const,
        ready: options.ready ?? Promise.resolve(),
        diagnostics: [],
        refresh: async () => {},
        dispose: () => options.onDispose?.(),
      };
    },
  };
  return { renderer, mountedQueries };
}

it("Wave 1 native-first DX resolves gRPC-first layer locators and cloud-native asset locators", () => {
  expect(buildGrpcLayerLocator("https://gis.example", "parcels", 0)).toEqual({
    url: "https://gis.example",
    protocol: "grpc",
    serviceId: "parcels",
    layerId: 0,
  });
  expect(buildGrpcLayerLocator(undefined, "https://gis.example/rest/services/parcels/FeatureServer", 0)).toEqual({
    url: "https://gis.example/rest/services/parcels/FeatureServer/0",
    protocol: "grpc",
  });
  expect(
    buildGrpcLayerLocator("https://default.example", "https://gis.example/rest/services/parcels/FeatureServer/0", 0),
  ).toEqual({
    url: "https://gis.example/rest/services/parcels/FeatureServer/0",
    protocol: "grpc",
  });
  expect(resolveCloudNativeLocator("https://cdn.example", "/tiles/world.pmtiles", "pmtiles")).toEqual({
    url: "https://cdn.example/tiles/world.pmtiles",
    protocol: "pmtiles",
  });
  expect(resolveCloudNativeLocator(undefined, "https://cdn.example/data.parquet", "geoparquet")).toEqual({
    url: "https://cdn.example/data.parquet",
    protocol: "geoparquet",
  });
  expect(resolveCloudNativeLocator("https://cdn.example", "stac/item.json", "stac")).toEqual({
    url: "https://cdn.example/stac/item.json",
    protocol: "stac",
  });
});

it("Wave 1 native-first DX auto-selects WGS84/4326 and limit on MapLibre quick mount queries", () => {
  expect(buildQuickMountQuery({ limit: 250 }, "maplibre", "geoservices-feature-service")).toEqual({
    returnGeometry: true,
    outSr: 4326,
    pagination: { limit: 250 },
  });
  expect(buildQuickMountQuery({ limit: 100 }, "maplibre", "grpc")).toEqual({
    returnGeometry: true,
    outSr: 4326,
    pagination: { limit: 100 },
  });
  expect(buildQuickMountQuery({ query: { outSr: 3857 }, limit: 50 }, "maplibre", "grpc")).toEqual({
    outSr: 3857,
    returnGeometry: true,
    pagination: { limit: 50 },
  });
  expect(buildQuickMountQuery({}, "maplibre", "pmtiles")).toBeUndefined();
});

it("Wave 1 native-first DX supports 1-call honua.mount() with pending source promise and cloud-native helpers", async () => {
  const seenEndpoints: string[] = [];
  const fakeConnection = makeFakeGrpcConnection();
  const kernel = createHonuaKernel(
    {
      connectDelegate: async (opts) => {
        seenEndpoints.push(`${opts.protocol}:${opts.endpoint}`);
        return fakeConnection as never;
      },
    },
    "https://gis.example",
  );
  const { renderer, mountedQueries } = makeFakeMapLibreRenderer();
  const mounted = await kernel.mount(
    { container: true },
    { source: kernel.layer("parcels", 0, { protocol: "grpc" }), renderer: renderer as never, limit: 250 },
  );
  expect(mounted.renderer).toBe("maplibre");
  expect(mountedQueries[0]).toMatchObject({ outSr: 4326, returnGeometry: true, pagination: { limit: 250 } });
  await kernel.pmtiles("https://cdn.example/a.pmtiles");
  await kernel.geoparquet("https://cdn.example/b.parquet");
  await kernel.cog("https://cdn.example/item.json");
  expect(seenEndpoints).toEqual([
    "grpc:https://gis.example",
    "pmtiles:https://cdn.example/a.pmtiles",
    "geoparquet:https://cdn.example/b.parquet",
    "stac:https://cdn.example/item.json",
  ]);
  await kernel.dispose();
});

it("Wave 1 native-first DX disposes internally created connections on mounted.dispose() and cleans up on ready rejection", async () => {
  const connectionDispose = vi.fn(async () => {});
  const fakeConnection = { ...makeFakeGrpcConnection(), dispose: connectionDispose };
  const kernel = createHonuaKernel({ connectDelegate: async () => fakeConnection as never }, "https://gis.example");
  const { renderer } = makeFakeMapLibreRenderer();
  const mounted = await kernel.mount(
    { container: true },
    {
      source: { url: "https://gis.example", protocol: "grpc", serviceId: "parcels", layerId: 0 },
      renderer: renderer as never,
    },
  );
  await mounted.dispose();
  expect(connectionDispose).toHaveBeenCalledTimes(1);

  const sessionDispose = vi.fn();
  const failing = makeFakeMapLibreRenderer({ ready: Promise.reject(new Error("boom")), onDispose: sessionDispose });
  const existingConn = await kernel.layer("parcels", 0, { protocol: "grpc" });
  await expect(
    kernel.mount({ container: true }, { source: existingConn, renderer: failing.renderer as never }),
  ).rejects.toThrow("boom");
  expect(sessionDispose).toHaveBeenCalledTimes(1);
  await kernel.dispose();
});

it("Wave 1 gRPC-Web runtime plugin registers statically bound plugin and honors explicit grpcWebRuntime without REST downgrade", async () => {
  expect(getRegisteredGrpcWebRuntime()).toBe(grpcWebRuntimePlugin);
  clearRegisteredGrpcWebRuntime();
  expect(getRegisteredGrpcWebRuntime()).toBeUndefined();

  const probeCalled = vi.fn(async () => ({ services: [] }));
  const customPlugin = {
    ...grpcWebRuntimePlugin,
    createClient: vi.fn(() => ({ describeService: probeCalled })) as never,
    createGrpcWebTransport: vi.fn(() => ({}) as never),
  };
  const client = await createHonuaClient({ baseUrl: "https://honua.example", grpcWebRuntime: customPlugin });
  expect(client.isGrpcWeb).toBe(true);
  expect(customPlugin.createClient).toHaveBeenCalledTimes(1);
  expect(probeCalled).toHaveBeenCalledTimes(1);
});

it("Wave 1 TC39 Symbol.asyncDispose works on GeoparquetRuntime, GeoparquetResolver, StacCogAssetSession, UnifiedRasterSession", async () => {
  const close = vi.fn(async () => {});
  const driverFactory = async () => ({
    query: async () => [],
    run: async () => {},
    registerFileBuffer: async () => {},
    close,
  });
  const runtime = new GeoparquetRuntime({ driverFactory });
  const disposeSpy = vi.spyOn(runtime, "dispose");
  await runtime[Symbol.asyncDispose]();
  expect(disposeSpy).toHaveBeenCalledTimes(1);

  const resolver = geoparquetResolver({ driverFactory });
  const resolverDisposeSpy = vi.spyOn(resolver.runtime, "dispose");
  await resolver[Symbol.asyncDispose]();
  expect(resolverDisposeSpy).toHaveBeenCalledTimes(1);

  expect(typeof StacCogAssetSession.prototype[Symbol.asyncDispose]).toBe("function");
  expect(typeof UnifiedRasterSession.prototype[Symbol.asyncDispose]).toBe("function");
});

it("Wave 1 TC39 Symbol.dispose works on HonuaMapRuntime, DirectZarrSession, and MountedMapLibreSource", async () => {
  expect(typeof HonuaMapRuntime.prototype[Symbol.dispose]).toBe("function");
  const zarr = new DirectZarrSession({ url: "https://cdn.example/store.zarr" });
  const zarrDisposeSpy = vi.spyOn(zarr, "dispose");
  zarr[Symbol.dispose]();
  expect(zarrDisposeSpy).toHaveBeenCalledTimes(1);

  const map = {
    getSource: vi.fn(() => undefined),
    addSource: vi.fn(),
    removeSource: vi.fn(),
    getLayer: vi.fn(() => undefined),
    addLayer: vi.fn(),
    removeLayer: vi.fn(),
  };
  const source = makeFakeMapLibreSource();
  const plan = explainQuery({ descriptor: source.descriptor, query: { pagination: { limit: 1 } } });
  const mounted = await mountSourceToMapLibre(map as never, source, plan);
  mounted[Symbol.dispose]();
  expect(mounted.state).toBe("disposed");
  await createHonua()[Symbol.asyncDispose]();
});

function makeTwoSourceConnection() {
  const mk = (id: string) => ({
    id,
    protocol: "ogc-features" as const,
    locator: { url: "https://gis.example/ogc/features", collectionId: id },
    capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-features"],
  });
  const a = mk("A");
  const b = mk("B");
  const dataset = createDataset({
    id: "ds",
    client: new HonuaClient({ baseUrl: "https://gis.example" }),
    skipCompatibilityCheck: true,
    sources: [a, b],
  });
  return {
    dataset,
    inspection: {
      endpoint: "https://gis.example/ogc/features",
      protocol: "ogc-features" as const,
      defaultSourceId: "A",
      sources: [a, b].map((descriptor) => ({
        descriptor,
        capabilities: descriptor.capabilities,
        discovery: "declared" as const,
        provenance: [{ source: "declared" as const }],
        capabilityDecisions: [],
      })),
      diagnostics: [],
      cacheStatus: "miss" as const,
      cacheIdentity: {
        endpoint: "https://gis.example/ogc/features",
        protocol: "ogc-features" as const,
        authorizationScopeFingerprint: "public",
      },
    },
    source: (id?: string) => dataset.source(id ?? "A")!,
    dispose: vi.fn(async () => {}),
  };
}

it("honua.mount preserves an explicitly selected sourceId on an existing connection", async () => {
  const honua = createHonuaKernel({ connectDelegate: async () => makeTwoSourceConnection() as never });
  const conn = await honua.connect({ url: "https://gis.example/ogc/features", sourceId: "B" });
  let mountedSourceId: string | undefined;
  const { renderer } = makeFakeMapLibreRenderer();
  const wrapped = {
    ...renderer,
    mount: async (
      target: unknown,
      req: { source: { descriptor: { id: string } }; planQuery: () => Promise<{ ir: { query: unknown } }> },
    ) => {
      mountedSourceId = req.source.descriptor.id;
      return renderer.mount(target, req);
    },
  };
  const mounted = await honua.mount({} as never, { source: conn, renderer: wrapped as never });
  expect(mountedSourceId).toBe("B");
  await mounted.dispose();
  await honua.dispose();
});

it("honua.mount preserves an accepted query plan's source when a multi-source connection has no default", async () => {
  const raw = makeTwoSourceConnection();
  const noDefault = { ...raw, inspection: { ...raw.inspection, defaultSourceId: undefined } };
  const honua = createHonuaKernel({ connectDelegate: async () => noDefault as never });
  const conn = await honua.connect("https://gis.example/ogc/features");
  const plan = await conn.explain({ pagination: { limit: 10 } }, { sourceId: "B" });
  let mountedSourceId: string | undefined;
  const { renderer } = makeFakeMapLibreRenderer();
  const wrapped = {
    ...renderer,
    mount: async (
      target: unknown,
      req: { source: { descriptor: { id: string } }; planQuery: () => Promise<{ ir: { query: unknown } }> },
    ) => {
      mountedSourceId = req.source.descriptor.id;
      return renderer.mount(target, req);
    },
  };
  const mounted = await honua.mount({} as never, { source: conn, query: plan, renderer: wrapped as never });
  expect(mountedSourceId).toBe("B");
  await mounted.dispose();
  await honua.dispose();
});
