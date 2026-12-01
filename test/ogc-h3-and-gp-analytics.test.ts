import { describe, expect, it, vi } from "vitest";
import { CrsReference, HonuaClient, LayerReference, OGC_ANALYTICS_PROCESS_IDS } from "../src/honua.js";

const SAMPLE_FC = {
  type: "FeatureCollection" as const,
  features: [{ type: "Feature", geometry: { type: "Point", coordinates: [-122.4, 37.7] }, properties: { pop: 10 } }],
};

function makeJsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } });
}

function makeProcessesHarness() {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const fetchFn = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    calls.push({ url, body });
    return makeJsonResponse({ result: { type: "FeatureCollection", features: [] } });
  });
  const client = new HonuaClient({ baseUrl: "https://honua.example", fetchFn });
  return { processes: client.ogcProcesses({ capabilityPolicy: "advertised" }), calls };
}

describe("OGC API Features /h3 (queryH3)", () => {
  it("queries GET /ogc/features/collections/{id}/h3 via HonuaOgcFeatures and collection handle", async () => {
    const urls: string[] = [];
    const fetchFn = vi.fn<typeof fetch>(async (input) => {
      urls.push(String(input));
      return new Response(
        JSON.stringify({
          type: "FeatureCollection",
          numberReturned: 1,
          features: [
            {
              type: "Feature",
              geometry: { type: "Polygon", coordinates: [] },
              properties: { h3Index: "872830828ffffff", count: 4 },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/geo+json" } },
      );
    });
    const client = new HonuaClient({ baseUrl: "https://honua.example", fetchFn });
    const res1 = await client.ogcFeatures().queryH3({ collectionId: "parcels", resolution: 7 });
    const res2 = await client.ogcFeatures().collection("parcels").queryH3({ resolution: 9 });
    expect(res1.features).toHaveLength(1);
    expect(res2.numberReturned).toBe(1);
    expect(urls[0]).toBe("https://honua.example/ogc/features/collections/parcels/h3?resolution=7");
    expect(urls[1]).toBe("https://honua.example/ogc/features/collections/parcels/h3?resolution=9");
  });

  it("rejects out-of-range or non-integer H3 resolutions before issuing a request", async () => {
    const fetchFn = vi.fn<typeof fetch>();
    const client = new HonuaClient({ baseUrl: "https://honua.example", fetchFn });
    await expect(client.queryOgcH3({ collectionId: "parcels", resolution: -1 })).rejects.toThrow(/0 and 15/);
    await expect(client.queryOgcH3({ collectionId: "parcels", resolution: 16 })).rejects.toThrow(/0 and 15/);
    await expect(client.queryOgcH3({ collectionId: "parcels", resolution: 5.5 })).rejects.toThrow(/0 and 15/);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe("HonuaOgcProcesses vector analytics", () => {
  it("dispatches all 6 vector analytics wrappers with exact BuiltInProcessCatalog process IDs", async () => {
    const { processes, calls } = makeProcessesHarness();
    await processes.spatialJoin(SAMPLE_FC, SAMPLE_FC, { predicate: "contains", statistics: "pop:sum" });
    await processes.summarize(SAMPLE_FC, { caseFields: ["zone", "kind"], statistics: "pop:sum;pop:mean" });
    await processes.near(SAMPLE_FC, SAMPLE_FC, { nearIdField: "fid", searchRadius: 250 });
    await processes.cluster(SAMPLE_FC, { algorithm: "dbscan", eps: 100, minPoints: 3 });
    await processes.density(SAMPLE_FC, { cellSize: 500, mode: "hex", weightField: "pop" });
    await processes.hotspot(SAMPLE_FC, { field: "pop", distanceBand: 1000 });

    const ids = calls.map((c) => c.url.split("/ogc/processes/processes/")[1]?.split("/execution")[0]);
    expect(ids).toEqual([
      OGC_ANALYTICS_PROCESS_IDS.spatialJoin,
      OGC_ANALYTICS_PROCESS_IDS.summarize,
      OGC_ANALYTICS_PROCESS_IDS.near,
      OGC_ANALYTICS_PROCESS_IDS.cluster,
      OGC_ANALYTICS_PROCESS_IDS.density,
      OGC_ANALYTICS_PROCESS_IDS.hotspot,
    ]);
    const inputs = calls.map((c) => c.body.inputs as Record<string, unknown>);
    expect(
      inputs.map((i) => i.predicate ?? i.caseFields ?? i.searchRadius ?? i.algorithm ?? i.cellSize ?? i.distanceBand),
    ).toEqual(["contains", "zone,kind", "250", "dbscan", "500", "1000"]);
  });
});

describe("HonuaOgcProcesses raster analytics", () => {
  it("dispatches all 6 raster and surface analytics wrappers with verified inputs", async () => {
    const { processes, calls } = makeProcessesHarness();
    await processes.zonalStatistics({ rasterId: 7 }, SAMPLE_FC, { band: 1, statistics: ["mean", "max"] });
    await processes.mapAlgebra(["QUFB", "QkJC"], "(A-B)/(A+B)", { dataType: "Float32", noData: -9999 });
    await processes.spectralIndex("NDVI", { nir: "TklS", red: "UkVE" }, { noData: -1 });
    await processes.viewshed(
      { layerId: "dem" },
      { observerX: 10, observerY: 20, observerHeight: 2, maxDistance: 5000 },
    );
    await processes.slope("REVNCg==", { units: "percent", zFactor: 1.5 });
    await processes.contour({ rasterId: 9 }, 10, { base: 0 });

    const ids = calls.map((c) => c.url.split("/ogc/processes/processes/")[1]?.split("/execution")[0]);
    expect(ids).toEqual([
      "raster.zonal-statistics",
      "raster.map-algebra",
      "raster.spectral-index",
      "surface.viewshed",
      "surface.slope",
      "surface.contour",
    ]);
    const inputs = calls.map((c) => c.body.inputs as Record<string, unknown>);
    expect([
      inputs[0]?.rasterId,
      inputs[0]?.statistics,
      inputs[1]?.sources,
      inputs[2]?.index,
      inputs[3]?.observerX,
      inputs[4]?.units,
      inputs[5]?.interval,
    ]).toEqual(["7", "mean,max", "QUFB|QkJC", "NDVI", "10", "percent", "10"]);
  });
});

describe("HonuaOgcProcessChain analytics", () => {
  it("supports chaining spatialJoin, cluster, and summarize on HonuaOgcProcessChain", async () => {
    const { processes, calls } = makeProcessesHarness();
    const result = await processes
      .chain(SAMPLE_FC)
      .spatialJoin(SAMPLE_FC, { predicate: "intersects" })
      .cluster({ algorithm: "kmeans", k: 3 })
      .summarize({ caseFields: ["CLUSTER_ID"], statistics: "pop:sum" })
      .run();
    expect(result.steps).toHaveLength(3);
    expect(calls.map((c) => c.url.split("/ogc/processes/processes/")[1]?.split("/execution")[0])).toEqual([
      "analytics.spatial-join-managed",
      "analytics.cluster-managed",
      "statistics.summarize",
    ]);
  });
});

describe("HonuaOgcProcesses managed analytics metadata stripping", () => {
  it("omits undeclared sourceCrs, outSrid, and where on managed analytics calls", async () => {
    const { processes, calls } = makeProcessesHarness();
    const layer = new LayerReference({
      kind: "inlineGeoJson",
      inlineGeoJson: SAMPLE_FC,
      crs: CrsReference.fromEpsg(3857),
      outputCrs: CrsReference.fromEpsg(4326),
      where: "pop > 5",
    });
    await processes.cluster(layer, { algorithm: "dbscan", eps: 50 });
    await processes.spatialJoin(layer, SAMPLE_FC, { predicate: "intersects" });
    for (const call of calls) {
      const inputs = call.body.inputs as Record<string, unknown>;
      expect(inputs.input).toBeDefined();
      expect(inputs.sourceCrs).toBeUndefined();
      expect(inputs.outSrid).toBeUndefined();
      expect(inputs.where).toBeUndefined();
    }
  });
});
