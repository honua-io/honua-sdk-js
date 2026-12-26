import { HonuaValidationError, createHonua } from "@honua/sdk";
import { createReadOnlyDataTools } from "@honua/sdk/agent-tools";
import { expect, it } from "vitest";

function mockGeoServicesFetch(input: RequestInfo | URL): Response {
  const url = new URL(String(input));
  if (url.pathname === "/rest/services") {
    return Response.json({ services: [{ name: "parcels", type: "FeatureServer" }], folders: [] });
  }
  if (url.pathname === "/rest/services/parcels/FeatureServer/0") {
    return Response.json({
      id: 0,
      name: "Parcels",
      geometryType: "Point",
      fields: [
        { name: "objectid", type: "esriFieldTypeOID" },
        { name: "acres", type: "esriFieldTypeDouble" },
      ],
    });
  }
  if (url.pathname === "/rest/services/parcels/FeatureServer/0/query") {
    if (url.searchParams.get("returnCountOnly") === "true") return Response.json({ count: 2 });
    return Response.json({
      features: [
        { attributes: { objectid: 1, acres: 2 }, geometry: { x: 0, y: 0 } },
        { attributes: { objectid: 2, acres: 6 }, geometry: { x: 1, y: 1 } },
      ],
      exceededTransferLimit: false,
    });
  }
  return new Response("Not found", { status: 404 });
}

it("exposes four read-only tools and validates unknown tools, args, limits, and fields", async () => {
  await using client = createHonua({ baseUrl: "https://gis.example", fetch: async (u) => mockGeoServicesFetch(u) });
  const tools = createReadOnlyDataTools(client);
  expect(tools.definitions.map((t) => t.name)).toEqual([
    "list_layers",
    "describe_layer",
    "query_features",
    "summarize_layer",
  ]);
  expect(await tools.execute("list_layers")).toEqual([
    { name: "parcels", type: "FeatureServer", url: "/rest/services/parcels/FeatureServer" },
  ]);
  expect(await tools.execute("query_features", { service: "parcels", layerId: 0, limit: 10 })).toMatchObject({
    count: 2,
    truncated: false,
  });
  expect(await tools.execute("summarize_layer", { service: "parcels", layerId: 0, field: "acres" })).toMatchObject({
    rowCount: 2,
    numericStats: { field: "acres", count: 2, min: 2, max: 6, avg: 4 },
  });
  await expect(tools.execute("delete_features", {})).rejects.toThrow(HonuaValidationError);
  await expect(tools.execute("query_features", { service: "parcels", layerId: 0, extra: 1 })).rejects.toThrow(
    HonuaValidationError,
  );
  await expect(tools.execute("query_features", { service: "parcels", layerId: 0, limit: 9999 })).rejects.toThrow(
    HonuaValidationError,
  );
  await expect(tools.execute("summarize_layer", { service: "parcels", layerId: 0, field: "missing" })).rejects.toThrow(
    HonuaValidationError,
  );
});
