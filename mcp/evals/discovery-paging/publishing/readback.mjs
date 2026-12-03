// Each invocation receives a new unauthenticated client and process.
import { HonuaClient } from "@honua/sdk-js";

const [baseUrl, service, layerName, field, value] = process.argv.slice(2);
if (!baseUrl || !service || !layerName || !field || value === undefined || !/^[a-z_]+$/.test(field)) {
  throw new Error("Expected a server URL, service, layer, filter identifier and filter value");
}
const client = new HonuaClient({ baseUrl });
const metadata = await client.getFeatureServiceMetadata(service);
if (!Array.isArray(metadata.layers)) throw new Error("Missing service layer catalog");
const matches = metadata.layers.filter(layer => layer.name === layerName);
if (matches.length > 1) throw new Error("Ambiguous published layer");
const controlCount = await client.featureLayer(service, 87).queryFeatureCount({ where: "1=1" });
const matchingCount = matches.length
  ? await client.featureLayer(service, matches[0].id).queryFeatureCount({
    where: field + " = '" + value.replaceAll("'", "''") + "'",
  })
  : null;
console.log(JSON.stringify({ published: matches.length === 1, matchingCount, controlCount }));
