import { type HonuaClient, type HonuaOptions, createHonua } from "@honua/sdk";
import { createAdminClient } from "@honua/sdk/admin";
import { createSourceAggregationProvider } from "@honua/sdk/analytics";
import { inspectCopcHeader, openHonuaExport, openLayerBundle, openStaticCatalog } from "@honua/sdk/cloud-native";
import { createGeocoder } from "@honua/sdk/geocoding";
import { callGrpcWebUnary } from "@honua/sdk/grpc-web";
import { createReplica } from "@honua/sdk/offline";
import { queryAll } from "@honua/sdk/query";
import { createRouter } from "@honua/sdk/routing";
import { openZarrStore } from "@honua/sdk/zarr";

interface RequestContext {
  /** Address the fixture content hangs from; it may redirect or link elsewhere. */
  readonly root: string;
  readonly client: HonuaClient;
  readonly options: HonuaOptions;
  /** Headers set for this one source instead of on the client. */
  readonly headers?: Readonly<Record<string, string>>;
}

interface RequestKind {
  /** `address`: opens a URL. `service`: a path on the client's server. `standalone`: takes no client. */
  readonly target: "address" | "service" | "standalone";
  readonly writes?: boolean;
  readonly followsLinks?: boolean;
  run(context: RequestContext): Promise<unknown>;
}

const parquetDriver = {
  parquetMetadataAsync: async (file: { slice(start: number, end: number): Promise<ArrayBuffer> }) => {
    await file.slice(0, 8);
    return { num_rows: 0n, schema: [], row_groups: [] };
  },
};
const flatGeobufDriver = {
  async *deserialize(input: unknown) {
    await new Response(input as BodyInit).arrayBuffer();
    yield* [];
  },
};
const placesLayer = ({ client, root, headers }: RequestContext) =>
  client.open(`${root}/rest/services/places/FeatureServer/0`, { headers });

