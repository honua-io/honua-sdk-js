import { writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { catalog, openClient } from "./catalog.mjs";

const { values } = parseArgs({ options: {
  mode: { type: "string" }, layer: { type: "string" }, output: { type: "string" },
  field: { type: "string", default: "inspection note" }, "page-size": { type: "string", default: "100" },
} });
const { mode, layer, output, field } = values;
const limit = Number(values["page-size"]);
if (!["native", "standalone", "proxy"].includes(mode) || !layer || !output || !Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
  throw new Error("Supply --mode native|standalone|proxy --layer DISPLAY_NAME --output NEW_PRIVATE_FILE [--page-size 1..1000] [--field LABEL]");
}

const apiKey = mode === "standalone" ? undefined : process.env.HONUA_API_KEY;
const start = performance.now();
const report = { mode, role: apiKey ? "admin-key" : "anonymous", calls: [], pages: [] };
let client;

async function record(name, operation) {
  const entry = { name };
  report.calls.push(entry);
  const startCall = performance.now();
  try {
    const result = await operation();
    entry.ok = true;
    return result;
  } catch (error) {
    entry.ok = false;
    throw error;
  } finally {
    entry.elapsedMs = Math.round((performance.now() - startCall) * 1000) / 1000;
  }
}

async function call(name, args) {
  return record(name, async () => {
    const reply = await client.callTool({ name, arguments: args });
    if (reply.isError) throw new Error(reply.content.find(item => item.type === "text")?.text || name + " failed");
    if (reply.structuredContent) return reply.structuredContent;
    const text = reply.content.filter(item => item.type === "text");
    if (text.length !== 1) throw new Error(name + " did not return one JSON payload");
    return JSON.parse(text[0].text);
  });
}

function exactlyOne(items, description) {
  if (items.length !== 1) throw new Error(`Expected one ${description}, found ${items.length}`);
  return items[0];
}

async function discoverNative() {
  const matches = [];
  let offset = 0;
  for (;;) {
    const page = await call("honua_list_layers", { filter: layer, offset });
    matches.push(...page.layers.filter(item => item.name === layer && item.type === "FeatureDataset"));
    if (page.hasMore === false) break;
    if (page.hasMore !== true || !Number.isSafeInteger(page.nextOffset) || page.nextOffset <= offset) {
      throw new Error("Layer discovery returned an invalid continuation");
    }
    offset = page.nextOffset;
  }
  // The catalog may publish the same logical layer through several protocols.
  const logicalLayers = new Set(matches.map(item => JSON.stringify([item.serviceName, item.serviceLayerIndex])));
  exactlyOne([...logicalLayers], "matching service name and layer index");
  report.matchingFeatureBindings = matches.length;
  const { serviceId, serviceLayerIndex } = matches[0];
  return { serviceId, serviceLayerIndex };
}

async function discoverStandalone() {
  const discovery = await call("honua_list_sources", { protocol: "geoservices", maxServices: 200 });
  const matches = discovery.sources.filter(item => item.title === layer && item.protocol === "geoservices-feature-service");
  const match = exactlyOne(matches, "matching GeoServices feature source");
  return { source: match.source };
}

function normalize(value) {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

try {
  client = await openClient(mode, apiKey);
  const tools = await catalog({ listTools: args => record("tools/list", () => client.listTools(args)) });
  const standalone = mode === "standalone";
  for (const name of [standalone ? "honua_list_sources" : "honua_list_layers", "honua_describe_layer", "honua_query_features"]) {
    if (!tools.some(tool => tool.name === name)) throw new Error("Required tool is unavailable: " + name);
  }

  const target = standalone ? await discoverStandalone() : await discoverNative();
  const schema = await call("honua_describe_layer", target);
  if (schema.name !== layer) throw new Error("Layer description disagrees with discovery");
  const note = exactlyOne(schema.fields.filter(item =>
    [item.name, item.alias].some(value => value && normalize(value) === normalize(field))), "matching note field").name;
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(note)) throw new Error("Field needs SQL identifier quoting");
  const idField = standalone
    ? exactlyOne(schema.fields.filter(item => item.type === "esriFieldTypeOID"), "advertised object ID field").name
    : undefined;
  // Native returns the feature ID separately. Its field list reports the OID as an integer.
  const query = { ...target, limit, returnGeometry: false, ...(standalone
    ? { filter: { op: "is-null", field: note }, outFields: [idField], orderBy: [{ field: idField, direction: "asc" }] }
    : { where: note + " IS NULL", outFields: [note] }) };

  const ids = [];
  let offset = 0;
  for (;;) {
    const continuation = standalone ? { offset } : { resultOffset: offset };
    const page = await call("honua_query_features", { ...query, ...continuation });
    if (!Array.isArray(page.features) || typeof page.exceededTransferLimit !== "boolean") {
      throw new Error("Missing feature rows or transfer-limit flag");
    }
    if (page.returnedCount !== page.features.length || page.truncated === true) {
      throw new Error("Query returned an incomplete page");
    }
    const rows = page.features.map(feature => standalone ? feature.attributes?.[idField] : feature.id);
    if (!rows.every(Number.isSafeInteger)) throw new Error("Query returned an invalid feature ID");
    report.pages.push({ offset, rows: rows.length, more: page.exceededTransferLimit });
    ids.push(...rows);
    if (!page.exceededTransferLimit) break;
    // The standalone tool reports a transfer-limit flag but no continuation offset.
    const next = standalone ? offset + rows.length : page.nextOffset;
    if (!rows.length || !Number.isSafeInteger(next) || next !== offset + rows.length) {
      throw new Error("Query returned an invalid continuation");
    }
    offset = next;
  }
  report.ids = ids;
  report.count = ids.length;
  report.uniqueCount = new Set(ids).size;
} catch (error) {
  const detail = String(error.message);
  report.error = apiKey ? detail.replaceAll(apiKey, "[redacted]") : detail;
  process.exitCode = 1;
} finally {
  await client?.close();
  report.elapsedMs = Math.round((performance.now() - start) * 1000) / 1000;
  await writeFile(output, JSON.stringify(report) + "\n", { mode: 0o600, flag: "wx" });
}
