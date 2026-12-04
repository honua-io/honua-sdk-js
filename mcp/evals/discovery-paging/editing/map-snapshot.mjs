import { HonuaClient } from "@honua/sdk-js";

const url = new URL(process.argv[2]);
if (url.hostname !== "127.0.0.1" || url.protocol !== "http:") {
  throw new Error("Supply the disposable fixture's loopback HTTP origin.");
}

const layer = new HonuaClient({ baseUrl: url.origin }).featureLayer("field_surveys", 87);
const features = [];
for await (const page of layer.queryFeaturesStream({
  where: "1=1",
  outFields: ["objectid", "inspection_note"],
  returnGeometry: true,
  outSr: 4326,
  pageSize: 100,
  orderByFields: "objectid ASC",
})) {
  for (const { attributes, geometry } of page) {
    features.push({
      type: "Feature",
      id: attributes.objectid,
      properties: attributes,
      geometry: { type: "Point", coordinates: [geometry.x, geometry.y] },
    });
  }
}

const mapSpec = {
  version: 8,
  sources: { gauges: { type: "geojson", data: { type: "FeatureCollection", features } } },
  layers: [{
    id: "visits",
    source: "gauges",
    type: "circle",
    filter: ["==", ["get", "inspection_note"], null],
    paint: { "circle-radius": 6, "circle-color": "#2564a8" },
  }],
};

console.log(JSON.stringify({ map: {
  mapId: "field-visit-review",
  format: "honua_map.v1",
  mapSpec,
  initialView: { bbox: [-157.01, 20.99, -156.94, 21.08], crs: "EPSG:4326" },
} }));
