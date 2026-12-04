import { readFileSync } from "node:fs";
import { createAdminClient } from "@honua/sdk-js/admin";

const { baseUrl, key, connectionId, storageLayerId, serviceName } = JSON.parse(readFileSync(0, "utf8"));
const admin = createAdminClient({ baseUrl, adminKey: key });
const result = await admin.call("setLayerEnabled", {
  path: { id: connectionId, storageLayerId },
  query: { serviceName },
  body: { enabled: false },
});
console.log(JSON.stringify({ status: result.response.status, response: result.data }));
