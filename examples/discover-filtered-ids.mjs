import { HonuaClient } from "@honua/sdk-js";

const [baseUrl, title, attribute] = process.argv.slice(2);
if (!baseUrl || !title || !attribute) {
  throw new Error("Usage: node examples/discover-filtered-ids.mjs BASE_URL LAYER_TITLE NULLABLE_FIELD");
}

const client = new HonuaClient({ baseUrl });
const directory = await client.listServices();
const matches = [];
for (const service of directory.services.filter(service => service.type === "FeatureServer")) {
  const info = await client.getFeatureServiceMetadata(service.name);
  for (const layer of info.layers ?? []) {
    if (layer.name === title) matches.push(client.featureLayer(service.name, layer.id));
  }
}
if (matches.length !== 1) throw new Error(`Found ${matches.length} feature layers named ${title}`);
const layer = matches[0];
const schema = await layer.metadata();
const idField = schema.objectIdField ?? schema.fields.find(field => field.type === "esriFieldTypeOID")?.name;
if (!idField || !schema.fields.some(field => field.name === attribute) || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(attribute)) {
  throw new Error("The requested field must be a published attribute with a simple SQL identifier");
}

const ids = [];
for await (const page of layer.queryFeaturesStream({
  where: `${attribute} IS NULL`,
  pageSize: schema.maxRecordCount,
  maxPages: Number.MAX_SAFE_INTEGER,
  orderByFields: `${idField} ASC`,
  outFields: [idField],
  returnGeometry: false,
})) {
  ids.push(...page.map(feature => feature.attributes[idField]));
}
if (!ids.every(Number.isSafeInteger) || new Set(ids).size !== ids.length) {
  throw new Error("The query returned an invalid or repeated feature ID");
}
process.stdout.write(JSON.stringify({ ids }) + "\n");
