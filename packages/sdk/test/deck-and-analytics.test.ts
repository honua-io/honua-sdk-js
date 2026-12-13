import { createHonua, filter, isHonuaError } from "@honua/sdk";
import { aggregateCollection, bufferCollection, clusterCollection, spatialJoin } from "@honua/sdk/analytics";
import { computeRasterStats } from "@honua/sdk/cog";
import {
  fetchCoverageSubset,
  getCoverageDomainSet,
  getCoverageMetadata,
  getCoverageRangeType,
} from "@honua/sdk/coverages";
import {
  type DeckPickingInfo,
  arcLayer,
  bindDeckToContext,
  createDeckOverlay,
  createTripsAnimator,
  h3Layer,
  hexToRgba,
  hexbinLayer,
  paletteToRgba,
  quadbinLayer,
  quadbinToBBox,
  quadbinToTile,
  resolveH3Resolution,
  tileToQuadbin,
  tripsLayer,
} from "@honua/sdk/deck";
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
import { openZarrStore, readZarrChunk } from "@honua/sdk/zarr";
import type { Feature } from "geojson";
import { describe, expect, it, vi } from "vitest";

function jsonRes(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

describe("@honua/sdk/deck", () => {
  it("converts hex colors & Honua editorial palettes into RGBA tuples and resolves H3/Quadbin indices", () => {
    expect(hexToRgba("#d66848")).toEqual([214, 104, 72, 255]);
    expect(hexToRgba("#0f8", 180)).toEqual([0, 255, 136, 180]);
    expect(hexToRgba("#11223380")).toEqual([17, 34, 51, 128]);

    const ink = paletteToRgba("ink-vermilion", 3, 200);
    expect(ink).toHaveLength(3);
    expect(ink[0][3]).toBe(200);

    expect(resolveH3Resolution(0)).toBe(0);
    expect(resolveH3Resolution(10)).toBe(5);
    expect(resolveH3Resolution(22)).toBe(11);
    expect(resolveH3Resolution(18, { minRes: 2, maxRes: 8, offset: 1 })).toBe(8);

    const qb = tileToQuadbin(10, 21, 6);
    expect(quadbinToTile(qb)).toEqual({ x: 10, y: 21, z: 6 });
    expect(quadbinToTile(qb.toString(16))).toEqual({ x: 10, y: 21, z: 6 });
    const [w, s, e, n] = quadbinToBBox(qb);
    expect(w).toBeLessThan(e);
    expect(s).toBeLessThan(n);
  });

  it("builds declarative descriptors and instantiated deck.gl layers for all 5 layer families", () => {
    const arc = arcLayer({
      data: [{ from: [-156.5, 20.8], to: [-156.3, 20.9], v: 10 }],
      getSourcePosition: (d) => d.from,
      getTargetPosition: (d) => d.to,
      valueField: "v",
      palette: "ink-vermilion",
      greatCircle: true,
      tilt: 15,
    });
    expect(arc).toMatchObject({ __honuaDeckLayer: true, type: "ArcLayer" });
    expect((arc as { props: Record<string, unknown> }).props.greatCircle).toBe(true);
    expect((arc as { props: Record<string, unknown> }).props.getTilt).toBe(15);

    const trips = tripsLayer({
      data: [{ path: [[-156.5, 20.8]], ts: [0] }],
      getPath: (d) => d.path,
      getTimestamps: (d) => d.ts,
      currentTime: 42,
      trailLength: 120,
      palette: "cyan-glow",
    });
    expect(trips).toMatchObject({ __honuaDeckLayer: true, type: "TripsLayer" });

    const h3 = h3Layer({
      data: [{ h3: "85283473fffffff", count: 25 }],
      valueField: "count",
      extruded: true,
      elevationScale: 10,
      palette: "marine-phosphor",
    });
    expect(h3).toMatchObject({ __honuaDeckLayer: true, type: "H3HexagonLayer" });

    class FakeQuadbin {
      constructor(public readonly props: Record<string, unknown>) {}
    }
    const qbInst = quadbinLayer({
      data: [{ quadbin: tileToQuadbin(1, 2, 4), value: 9 }],
      valueField: "value",
      LayerCtor: FakeQuadbin,
    });
    expect(qbInst).toBeInstanceOf(FakeQuadbin);

    const hexbin = hexbinLayer({
      data: [{ lng: -156.45, lat: 20.82 }],
      radius: 250,
      coverage: 0.9,
      palette: "parchment-ochre",
    });
    expect(hexbin).toMatchObject({ __honuaDeckLayer: true, type: "HexagonLayer" });
  });

  it("animates trips frames and pauses continuous loop under prefers-reduced-motion", () => {
    const frames: number[] = [];
    let nextCb: FrameRequestCallback | null = null;
    const anim = createTripsAnimator({
      loopLength: 100,
      speed: 50,
      onFrame: (t) => frames.push(t),
      respectReducedMotion: false,
      now: () => 0,
      raf: (cb) => {
        nextCb = cb;
        return 1;
      },
      caf: vi.fn(),
    });
    anim.start();
    expect(anim.running).toBe(true);
    nextCb?.(1000);
    expect(frames[0]).toBeCloseTo(50, 2);
    anim.seek(15);
    expect(anim.currentTime).toBe(15);
    expect(anim.toggle()).toBe(false);
    anim.dispose();
  });

  it("attaches interleaved MapboxOverlay, re-renders on context changes, syncs picked selection, and disposes cleanly", async () => {
    let lastProps: Record<string, unknown> = {};
    const finalize = vi.fn();
    class MockOverlay {
      constructor(props: Record<string, unknown>) {
        lastProps = props;
      }
      setProps(props: Record<string, unknown>) {
        lastProps = { ...lastProps, ...props };
      }
      pickObject = vi.fn(() => ({ object: { id: "f-2" }, index: 1 }));
      finalize = finalize;
    }

    const addControl = vi.fn();
    const removeControl = vi.fn();
    const mapEl = { map: { addControl, removeControl } };

    const handle = await createDeckOverlay(mapEl, { Overlay: MockOverlay, initialLayers: [] });
    expect(addControl).toHaveBeenCalledTimes(1);
    expect(lastProps.interleaved).toBe(true);
    expect(handle.pickObject({ x: 10, y: 20 })?.index).toBe(1);
    handle.dispose();
    expect(removeControl).toHaveBeenCalledTimes(1);
    expect(finalize).toHaveBeenCalledTimes(1);

    const listeners = new Set<(s: { filter: string }) => void>();
    let snap = { filter: "all" };
    const features: Feature[] = [
      { type: "Feature", id: "f-1", geometry: { type: "Point", coordinates: [-156.5, 20.8] }, properties: { v: 1 } },
      { type: "Feature", id: "f-2", geometry: { type: "Point", coordinates: [-156.4, 20.9] }, properties: { v: 9 } },
    ];
    const selectFeature = vi.fn();
    const ctx = {
      subscribe: (fn: (s: { filter: string }) => void) => {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
      getSnapshot: () => snap,
      getVisibleFeatures: () => features,
      selectFeature,
    };

    const bound = await bindDeckToContext(mapEl, ctx, (_s, vis) => [hexbinLayer({ data: vis, radius: 300 })], {
      Overlay: MockOverlay,
    });
    expect((lastProps.layers as unknown[]).length).toBe(1);

    snap = { filter: "high" };
    for (const l of listeners) l(snap);
    expect((lastProps.layers as unknown[]).length).toBe(1);

    (lastProps.onClick as (info: DeckPickingInfo) => void)({ object: { id: "f-2" } });
    expect(selectFeature).toHaveBeenCalledWith(features[1], { openDrawer: true });

    bound.dispose();
    expect(listeners.size).toBe(0);
  });
});

describe("@honua/sdk/analytics & @honua/sdk/cog computeRasterStats", () => {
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
    await bufferCollection(honua, "parcels", {
      distance: 500,
      unit: "meters",
      dissolve: true,
      groupByFields: ["zone"],
    });
    await aggregateCollection(honua, "parcels", {
      mode: "h3",
      resolution: 7,
      weightField: "value",
    });

    expect(calls[0].url).toBe("https://api.honua.io/ogc/features/collections/parcels/clusters");
    expect(calls[0].body).toMatchObject({ algorithm: "dbscan", eps: 250, minPoints: 4, returnHullPerCluster: true });
    expect(calls[1].url).toBe("https://api.honua.io/ogc/features/collections/parcels/spatial-join");
    expect(calls[1].body).toMatchObject({
      joinLayerId: 7,
      predicate: "dwithin",
      distance: 100,
      carryFields: "zone,name",
    });
    expect(calls[2].url).toBe("https://api.honua.io/ogc/features/collections/parcels/buffer-aggregate");
    expect(calls[2].body).toMatchObject({ distance: 500, unit: "meters", dissolve: true, groupByFields: "zone" });
    expect(calls[3].url).toBe("https://api.honua.io/ogc/features/collections/parcels/density");
    expect(calls[3].body).toMatchObject({ mode: "hex", resolution: 7, weightField: "value" });
    await honua.dispose();
  });

  it("computes raster band statistics with nodata filtering and histogram bins", () => {
    const band = new Float32Array([-9999, 10, 20, 30, 40, 50, Number.NaN, 60, 70, 80, 90, 100]);
    const stats = computeRasterStats(band, { nodata: -9999, bins: 5 });
    expect(stats.count).toBe(12);
    expect(stats.validCount).toBe(10);
    expect(stats.nodataCount).toBe(2);
    expect(stats.min).toBe(10);
    expect(stats.max).toBe(100);
    expect(stats.mean).toBeCloseTo(55, 5);
    expect(stats.p50).toBeCloseTo(55, 5);
    expect(stats.p95).toBeCloseTo(95.5, 5);
    expect(stats.histogram).toHaveLength(5);
    expect(stats.histogram.reduce((s, b) => s + b.count, 0)).toBe(10);

    const empty = computeRasterStats(new Uint8Array([0, 0]), { nodata: 0 });
    expect(empty.validCount).toBe(0);
    expect(empty.histogram).toEqual([]);
  });
});