export const REQUEST_KINDS = {
  geojson: {
    target: "address",
    run: async ({ client, root, headers }) => (await client.open(`${root}/places.geojson`, { headers })).query(),
  },
  "OGC pages": {
    target: "address",
    followsLinks: true,
    run: async ({ client, root, headers }) =>
      queryAll(await client.open(`${root}/collections/places/items`, { headers })),
  },
  "OData pages": {
    target: "address",
    followsLinks: true,
    run: async ({ client, root, headers }) => queryAll(await client.open(`${root}/odata/Places`, { headers })),
  },
  "STAC items": {
    target: "address",
    followsLinks: true,
    run: async ({ client, root, headers }) => (await client.open(`${root}/stac`, { headers })).query(),
  },
  "GeoServices query": { target: "address", run: async (context) => (await placesLayer(context)).query() },
  "GeoParquet ranges": {
    target: "address",
    run: async ({ client, root, headers }) =>
      (await client.geoparquet(`${root}/places.parquet`, { headers, driver: parquetDriver })).inspect(),
  },
  "PMTiles header": {
    target: "address",
    run: async ({ client, root, headers }) => (await client.pmtiles(`${root}/tiles.pmtiles`, { headers })).inspect(),
  },
  "COG header": {
    target: "address",
    run: async ({ client, root, headers }) =>
      (await client.cog(`${root}/image.tif`, { headers, driver: {} })).inspect(),
  },
  "FlatGeobuf asset": {
    target: "address",
    run: async ({ client, root, headers }) =>
      (
        await openLayerBundle({ assets: { data: { href: `${root}/places.fgb` } } }, client, {
          headers,
          drivers: { flatgeobuf: flatGeobufDriver },
        })
      ).query(),
  },
  "Zarr asset": {
    target: "address",
    run: async ({ client, root, headers }) => {
      const { visualSource } = await openLayerBundle({ assets: { grid: { href: `${root}/grid.zarr` } } }, client, {
        headers,
      });
      if (!visualSource || !("readChunk" in visualSource)) throw new Error("Expected a Zarr store");
      return visualSource.readChunk("", [0]);
    },
  },
  "event stream": {
    target: "address",
    run: async ({ client, root, headers }) => {
      const url = `${root}/events`;
      const stream = await client.stream(`${root}/places`, { url, headers, transport: "sse", reconnect: false });
      try {
        return await new Promise((resolve, reject) => {
          stream.on("error", (event) => reject(event.data.error));
          void stream[Symbol.asyncIterator]().next().then(resolve);
        });
      } finally {
        await stream.close();
      }
    },
  },
  "feature edit": {
    target: "address",
    writes: true,
    run: async (context) =>
      (await placesLayer(context)).applyEdits({ adds: [{ type: "Feature", geometry: null, properties: {} }] }),
  },
  export: {
    target: "service",
    followsLinks: true,
    run: async ({ client, headers }) => (await openHonuaExport(client, "places", { headers })).query(),
  },
  geocoding: { target: "service", run: ({ options }) => createGeocoder(options).forward("park") },
  routing: {
    target: "service",
    writes: true,
    run: ({ options }) =>
      createRouter(options).route([
        [0, 0],
        [1, 1],
      ]),
  },
  administration: { target: "service", run: ({ options }) => createAdminClient(options).listServices() },
  "gRPC-Web call": {
    target: "service",
    writes: true,
    run: ({ client, headers }) => callGrpcWebUnary(client, "/places.Service/Get", { data: new Uint8Array(), headers }),
  },
  "replica registration": {
    target: "service",
    writes: true,
    run: ({ client, headers }) => createReplica(client, "places", { replicaName: "field", layers: [0], headers }),
  },
  "custom client": {
    target: "service",
    writes: true,
    run: async ({ options: { baseUrl, headers: clientHeaders, apiKey, token }, headers }) => {
      const bearer = typeof token === "function" ? await token() : token;
      const signIn = { ...(apiKey && { "X-API-Key": apiKey }), ...(bearer && { Authorization: `Bearer ${bearer}` }) };
      const customClient = {
        baseUrl,
        headers: { ...clientHeaders, ...signIn },
        request: (url: string, init?: RequestInit) => fetch(url, init),
      };
      return callGrpcWebUnary(customClient, "/places.Service/Get", { data: new Uint8Array(), headers });
    },
  },
  "static catalogue": {
    target: "standalone",
    followsLinks: true,
    run: async ({ root, headers }) => {
      const catalog = await openStaticCatalog(`${root}/catalog.json`, { headers, includeDocs: false });
      const source = await catalog.openAsset(catalog.assets[0]);
      return "query" in source ? source.query() : undefined;
    },
  },
  "COPC header": {
    target: "standalone",
    run: ({ root, headers }) => inspectCopcHeader(`${root}/points.copc.laz`, { headers }),
  },
  "Zarr store": {
    target: "standalone",
    run: async ({ root, headers }) => (await openZarrStore(`${root}/grid.zarr`, { headers })).readChunk("", [0]),
  },
  "server statistics": {
    target: "standalone",
    run: async (context) =>
      createSourceAggregationProvider(await placesLayer(context), { headers: context.headers }).aggregate({
        kind: "sum",
        field: "area",
      }),
  },
} satisfies Record<string, RequestKind>;

export type RequestKindName = keyof typeof REQUEST_KINDS;

export const kindNames = (matches: (kind: RequestKind) => boolean): RequestKindName[] =>
  (Object.keys(REQUEST_KINDS) as RequestKindName[]).filter((name) => matches(REQUEST_KINDS[name]));

export async function sendRequestKind(
  name: RequestKindName,
  request: { readonly root: string; readonly options: HonuaOptions; readonly headers?: Record<string, string> },
): Promise<void> {
  await using client = createHonua(request.options);
  await REQUEST_KINDS[name].run({ ...request, client });
}
