import { describe, expect, it } from "vitest";

import { FeatureLayerCompat } from "../src/client-compat/feature-layer.js";
import { PROTOCOL_DEFAULT_CAPABILITIES, type SourceDescriptor, createDataset } from "../src/contract/index.js";
import { HonuaClient } from "../src/core/client.js";
import { HonuaPageLimitError, HonuaResultTruncatedError } from "../src/core/page-limit.js";

const BASE_URL = "https://example.test";
const ITEMS_PATH = "/ogc/features/collections/items/items";
const HONOLULU = { lon: -157.85, lat: 21.3 };

function ogcSource(respond: (url: URL) => unknown) {
  const client = new HonuaClient({
    baseUrl: BASE_URL,
    retry: false,
    fetchFn: async (input) => {
      const url = new URL(String(input));
      return Response.json(url.pathname === ITEMS_PATH ? respond(url) : { links: [] });
    },
  });
  const descriptor: SourceDescriptor = {
    id: "items",
    protocol: "ogc-features",
    locator: { url: BASE_URL, collectionId: "items" },
    capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-features"],
  };
  return createDataset({
    id: "ds",
    client,
    capabilityPolicy: "degraded",
    skipCompatibilityCheck: true,
    sources: [descriptor],
  }).source("items")!;
}

function pointCollectionInRequestedAxisOrder(url: URL) {
  const latitudeFirst = url.searchParams.has("crs");
  const position = latitudeFirst ? [HONOLULU.lat, HONOLULU.lon] : [HONOLULU.lon, HONOLULU.lat];
  const line = latitudeFirst
    ? [
        [HONOLULU.lat, HONOLULU.lon],
        [HONOLULU.lat + 1, HONOLULU.lon + 2],
      ]
    : [
        [HONOLULU.lon, HONOLULU.lat],
        [HONOLULU.lon + 2, HONOLULU.lat + 1],
      ];
  return {
    type: "FeatureCollection",
    features: [
      { type: "Feature", id: 1, geometry: { type: "Point", coordinates: position }, properties: {} },
      { type: "Feature", id: 2, geometry: { type: "LineString", coordinates: line }, properties: {} },
    ],
    numberMatched: 2,
  };
}

describe("OGC Features source returns longitude-first positions for latitude-first CRSs", () => {
  it.each([4326, "4326", "EPSG:4326", "http://www.opengis.net/def/crs/EPSG/0/4326"])(
    "query with crs %s swaps the server's north-east positions",
    async (crs) => {
      const source = ogcSource(pointCollectionInRequestedAxisOrder);
      const result = await source.query({ crs });
      expect(result.features[0]?.geometry).toEqual({ type: "Point", coordinates: [HONOLULU.lon, HONOLULU.lat] });
    },
  );

  it("queryAll, stream and queryExtent agree with the default CRS answer", async () => {
    const source = ogcSource(pointCollectionInRequestedAxisOrder);
    const baseline = await source.queryAll();
    expect((await source.queryAll({ crs: 4326 })).features).toEqual(baseline.features);

    const streamed = [];
    for await (const page of source.stream({ crs: 4326 })) streamed.push(...page.features);
    expect(streamed).toEqual(baseline.features);

    expect((await source.queryExtent({ crs: 4326 })).extent).toEqual({
      xmin: HONOLULU.lon,
      ymin: HONOLULU.lat,
      xmax: HONOLULU.lon + 2,
      ymax: HONOLULU.lat + 1,
    });
  });
});

describe("OGC Features axis swap covers 3D and leaves projected CRSs alone", () => {
  it("swaps 3D EPSG:4979 positions and geometry and feature bounds", async () => {
    const source = ogcSource(() => ({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          id: 1,
          bbox: [21.3, -157.85, 5, 21.3, -157.85, 5],
          geometry: { type: "Point", bbox: [21.3, -157.85, 21.3, -157.85], coordinates: [21.3, -157.85, 5] },
          properties: {},
        },
      ],
    }));
    const [feature] = (await source.queryAll({ crs: "EPSG:4979" })).features;
    expect(feature?.geometry).toEqual({
      type: "Point",
      bbox: [-157.85, 21.3, -157.85, 21.3],
      coordinates: [-157.85, 21.3, 5],
    });
  });

  it("leaves projected CRS positions untouched", async () => {
    const source = ogcSource(() => ({
      type: "FeatureCollection",
      features: [{ type: "Feature", id: 1, geometry: { type: "Point", coordinates: [10, 20] }, properties: {} }],
    }));
    const result = await source.query({ crs: 3857 });
    expect(result.features[0]?.geometry).toEqual({ type: "Point", coordinates: [10, 20] });
  });
});

const MATCHED_BY_CAPPED_SERVER = 1_000_000;

function serverCappedAfterOnePage(url: URL) {
  const offset = Number(url.searchParams.get("offset") ?? "0");
  const limit = Number(url.searchParams.get("limit"));
  const features = Array.from({ length: limit }, (_, index) => ({
    type: "Feature",
    id: offset + index + 1,
    geometry: { type: "Point", coordinates: [0, 0] },
    properties: {},
  }));
  const links =
    offset === 0 ? [{ rel: "next", href: `${url.origin}${url.pathname}?offset=${limit}&limit=${limit}` }] : [];
  return { type: "FeatureCollection", features, links, numberMatched: MATCHED_BY_CAPPED_SERVER };
}