describe("@honua/sdk/nl, offline replica sync, and specialty transports (zarr, coverages, odata, grpc-web)", () => {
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
    const res = await translateNaturalLanguageQuery(honua, "Show high-value R-1 parcels", { collectionId: "parcels" });
    expect(res.summary).toBe("High-value parcels in R-1");

    const f1: Feature = {
      type: "Feature",
      id: "p-1",
      geometry: { type: "Point", coordinates: [-156.45, 20.82] },
      properties: {},
    };
    const setFilter = vi.fn();
    const setCamera = vi.fn();
    const setBasemap = vi.fn();
    const toggleLayer = vi.fn();
    const selectFeature = vi.fn();
    const applied = applyNaturalLanguageResult(
      { getSnapshot: () => ({ allFeatures: [f1] }), setFilter, setCamera, setBasemap, toggleLayer, selectFeature },
      res,
    );
    expect(applied.applied).toEqual(["filter", "camera", "basemap", "layers", "selection"]);
    expect(setFilter).toHaveBeenCalledWith("nl", filter.eq("zone", "R-1"), { label: "High-value parcels in R-1" });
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
        return jsonRes({ success: true, serverGen: 9, edits: [{ id: 0 }], conflicts: [] });
      return jsonRes({ success: true });
    };

    const backing = new Map<string, string>();
    const store = createReplicaStore({
      storageKey: "test:replicas",
      storage: {
        getItem: (k) => backing.get(k) ?? null,
        setItem: (k, v) => backing.set(k, v),
        removeItem: (k) => backing.delete(k),
      },
    });
    const honua = createHonua({ baseUrl: "https://api.honua.io", fetch: mockFetch });
    const cp = await createReplica(honua, "field-ops", { replicaName: "crew-1", layers: [0, 1], store });
    expect(cp.replicaId).toBe("rep-42");
    expect(store.get("rep-42")?.serverGen).toBe(5);

    const synced = await syncReplica(honua, "field-ops", { replicaId: "rep-42", direction: "bidirectional", store });
    expect(synced.serverGen).toBe(9);
    expect(store.get("rep-42")?.serverGen).toBe(9);

    const unreg = await unregisterReplica(honua, "field-ops", "rep-42", { store });
    expect(unreg.unregistered).toBe(true);
    expect(store.get("rep-42")).toBeNull();
    expect(urls.map((u) => u.split("/").pop())).toEqual(["createReplica", "synchronizeReplica", "unRegisterReplica"]);
    await honua.dispose();
  });

  it("reads Zarr v3 metadata & chunks, OGC API Coverages, OData v4 collections, and gRPC-Web binary frames", async () => {
    // 1. Zarr v3
    const zarrFetch: typeof globalThis.fetch = async (input) => {
      const u = String(input);
      if (u.endsWith("/zarr.json")) {
        return jsonRes({
          zarr_format: 3,
          node_type: "array",
          shape: [64, 64],
          data_type: "float32",
          chunk_grid: { name: "regular", configuration: { chunk_shape: [32, 32] } },
          chunk_key_encoding: { name: "default", configuration: { separator: "/" } },
        });
      }
      if (u.endsWith("/c/0/1")) return new Response(new Uint8Array([1, 2, 3, 4]));
      return new Response("Not Found", { status: 404 });
    };
    const store = await openZarrStore("https://cdn.honua.io/sst.zarr", { fetch: zarrFetch });
    expect(store.format).toBe(3);
    expect(store.arrays[""].shape).toEqual([64, 64]);
    const chunk = await readZarrChunk(store, "", [0, 1]);
    expect([...chunk]).toEqual([1, 2, 3, 4]);

    // 2. OGC API Coverages
    const covUrls: string[] = [];
    const covFetch: typeof globalThis.fetch = async (input) => {
      covUrls.push(String(input));
      return jsonRes({ type: "Coverage", domain: { axes: { x: {}, y: {} } } });
    };
    const covClient = createHonua({ baseUrl: "https://api.honua.io", fetch: covFetch });
    await getCoverageMetadata(covClient, "dem");
    await getCoverageDomainSet(covClient, "dem");
    await getCoverageRangeType(covClient, "dem");
    const sub = await fetchCoverageSubset(covClient, "dem", {
      bbox: [-156.7, 20.6, -156.0, 21.0],
      subset: { Lat: [20.6, 21.0] },
      properties: ["elevation"],
    });
    expect(sub.json?.type).toBe("Coverage");
    expect(covUrls[3]).toContain("subset=Lat%2820.6%3A21%29");

    // 3. OData v4
    expect(compileODataFilter(filter.and(filter.eq("zone", "R-1"), filter.gte("acres", 2)))).toBe(
      "(zone eq 'R-1' and acres ge 2)",
    );
    const odataFetch: typeof globalThis.fetch = async (input) => {
      expect(String(input)).toContain("%24top=10");
      return jsonRes({
        "@odata.count": 1,
        value: [{ id: "o-1", name: "Parcel A", geometry: { type: "Point", coordinates: [-156.45, 20.82] } }],
      });
    };
    const odataRes = await queryODataCollection(
      createHonua({ baseUrl: "https://api.honua.io", fetch: odataFetch }),
      "Parcels",
      { filter: filter.eq("zone", "R-1"), select: ["id", "name"], top: 10, count: true },
    );
    expect(odataRes.features).toHaveLength(1);
    expect(odataRes.features[0].id).toBe("o-1");
    expect(odataRes.count).toBe(1);

    // 4. gRPC-Web binary framing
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
    expect(decoded.trailers["grpc-status"]).toBe("0");

    const grpcFetch: typeof globalThis.fetch = async (_u, init) => {
      expect((init?.headers as Record<string, string>)["Content-Type"]).toBe("application/grpc-web+proto");
      return new Response(combined, { status: 200, headers: { "Content-Type": "application/grpc-web+proto" } });
    };
    const unary = await callGrpcWebUnary(
      createHonua({ baseUrl: "https://api.honua.io", fetch: grpcFetch }),
      "/honua.v1.FeatureService/QueryFeatures",
      reqPayload,
    );
    expect([...unary.data]).toEqual([99, 100]);

    const errTrailer = encodeGrpcWebFrame(
      new TextEncoder().encode("grpc-status: 7\r\ngrpc-message: denied\r\n"),
      GRPC_WEB_TRAILER_FLAG,
    );
    const grpcErrFetch: typeof globalThis.fetch = async () => new Response(errTrailer, { status: 200 });
    await expect(
      callGrpcWebUnary(
        createHonua({ baseUrl: "https://api.honua.io", fetch: grpcErrFetch }),
        "/svc/Method",
        reqPayload,
      ),
    ).rejects.toSatisfy((err: unknown) => isHonuaError(err) && err.code === "honua.grpc.7");

    await covClient.dispose();
  });
});
