import { type HonuaClient, type HonuaOptions, createHonua } from "@honua/sdk";
import { createAdminClient } from "@honua/sdk/admin";
import { clusterCollection, createSourceAggregationProvider } from "@honua/sdk/analytics";
import {
  inspectCopcHeader,
  openFlatGeobufSource,
  openHonuaExport,
  openLayerBundle,
  openStaticCatalog,
} from "@honua/sdk/cloud-native";
import { fetchCoverageSubset, getCoverageMetadata } from "@honua/sdk/coverages";
import { createGeocoder } from "@honua/sdk/geocoding";
import { callGrpcWebUnary } from "@honua/sdk/grpc-web";
import { translateNaturalLanguageQuery } from "@honua/sdk/nl";
import { queryODataCollection } from "@honua/sdk/odata";
import { createReplica } from "@honua/sdk/offline";
import { queryAll } from "@honua/sdk/query";
import { createRouter } from "@honua/sdk/routing";
import { openZarrStore, readZarrChunk } from "@honua/sdk/zarr";

interface RequestContext {
  /** Address the fixture content hangs from; it may redirect or link elsewhere. */
  readonly root: string;
  readonly client: HonuaClient;
  /** Headers set for this one source instead of on the client. */
  readonly headers?: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
}

interface RequestKind {
  /** `address`: opens a URL. `service`: a path on the client's server. */
  readonly target: "address" | "service";
  readonly writes?: boolean;
  readonly followsLinks?: boolean;
  /** Opens one source, which may have headers of its own. */
  readonly ownHeaders?: boolean;
  /** Stays open until it is closed, so no deadline applies and cancelling ends it without an error. */
  readonly live?: boolean;
  /** Changes data, so a lost reply leaves the outcome unknown and is reported as such. */
  readonly unknownWhenLost?: boolean;
  run(context: RequestContext): Promise<unknown>;
}

const parquetDriver = {
  parquetMetadataAsync: async (file: { slice(start: number, end: number): Promise<ArrayBuffer> }) => {
    await file.slice(0, 8);
    return { num_rows: 0n, schema: [], row_groups: [] };
  },
};
const flatGeobufDriver = {
  async *deserialize() {
    yield* [];
  },
};
const placesLayer = ({ client, root, headers }: RequestContext) =>
  client.open(`${root}/rest/services/places/FeatureServer/0`, { headers });

