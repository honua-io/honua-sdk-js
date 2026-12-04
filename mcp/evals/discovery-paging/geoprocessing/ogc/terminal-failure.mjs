import { readFile } from "node:fs/promises";
import { HonuaClient } from "@honua/sdk-js";

// A syntactically valid point has an embedded CRS that conflicts with the declared CRS.
const options = { baseUrl: process.argv[2] };
if (new URL(options.baseUrl).hostname !== "127.0.0.1") throw new Error("Use the disposable local service");
if (process.env.HONUA_KEY_FILE) options.apiKey = (await readFile(process.env.HONUA_KEY_FILE, "utf8")).trim();
const point = Buffer.alloc(25);
point[0] = 1;
point.writeUInt32LE(0x20000001, 1); // EWKB Point with SRID
point.writeUInt32LE(4326, 5);
point.writeDoubleLE(1, 9);
point.writeDoubleLE(2, 17);
const job = await new HonuaClient(options).ogcProcesses().execute({
  processId: "geometry.buffer", mode: "async",
  inputs: { wkb: point.toString("base64"), srid: "3857", distance: "10" },
});
let observedFailure = false;
try {
  await job.results({ deadlineMs: 30000, pollIntervalMs: 150 });
} catch (error) {
  observedFailure = error.name === "HonuaJobFailedError" && error.status === "failed";
}
const reader = new HonuaClient(options);
const fresh = await reader.getOgcProcessJob({ jobId: job.id });
const verified = Boolean(job.id) && observedFailure && fresh.jobID === job.id
  && fresh.processID === "geometry.buffer" && fresh.status === "failed";
console.log(JSON.stringify({ acceptedJob: Boolean(job.id), resultsRaisedJobFailed: observedFailure,
  freshStatus: fresh.status, verified }));
if (!verified) process.exitCode = 1;
