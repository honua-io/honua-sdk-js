import { expect, it, vi } from "vitest";

import { HonuaClient, createHonua } from "../src/index.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function geoServicesLayerMetadata(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 0,
    name: "Placements",
    type: "Feature Layer",
    geometryType: "esriGeometryPoint",
    capabilities: "Query",
    supportedQueryFormats: "JSON",
    objectIdField: "OBJECTID",
    advancedQueryCapabilities: { supportsPagination: true },
    fields: [{ name: "OBJECTID", type: "esriFieldTypeOID", alias: "OBJECTID" }],
    ...overrides,
  };
}

function createFluentDiscoveryFetch(): typeof fetch {
  return async (input) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.pathname.endsWith("/rest/services/parcels/FeatureServer/0")) {
      return jsonResponse(geoServicesLayerMetadata({ hasZ: false, hasM: false }));
    }
    if (url.pathname === "/ogc/features") {
      return jsonResponse({ links: [{ rel: "data", href: "https://gis.test/ogc/features/collections" }] });
    }
    if (url.pathname === "/ogc/features/conformance") {
      return jsonResponse({ conformsTo: ["http://www.opengis.net/spec/ogcapi-features-1/1.0/conf/core"] });
    }
    if (url.pathname === "/ogc/features/collections") {
      return jsonResponse({ collections: [{ id: "roads", title: "Roads" }] });
    }
    return jsonResponse({}, 404);
  };
}

async function captureWireParams(metadata: Record<string, unknown>, query?: { includeGeometry?: boolean }) {
  const queries: URLSearchParams[] = [];
  const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.pathname.endsWith("/FeatureServer/0")) {
      return jsonResponse(metadata);
    }
    if (url.pathname.endsWith("/FeatureServer/0/query")) {
      queries.push(url.searchParams);
      return jsonResponse({ features: [], exceededTransferLimit: false });
    }
    return jsonResponse({}, 404);
  });

  const honua = createHonua();
  try {
    const conn = await honua.connect("https://gis.test/rest/services/Scene/FeatureServer/0", {
      authorizationScopeFingerprint: "test-scope",
      clientOptions: { fetchFn, transport: "rest" },
    });
    const inspection = await conn.inspect();
    await conn.source().query(query);
    return { params: queries[0]!, diagnostics: inspection.diagnostics };
  } finally {
    await honua.dispose();
  }
}

it("exposes layer() and collection() shorthands on HonuaClient", async () => {
  const urls: string[] = [];
  const fetchFn: typeof fetch = async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    urls.push(url);
    if (url.includes("/FeatureServer/2/query")) {
      return jsonResponse({ features: [{ attributes: { OBJECTID: 1, name: "A" } }] });
    }
    if (url.includes("/ogc/features/collections/parcels/items")) {
      return jsonResponse({ type: "FeatureCollection", features: [] });
    }
    return jsonResponse({});
  };

  const client = new HonuaClient({ baseUrl: "https://gis.test", fetchFn });
  const layerResult = await client.layer<{ OBJECTID: number; name: string }>("cadastre", 2).queryFeatures({
    where: "1=1",
  });
  expect(layerResult.features).toHaveLength(1);

  const collectionResult = await client.collection("parcels").items({ limit: 5 });
  expect(collectionResult.features).toEqual([]);
  expect(urls.some((u) => u.includes("/rest/services/cadastre/FeatureServer/2/query"))).toBe(true);
  expect(urls.some((u) => u.includes("/ogc/features/collections/parcels/items"))).toBe(true);
});

it("exposes layer() and collection() on createHonua({ baseUrl }) and connections", async () => {
  const fetchFn = createFluentDiscoveryFetch();
  const honua = createHonua({ baseUrl: "https://gis.test" });
  try {
    const layerConn = await honua.layer("parcels", 0, {
      authorizationScopeFingerprint: "test-scope",
      clientOptions: { fetchFn, transport: "rest" },
    });
    expect(layerConn.layer(0).descriptor.id).toBe("0");

    const collConn = await honua.collection("roads", {
      authorizationScopeFingerprint: "test-scope",
      clientOptions: { fetchFn, transport: "rest" },
    });
    expect(collConn.collection("roads").descriptor.id).toBe("roads");
  } finally {
    await honua.dispose();
  }
});

it("fails closed when layer() or collection() lacks baseUrl or serviceId traverses paths", async () => {
  const noBase = createHonua();
  const withBase = createHonua({ baseUrl: "https://gis.test" });
  try {
    await expect(noBase.layer("parcels", 0)).rejects.toThrow(/baseUrl/);
    await expect(noBase.collection("roads")).rejects.toThrow(/baseUrl/);
    await expect(withBase.layer("../admin", 0)).rejects.toThrow(/path segments/);
    await expect(withBase.layer("./parcels", 0)).rejects.toThrow(/path segments/);
    await expect(withBase.layer("folder//parcels", 0)).rejects.toThrow(/path segments/);
  } finally {
    await noBase.dispose();
    await withBase.dispose();
  }
});

it("GeoServices Source.query sends returnZ=true for xyz layers and omits returnM", async () => {
  const { params, diagnostics } = await captureWireParams(geoServicesLayerMetadata({ hasZ: true, hasM: false }), {
    includeGeometry: true,
  });
  expect(params.get("returnZ")).toBe("true");
  expect(params.get("returnM")).toBeNull();
  expect(diagnostics.some((d) => d.code === "geometry-layout-unknown")).toBe(false);
});

it("GeoServices Source.query sends returnZ=true even when called with no options", async () => {
  const { params } = await captureWireParams(geoServicesLayerMetadata({ hasZ: true }));
  expect(params.get("returnZ")).toBe("true");
});

it("GeoServices Source.query sends returnZ=true and returnM=true for xyzm layers", async () => {
  const { params } = await captureWireParams(geoServicesLayerMetadata({ hasZ: true, hasM: true }));
  expect(params.get("returnZ")).toBe("true");
  expect(params.get("returnM")).toBe("true");
});

it("GeoServices Source.query omits returnZ and returnM for planar xy layers and when returnGeometry is false", async () => {
  const planar = await captureWireParams(geoServicesLayerMetadata({ hasZ: false, hasM: false }));
  expect(planar.params.get("returnZ")).toBeNull();
  expect(planar.params.get("returnM")).toBeNull();

  const noGeom = await captureWireParams(geoServicesLayerMetadata({ hasZ: true, hasM: true }), {
    includeGeometry: false,
  });
  expect(noGeom.params.get("returnZ")).toBeNull();
  expect(noGeom.params.get("returnM")).toBeNull();
});

it("GeoServices Source.query emits an explicit diagnostic when geometry layout is unknown", async () => {
  const { params, diagnostics } = await captureWireParams(geoServicesLayerMetadata());
  expect(params.get("returnZ")).toBeNull();
  expect(params.get("returnM")).toBeNull();
  expect(diagnostics.some((d) => d.code === "geometry-layout-unknown")).toBe(true);
});
