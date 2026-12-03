import { readFileSync } from "node:fs";
import { createAdminClient } from "@honua/sdk-js/admin";

// Receive the disposable publisher's secret over stdin. Only private state retains the response.
const { baseUrl, key, connectionId, table, title } = JSON.parse(readFileSync(0, "utf8"));
const admin = createAdminClient({ baseUrl, adminKey: key });
try {
  const result = await admin.call("publishLayer", {
    path: { id: connectionId },
    body: { schema: "public", table, primaryKey: "id", geometryColumn: "geom",
      layerName: title, serviceName: "field_surveys", storageMode: "source" },
  });
  console.log(JSON.stringify({ status: result.response.status, response: result.data }));
} catch (error) {
  console.log(JSON.stringify({ status: error.statusCode ?? null, response: error.body ?? error.message }));
  process.exitCode = 1;
}