function linkedServer(input: {
  readonly offsetParam: string;
  readonly pageSizes: readonly number[];
  readonly matched: number;
}) {
  return (url: URL) => {
    const offset = Number(url.searchParams.get(input.offsetParam) ?? "0");
    const pageIndex = input.pageSizes.findIndex(
      (_, index) => input.pageSizes.slice(0, index).reduce((sum, size) => sum + size, 0) === offset,
    );
    const size = input.pageSizes[pageIndex] ?? 0;
    const features = Array.from({ length: size }, (_, index) => ({
      type: "Feature",
      id: offset + index + 1,
      geometry: null,
      properties: {},
    }));
    const links =
      pageIndex < input.pageSizes.length - 1
        ? [{ rel: "next", href: `${url.origin}${url.pathname}?${input.offsetParam}=${offset + size}` }]
        : [];
    return { type: "FeatureCollection", features, links, numberMatched: input.matched };
  };
}

function compatLayer(respond: (params: URLSearchParams) => unknown) {
  const client = new HonuaClient({
    baseUrl: BASE_URL,
    retry: false,
    fetchFn: async (input) => Response.json(respond(new URL(String(input)).searchParams)),
  });
  return new FeatureLayerCompat({ url: `${BASE_URL}/rest/services/Parcels/FeatureServer/0`, client });
}

describe("paging that the server cuts short fails instead of returning a partial result", () => {
  it("OGC queryAll and stream throw when next links stop while numberMatched reports more", async () => {
    const source = ogcSource(serverCappedAfterOnePage);
    const failure = await source.queryAll().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(HonuaResultTruncatedError);
    expect(failure).toMatchObject({ code: "core.result-truncated", itemsMatched: MATCHED_BY_CAPPED_SERVER });

    const streamed = (async () => {
      for await (const _page of source.stream()) {
        // reading every page is the assertion
      }
    })();
    await expect(streamed).rejects.toBeInstanceOf(HonuaResultTruncatedError);
  });
});

describe("OGC linked paging checks the read position against numberMatched", () => {
  it("OGC queryAll counts the read position from the next link's offset", async () => {
    const source = ogcSource(linkedServer({ offsetParam: "startIndex", pageSizes: [3, 3], matched: 6 }));
    expect((await source.queryAll()).features).toHaveLength(6);
  });

  it("OGC queryAll throws when the server shortens a linked page while numberMatched reports more", async () => {
    const source = ogcSource(linkedServer({ offsetParam: "offset", pageSizes: [3, 2], matched: 8 }));
    await expect(source.queryAll()).rejects.toMatchObject({ code: "core.result-truncated", itemsRead: 5 });
  });

  it("OGC queryAll throws when a linked page comes back empty while numberMatched reports more", async () => {
    const source = ogcSource(linkedServer({ offsetParam: "offset", pageSizes: [3, 0], matched: 8 }));
    await expect(source.queryAll()).rejects.toMatchObject({ code: "core.result-truncated", itemsRead: 3 });
  });
});

describe("bounded OGC reads fail only when they lack requested rows", () => {
  it("OGC queryAll with a limit returns the requested features from shortened pages", async () => {
    const source = ogcSource(linkedServer({ offsetParam: "offset", pageSizes: [3, 2], matched: 8 }));
    const result = await source.queryAll({ pagination: { limit: 5 } });
    expect(result.features).toHaveLength(5);
  });

  it("OGC queryAll with a limit throws when the server stops short of it", async () => {
    const source = ogcSource(linkedServer({ offsetParam: "offset", pageSizes: [3, 2], matched: 8 }));
    await expect(source.queryAll({ pagination: { limit: 6 } })).rejects.toMatchObject({
      code: "core.result-truncated",
      itemsRead: 5,
    });
  });

  it("OGC queryAll accepts a limited read the server can satisfy", async () => {
    const result = await ogcSource(serverCappedAfterOnePage).queryAll({ pagination: { limit: 4 } });
    expect(result.features).toHaveLength(4);
  });
});

describe("client-compat paging reports cut-short reads", () => {
  it("client-compat queryFeaturesAll honours onPageLimit: error", async () => {
    const layer = compatLayer((params) => ({
      features: [{ attributes: { objectid: Number(params.get("resultOffset") ?? "0") + 1 } }],
      exceededTransferLimit: true,
    }));
    await expect(layer.queryFeaturesAll({ pageSize: 1, maxPages: 2, onPageLimit: "error" })).rejects.toBeInstanceOf(
      HonuaPageLimitError,
    );
    expect(await layer.queryFeaturesAll({ pageSize: 1, maxPages: 2 })).toHaveLength(2);
  });

  it("client-compat queryFeaturesAll accepts a full last page the server marks complete", async () => {
    const layer = compatLayer(() => ({ features: [{ attributes: { objectid: 1 } }], exceededTransferLimit: false }));
    expect(await layer.queryFeaturesAll({ pageSize: 1, maxPages: 2, onPageLimit: "error" })).toHaveLength(1);
  });

  it("client-compat queryObjectIds throws when the server truncated the id list", async () => {
    const truncated = compatLayer(() => ({ objectIds: [1, 2, 3], exceededTransferLimit: true }));
    await expect(truncated.queryObjectIds()).rejects.toMatchObject({ code: "core.result-truncated", itemsRead: 3 });

    const complete = compatLayer(() => ({ objectIds: [1, 2, 3] }));
    expect(await complete.queryObjectIds()).toEqual([1, 2, 3]);
  });
});
