import { HonuaValidationError, createHonua, filter, isHonuaError } from "@honua/sdk";
import { aggregateCollection, bufferCollection, clusterCollection, spatialJoin } from "@honua/sdk/analytics";
import { computeRasterStats } from "@honua/sdk/cog";
import { fetchCoverageSubset, getCoverageMetadata, getCoverageSchema } from "@honua/sdk/coverages";
import {
  GRPC_WEB_DATA_FLAG,
  GRPC_WEB_TRAILER_FLAG,
  callGrpcWebUnary,
  decodeGrpcWebFrames,
  encodeGrpcWebFrame,
} from "@honua/sdk/grpc-web";
import { applyNaturalLanguageResult, translateNaturalLanguageQuery } from "@honua/sdk/nl";
import { compileODataFilter, queryODataCollection } from "@honua/sdk/odata";
import { createReplica, createReplicaStore, syncReplica, unregisterReplica } from "@honua/sdk/offline";
import { openZarrStore } from "@honua/sdk/zarr";
import type { Feature } from "geojson";
import { expect, it, vi } from "vitest";
import { webStorage } from "./support/web-storage.js";

function jsonRes(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

it("calls Honua Server OGC spatial analytics endpoints with exact routes and payloads", async () => {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const mockFetch: typeof globalThis.fetch = async (input, init) => {
    calls.push({ url: String(input), body: JSON.parse(String(init?.body ?? "{}")) });
    return jsonRes({
      type: "FeatureCollection",
      features: [],
      numberReturned: 0,
      metadata: { operation: "ok", inputTruncated: false, resultTruncated: false, maxInputFeatures: 10000 },
    });
  };
  const honua = createHonua({ baseUrl: "https://api.honua.io", fetch: mockFetch });
  await clusterCollection(honua, "parcels", {
    algorithm: "dbscan",
    eps: 250,
    minPoints: 4,
    returnHullPerCluster: true,
    filter: filter.gte("value", 100),
  });
  await spatialJoin(honua, "parcels", {
    joinLayerId: 7,
    predicate: "dwithin",
    distance: 100,
    carryFields: ["zone", "name"],
  });
  await bufferCollection(honua, "parcels", { distance: 500, unit: "meters", dissolve: true, groupByFields: ["zone"] });
  await aggregateCollection(honua, "parcels", { mode: "h3", resolution: 7, weightField: "value" });

  expect(calls[0].url).toBe("https://api.honua.io/ogc/features/collections/parcels/clusters");
  expect(calls[1].body).toMatchObject({
    joinLayerId: 7,
    predicate: "dwithin",
    distance: 100,
    carryFields: "zone,name",
  });
  expect(calls[2].url).toBe("https://api.honua.io/ogc/features/collections/parcels/buffer-aggregate");
  expect(calls[3].body).toMatchObject({ mode: "hex", resolution: 7, weightField: "value" });
  await honua.dispose();
});

it("computes raster band statistics with nodata filtering and histogram bins", () => {
  const band = new Float32Array([-9999, 10, 20, 30, 40, 50, Number.NaN, 60, 70, 80, 90, 100]);
  const stats = computeRasterStats(band, { nodata: -9999, bins: 5 });
  expect(stats.validCount).toBe(10);
  expect(stats.nodataCount).toBe(2);
  expect(stats.mean).toBeCloseTo(55, 5);
  expect(stats.p95).toBeCloseTo(95.5, 5);
  expect(stats.histogram).toHaveLength(5);
  const empty = computeRasterStats(new Uint8Array([0, 0]), { nodata: 0 });
  expect(empty.validCount).toBe(0);
  expect(empty.histogram).toEqual([]);
});

it("translates natural-language prompts and applies results to an ExplorationContext-like store", async () => {
  const mockFetch: typeof globalThis.fetch = async () =>
    jsonRes({
      summary: "High-value parcels in R-1",
      filter: filter.eq("zone", "R-1"),
      camera: { center: [-156.45, 20.82], zoom: 12 },
      basemap: "paper",
      layerVisibility: { flood: true },
      selectedFeatureId: "p-1",
    });
  const honua = createHonua({ baseUrl: "https://api.honua.io", fetch: mockFetch });
  const res = await translateNaturalLanguageQuery(honua, "Show high-value R-1 parcels", {
    endpoint: "/translate",
    collectionId: "parcels",
  });
  await expect(translateNaturalLanguageQuery(honua, "Show parcels")).rejects.toMatchObject({ kind: "capability" });
  const f1: Feature = {
    type: "Feature",
    id: "p-1",
    geometry: { type: "Point", coordinates: [-156.45, 20.82] },
    properties: {},
  };
  const [setFilter, setCamera, setBasemap, toggleLayer, selectFeature] = [vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn()];
  const applied = applyNaturalLanguageResult(
    { getSnapshot: () => ({ allFeatures: [f1] }), setFilter, setCamera, setBasemap, toggleLayer, selectFeature },
    res,
  );
  expect(applied.applied).toEqual(["filter", "camera", "basemap", "layers", "selection"]);
  expect(selectFeature).toHaveBeenCalledWith(f1, { openDrawer: true });
  await honua.dispose();
});

it("creates, synchronizes, persists checkpoints, and unregisters offline replicas", async () => {
  const urls: string[] = [];
  const mockFetch: typeof globalThis.fetch = async (input) => {
    const u = String(input);
    urls.push(u);
    if (u.endsWith("/createReplica")) return jsonRes({ replicaID: "rep-42", serverGen: 5, syncModel: "perReplica" });
    if (u.endsWith("/synchronizeReplica"))
      return jsonRes({
        success: true,
        serverGen: 9,
        edits: [{ id: 0, adds: 0, updates: 0, deletes: 0 }],
        conflicts: [],
      });
    return jsonRes({ success: true });
  };
  const honua = createHonua({ baseUrl: "https://api.honua.io", fetch: mockFetch });
  const store = createReplicaStore(honua, { user: "ana", storageKey: "test:replicas", storage: webStorage() });
  const cp = await createReplica(honua, "field-ops", { replicaName: "crew-1", layers: [0, 1], store });
  expect(cp.replicaId).toBe("rep-42");
  const synced = await syncReplica(honua, "field-ops", { replicaId: "rep-42", direction: "bidirectional", store });
  expect(synced.serverGen).toBe(9);
  const unreg = await unregisterReplica(honua, "field-ops", { replicaId: "rep-42", store });
  expect(unreg.unregistered).toBe(true);
  expect(store.get("rep-42")).toBeNull();
  expect(urls.map((u) => u.split("/").pop())).toEqual(["createReplica", "synchronizeReplica", "unRegisterReplica"]);
  await honua.dispose();
});

it("reads Zarr v3 metadata & chunks with both '/' and '.' separators", async () => {
  const requested: string[] = [];
  const makeFetch =
    (sep: string): typeof globalThis.fetch =>
    async (input) => {
      const u = String(input);
      requested.push(u);
      if (u.endsWith("/zarr.json")) {
        return jsonRes({
          zarr_format: 3,
          node_type: "array",
          shape: [64, 64],
          data_type: "float32",
          chunk_grid: { name: "regular", configuration: { chunk_shape: [32, 32] } },
          chunk_key_encoding: { name: "default", configuration: { separator: sep } },
        });
      }
      if (u.endsWith(`/c${sep}0${sep}1`)) return new Response(new Uint8Array([1, 2, 3, 4]));
      return new Response("Not Found", { status: 404 });
    };

  const slashStore = await openZarrStore(createHonua({ fetch: makeFetch("/") }), "https://cdn.honua.io/sst.zarr");
  expect([...(await slashStore.readChunk("", [0, 1]))]).toEqual([1, 2, 3, 4]);
  expect(requested.at(-1)).toBe("https://cdn.honua.io/sst.zarr/c/0/1");

  const dotStore = await openZarrStore(createHonua({ fetch: makeFetch(".") }), "https://cdn.honua.io/dot.zarr");
  expect([...(await dotStore.readChunk("", [0, 1]))]).toEqual([1, 2, 3, 4]);
  expect(requested.at(-1)).toBe("https://cdn.honua.io/dot.zarr/c.0.1");
});

it("queries OGC API Coverages metadata, schema and subsets", async () => {
  const covUrls: string[] = [];
  const covClient = createHonua({
    baseUrl: "https://api.honua.io",
    fetch: async (input) => {
      covUrls.push(String(input));
      return jsonRes({ type: "Coverage", domain: { axes: { x: {}, y: {} } } });
    },
  });
  await getCoverageMetadata(covClient, "dem");
  await getCoverageSchema(covClient, "dem");
  const sub = await fetchCoverageSubset(covClient, "dem", {
    bbox: [-156.7, 20.6, -156.0, 21.0],
    subset: { Lat: [20.6, 21.0] },
    properties: ["elevation"],
  });
  expect(sub.json?.type).toBe("Coverage");
  const coverage = "https://api.honua.io/ogc/coverages/collections/dem";
  expect(covUrls.map((url) => url.split("?")[0])).toEqual([coverage, `${coverage}/schema`, `${coverage}/coverage`]);
  expect(covUrls[2]).toContain("subset=Lat%2820.6%3A21%29");
  await covClient.dispose();
});

it("compiles OData v4 LIKE predicates faithfully and queries collections", async () => {
  expect(compileODataFilter(filter.like("name", "Alpha%"))).toBe("startswith(name,'Alpha')");
  expect(compileODataFilter(filter.like("name", "%Beta"))).toBe("endswith(name,'Beta')");
  expect(compileODataFilter(filter.like("name", "%Mid%"))).toBe("contains(name,'Mid')");
  expect(compileODataFilter(filter.like("name", "Exact"))).toBe("name eq 'Exact'");
  expect(() => compileODataFilter(filter.like("name", "A%B"))).toThrow(HonuaValidationError);
  expect(() => compileODataFilter(filter.like("name", "A_B"))).toThrow(HonuaValidationError);

  const odataFetch: typeof globalThis.fetch = async (input) => {
    expect(String(input)).toContain("%24top=10");
    return jsonRes({
      "@odata.count": 1,
      value: [
        {
          id: "o-1",
          name: "Parcel A",
          "geometry@odata.type": "#Edm.GeometryPoint",
          geometry: { type: "Point", coordinates: [-156.45, 20.82] },
        },
      ],
    });
  };
  const res = await queryODataCollection(
    createHonua({ baseUrl: "https://api.honua.io", fetch: odataFetch }),
    "Parcels",
    {
      filter: filter.and(filter.eq("zone", "R-1"), filter.gte("acres", 2)),
      select: ["id", "name"],
      top: 10,
      count: true,
    },
  );
  expect(res.features[0].id).toBe("o-1");
  expect(res.features[0].properties).toEqual({ id: "o-1", name: "Parcel A" });
  expect(res.count).toBe(1);
});

it("frames and executes unary gRPC-Web binary calls and surfaces grpc-status errors", async () => {
  const reqPayload = new Uint8Array([10, 20, 30]);
  const dataFrame = encodeGrpcWebFrame(new Uint8Array([99, 100]), GRPC_WEB_DATA_FLAG);
  const trailerFrame = encodeGrpcWebFrame(
    new TextEncoder().encode("grpc-status: 0\r\ngrpc-message: OK\r\n"),
    GRPC_WEB_TRAILER_FLAG,
  );
  const combined = new Uint8Array(dataFrame.length + trailerFrame.length);
  combined.set(dataFrame, 0);
  combined.set(trailerFrame, dataFrame.length);
  const decoded = decodeGrpcWebFrames(combined);
  expect([...decoded.messages[0]]).toEqual([99, 100]);

  const unary = await callGrpcWebUnary(
    createHonua({ baseUrl: "https://api.honua.io", fetch: async () => new Response(combined, { status: 200 }) }),
    "/honua.v1.FeatureService/QueryFeatures",
    reqPayload,
  );
  expect([...unary.data]).toEqual([99, 100]);

  const errTrailer = encodeGrpcWebFrame(
    new TextEncoder().encode("grpc-status: 7\r\ngrpc-message: denied\r\n"),
    GRPC_WEB_TRAILER_FLAG,
  );
  await expect(
    callGrpcWebUnary(
      createHonua({ baseUrl: "https://api.honua.io", fetch: async () => new Response(errTrailer, { status: 200 }) }),
      "/svc/Method",
      reqPayload,
    ),
  ).rejects.toSatisfy((err: unknown) => isHonuaError(err) && err.code === "honua.grpc.7");
});
