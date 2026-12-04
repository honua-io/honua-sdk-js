import { readFile } from "node:fs/promises";
import { HonuaClient } from "@honua/sdk-js";

const [origin, registration, stage] = process.argv.slice(2);
if (!registration || !["1", "2"].includes(stage)) {
  throw new Error("Supply the local fixture origin, private registration file and stage 1 or 2.");
}
const url = new URL(origin);
if (url.protocol !== "http:" || url.hostname !== "127.0.0.1") {
  throw new Error("Use the loopback origin of the disposable editing fixture.");
}
const plan = JSON.parse(await readFile(registration, "utf8"));
const changes = stage === "1" ? plan.edits : plan.second;
const layer = new HonuaClient({ baseUrl: url.origin }).featureLayer("field_surveys", 87);
const updates = changes.map(([objectid, inspection_note]) => ({ attributes: { objectid, inspection_note } }));
const { updateResults } = await layer.applyEdits({ updates });
const confirmed = new Set(updateResults?.filter(result => result.success === true).map(result => result.objectId));
if (updateResults?.length !== changes.length || !changes.every(([id]) => confirmed.has(id))) {
  throw new Error("The service did not confirm every registered edit.");
}
const ids = await layer.queryObjectIds({ where: "inspection_note IS NULL" });
process.stdout.write(JSON.stringify({ ids }) + "\n");