export const REQUEST_KINDS = {
  geojson: {
    target: "address",
    ownHeaders: true,
    run: async ({ client, root, headers, signal }) =>
      (await client.open(`${root}/places.geojson`, { headers })).query({}, { signal }),
  },
  "OGC pages": {
    target: "address",
    followsLinks: true,
    ownHeaders: true,
    run: async ({ client, root, headers, signal }) =>
      queryAll(await client.open(`${root}/collections/places/items`, { headers }), {}, { signal }),
  },
  "OData pages": {
    target: "address",
    followsLinks: true,
    ownHeaders: true,
    run: async ({ client, root, headers, signal }) =>
      queryAll(await client.open(`${root}/odata/Places`, { headers }), {}, { signal }),
  },
  "STAC items": {
    target: "address",
    followsLinks: true,
    ownHeaders: true,
    run: async ({ client, root, headers, signal }) =>
      (await client.open(`${root}/stac`, { headers })).query({}, { signal }),
  },
  "GeoServices query": {
    target: "address",
    ownHeaders: true,
    run: async (context) => (await placesLayer(context)).query({}, { signal: context.signal }),
  },
  "GeoParquet ranges": {
    target: "address",
    ownHeaders: true,
    run: async ({ client, root, headers, signal }) =>
      (await client.geoparquet(`${root}/places.parquet`, { headers, signal, driver: parquetDriver })).inspect({
        signal,
      }),
  },
  "PMTiles header": {
    target: "address",
    ownHeaders: true,
    run: async ({ client, root, headers, signal }) =>
      (await client.pmtiles(`${root}/tiles.pmtiles`, { headers })).inspect({ signal }),
  },
  "COG header": {
    target: "address",
    ownHeaders: true,
    run: async ({ client, root, headers, signal }) =>
      (await client.cog(`${root}/image.tif`, { headers, driver: {} })).inspect({ signal }),
  },
  "FlatGeobuf file": {
    target: "address",
    ownHeaders: true,
    run: ({ client, root, headers, signal }) =>
      openFlatGeobufSource(client, `${root}/places.fgb`, { headers, driver: flatGeobufDriver }).query({}, { signal }),
  },
  "layer bundle": {
    target: "address",
    run: async ({ client, root, signal }) => {
      const assets = { grid: { href: `${root}/grid.zarr` }, data: { href: `${root}/places.geojson` } };
      const { visualSource, query } = await openLayerBundle(client, { assets }, { signal });
      if (!visualSource || !("readChunk" in visualSource)) throw new Error("Expected a Zarr store");
      return Promise.all([visualSource.readChunk("", [0], { signal }), query({}, { signal })]);
    },
  },
  "Zarr store": {
    target: "address",
    run: async ({ client, root, signal }) =>
      (await openZarrStore(client, `${root}/grid.zarr`, { signal })).readChunk("", [0]),
  },
  "Zarr chunk": {
    target: "address",
    run: ({ client, root, signal }) => readZarrChunk(client, `${root}/grid.zarr`, { coords: [0], format: 3, signal }),
  },
  "COPC header": {
    target: "address",
    run: ({ client, root, signal }) => inspectCopcHeader(client, `${root}/points.copc.laz`, { signal }),
  },
  "static catalogue": {
    target: "address",
    followsLinks: true,
    run: async ({ client, root, signal }) => {
      const catalog = await openStaticCatalog(client, `${root}/catalog.json`, { includeDocs: false, signal });
      const source = await catalog.openAsset(catalog.assets[0]);
      return "query" in source ? source.query({}, { signal }) : undefined;
    },
  },
  "server statistics": {
    target: "address",
    ownHeaders: true,
    run: async (context) =>
      createSourceAggregationProvider(await placesLayer(context)).aggregate({
        kind: "sum",
        field: "area",
        signal: context.signal,
      }),
  },
  "event stream": {
    target: "address",
    ownHeaders: true,
    live: true,
    run: async ({ client, root, headers, signal }) => {
      const url = `${root}/events`;
      const stream = await client.stream(`${root}/rest/services/places/FeatureServer/0`, {
        url,
        headers,
        signal,
        transport: "sse",
        reconnect: false,
      });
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
    unknownWhenLost: true,
    run: async (context) =>
      (await placesLayer(context)).applyEdits(
        { adds: [{ type: "Feature", geometry: null, properties: {} }] },
        { signal: context.signal },
      ),
  },
  export: {
    target: "service",
    followsLinks: true,
    run: async ({ client, signal }) => (await openHonuaExport(client, "places", { signal })).query({}, { signal }),
  },
  geocoding: { target: "service", run: ({ client, signal }) => createGeocoder(client).forward("park", { signal }) },
  routing: {
    target: "service",
    writes: true,
    run: ({ client, signal }) => createRouter(client).travelAreas({ origin: [0, 0], minutes: [5], signal }),
  },
  administration: {
    target: "service",
    run: ({ client, signal }) => createAdminClient(client).listServices({ signal }),
  },
  "OData collection": {
    target: "service",
    run: ({ client, signal }) => queryODataCollection(client, "Places", { signal }),
  },
  "coverage metadata": {
    target: "service",
    run: ({ client, signal }) => getCoverageMetadata(client, "dem", { signal }),
  },
  "coverage subset": {
    target: "service",
    run: ({ client, signal }) => fetchCoverageSubset(client, "dem", { signal }),
  },
  "spatial analytics": {
    target: "service",
    writes: true,
    run: ({ client, signal }) => clusterCollection(client, "places", { algorithm: "kmeans", k: 2, signal }),
  },
  "language translation": {
    target: "service",
    writes: true,
    run: ({ client, signal }) => translateNaturalLanguageQuery(client, "parks", { endpoint: "/translate", signal }),
  },
  "gRPC-Web call": {
    target: "service",
    writes: true,
    run: ({ client, signal }) => callGrpcWebUnary(client, "/places.Service/Get", { data: new Uint8Array(), signal }),
  },
  "replica registration": {
    target: "service",
    writes: true,
    run: ({ client, signal }) => createReplica(client, "places", { replicaName: "field", layers: [0], signal }),
  },
} satisfies Record<string, RequestKind>;

export type RequestKindName = keyof typeof REQUEST_KINDS;

export const kindNames = (matches: (kind: RequestKind) => boolean): RequestKindName[] =>
  (Object.keys(REQUEST_KINDS) as RequestKindName[]).filter((name) => matches(REQUEST_KINDS[name]));

export async function sendRequestKind(
  name: RequestKindName,
  request: Omit<RequestContext, "client"> & { readonly options: HonuaOptions },
): Promise<void> {
  await using client = createHonua(request.options);
  await REQUEST_KINDS[name].run({ ...request, client });
}
