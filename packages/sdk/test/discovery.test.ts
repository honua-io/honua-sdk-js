import { HonuaValidationError, createHonua } from "@honua/sdk";
import { discoverLayers, discoverServices } from "@honua/sdk/query";
import { expect, it } from "vitest";

it("discovers public services across folders without admin access", async () => {
  const client = createHonua({
    baseUrl: "https://srv.example",
    fetch: async (input) => {
      const url = String(input);
      if (url.endsWith("/rest/services?f=json")) {
        return Response.json({
          services: [{ name: "parcels", type: "FeatureServer" }],
          folders: ["utilities"],
        });
      }
      if (url.endsWith("/rest/services/utilities?f=json")) {
        return Response.json({
          services: [{ name: "utilities/water", type: "FeatureServer" }],
          folders: [],
        });
      }
      return Response.json({}, { status: 404 });
    },
  });
  const services = await discoverServices(client);
  expect(services).toEqual([
    { name: "parcels", type: "FeatureServer", url: "/rest/services/parcels/FeatureServer" },
    { name: "utilities/water", type: "FeatureServer", url: "/rest/services/utilities/water/FeatureServer" },
  ]);
});

it("discovers layers and tables for a published service and rejects empty service names", async () => {
  const client = createHonua({
    baseUrl: "https://srv.example",
    fetch: async (input) => {
      expect(String(input)).toBe("https://srv.example/rest/services/utilities/water/FeatureServer?f=json");
      return Response.json({
        layers: [{ id: 0, name: "Pipes", geometryType: "esriGeometryPolyline" }],
        tables: [{ id: 1, name: "Inspections" }],
      });
    },
  });
  const items = await discoverLayers(client, "utilities/water");
  expect(items).toEqual([
    {
      id: 0,
      name: "Pipes",
      kind: "layer",
      geometryType: "esriGeometryPolyline",
      url: "/rest/services/utilities/water/FeatureServer/0",
    },
    {
      id: 1,
      name: "Inspections",
      kind: "table",
      url: "/rest/services/utilities/water/FeatureServer/1",
    },
  ]);
  await expect(discoverLayers(client, "   ")).rejects.toBeInstanceOf(HonuaValidationError);
});
