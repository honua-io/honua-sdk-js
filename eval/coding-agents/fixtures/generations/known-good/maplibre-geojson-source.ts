import { HonuaClient, geoServicesFeatureToGeoJSON } from "@honua/sdk-js/honua";

const baseUrl = process.env.HONUA_EVAL_BASE_URL;
if (!baseUrl) throw new Error("HONUA_EVAL_BASE_URL is required");

const client = new HonuaClient({ baseUrl });
const response = await client.queryFeatures({
  serviceId: "EvalIncidents",
  layerId: 0,
  outFields: ["OBJECTID", "name"],
});
const spec = {
  type: "geojson" as const,
  data: {
    type: "FeatureCollection" as const,
    features: (response.features ?? []).map(geoServicesFeatureToGeoJSON),
  },
};

process.stdout.write(`${JSON.stringify({ type: spec.type, featureCount: spec.data.features.length })}\n`);
