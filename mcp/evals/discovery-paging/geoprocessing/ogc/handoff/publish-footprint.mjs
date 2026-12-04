import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HonuaClient } from "@honua/sdk-js";
import { createAdminClient, importDataset } from "@honua/sdk-js/admin";

const read = (path) => readFileSync(path, "utf8").trim();
const srid = 3857;
const requests = { source: 0, destination: 0 };

function options(site, lane) {
  const url = new URL(site.origin);
  if (!["127.0.0.1", "[::1]"].includes(url.hostname) || url.origin !== site.origin) {
    throw Error("Supply a loopback HTTP origin");
  }
  return {
    baseUrl: url.origin, apiKey: read(site.keyFile), retry: { maxRetries: 0 },
    fetchFn: async (input, init) => {
      if (new URL(input instanceof Request ? input.url : input).origin !== url.origin) {
        throw Error("Unexpected request origin");
      }
      requests[lane]++;
      return fetch(input, { ...init, redirect: "error" });
    },
  };
}

async function jobFootprint(client, config) {
  const { jobId } = JSON.parse(read(config.receiptFile));
  if (!jobId || !Number.isSafeInteger(config.revision) || config.revision < 1) {
    throw Error("Supply the job receipt and a positive revision");
  }
  const run = client.ogcProcesses().job(jobId);
  const results = await run.results({ deadlineMs: 60000, pollIntervalMs: 200 });
  const member = results.outputs.outputFeatureLayer;
  const feature = member.value;
  const crs = feature["honua:spatialReference"];
  if (member.mediaType !== "application/geo+json" || feature.type !== "Feature" ||
      crs?.state !== "known" || crs.srid !== srid) throw Error("Expected a projected Feature");
  return { type: "Feature", geometry: feature.geometry, properties: { source_job: jobId, revision: config.revision } };
}

async function publishedFootprint(client, config) {
  const catalog = await client.getFeatureServiceMetadata(config.service);
  const layers = catalog.layers.filter((entry) => entry.name === config.layer);
  if (layers.length !== 1) throw Error("Expected one matching published layer");
  const layer = client.featureLayer(config.service, layers[0].id);
  const rows = await layer.queryFeatures({ where: "1=1", outFields: ["*"], returnGeometry: true, outSr: srid });
  const effectiveSrid = (crs) => crs?.latestWkid ?? crs?.wkid;
  if (rows.features.length !== 1 || rows.exceededTransferLimit || rows.geometryType !== "esriGeometryPolygon" ||
      effectiveSrid(rows.spatialReference) !== srid) throw Error("Expected a single projected footprint");
  const { attributes, geometry } = rows.features[0];
  if (effectiveSrid(geometry.spatialReference ?? rows.spatialReference) !== srid ||
      typeof attributes.source_job !== "string" || !attributes.source_job ||
      !Number.isSafeInteger(attributes.revision) || attributes.revision < 1) throw Error("Invalid published footprint");
  return { type: "Feature", geometry: { type: "Polygon", coordinates: geometry.rings },
    properties: { source_job: attributes.source_job, revision: attributes.revision } };
}

async function publish(feature, config) {
  if (feature.geometry?.type !== "Polygon" || feature.geometry.coordinates?.length !== 1) {
    throw Error("Expected a single polygon without holes");
  }
  const admin = createAdminClient(options(config.destination, "destination"));
  const collection = { type: "FeatureCollection", features: [feature],
    crs: { type: "name", properties: { name: "urn:ogc:def:crs:EPSG::3857" } } };
  const { result } = await importDataset(admin, {
    source: { kind: "file", file: Buffer.from(JSON.stringify(collection)),
      fileName: "footprint.geojson", contentType: "application/geo+json" },
    tableName: config.table, targetSchema: "public", overwriteExisting: false,
    sourceSrid: srid, targetSrid: srid, poll: { pollIntervalMs: 200, maxWaitMs: 60000 },
  });
  if (!result.success || result.featureCount !== 1 || result.detectedSrid !== srid ||
      result.storedSrid !== srid || result.reprojected) throw Error("Import did not preserve the footprint");
  const { data, response } = await admin.call("publishLayer", {
    path: { id: read(config.destination.connectionFile) },
    body: { schema: result.schema, table: result.physicalTableName, primaryKey: "id", geometryColumn: "geometry",
      layerName: config.layer, serviceName: config.service, storageMode: "source" },
  });
  if (response.status !== 201 || data.success !== true || data.data?.srid !== srid ||
      data.data?.layerName !== config.layer || data.data?.serviceName !== config.service) {
    throw Error("Publication metadata did not match the requested layer");
  }
}

const started = performance.now();
let passed = false;
try {
  const installed = realpathSync(new URL("./node_modules/@honua/sdk-js", import.meta.url));
  for (const entry of ["@honua/sdk-js", "@honua/sdk-js/admin"]) {
    const resolved = realpathSync(fileURLToPath(import.meta.resolve(entry)));
    if (!resolved.startsWith(installed + "/")) throw Error("Expected the supplied SDK installation");
  }
  const config = JSON.parse(read(0));
  const client = new HonuaClient(options(config.source, "source"));
  let feature;
  if (config.mode === "job" && config.source.origin === config.destination.origin) {
    feature = await jobFootprint(client, config);
  } else if (config.mode === "transfer" && config.source.origin !== config.destination.origin) {
    feature = await publishedFootprint(client, config);
  } else {
    throw Error("Invalid publication mode or deployment pair");
  }
  await publish(feature, config);
  passed = true;
} catch (error) {
  console.error(JSON.stringify({ errorType: error.name, httpStatus: error.statusCode ?? null }));
  process.exitCode = 1;
}
console.log(JSON.stringify({ passed, requests, elapsedSeconds: (performance.now() - started) / 1000 }));
