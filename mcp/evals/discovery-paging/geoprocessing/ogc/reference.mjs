import { readFile } from "node:fs/promises";
import { HonuaClient } from "@honua/sdk-js";

// Run from a workspace with the public SDK installed. Redirect stdout into private state.
const [origin, caseFile] = process.argv.slice(2);
const options = { baseUrl: origin };
if (process.env.HONUA_KEY_FILE) options.apiKey = (await readFile(process.env.HONUA_KEY_FILE, "utf8")).trim();
const { x, y, radius } = JSON.parse(await readFile(caseFile, "utf8"));
if (![x, y, radius].every(Number.isFinite) || radius <= 0) throw new Error("Invalid synthetic case");
const processes = new HonuaClient(options).ogcProcesses();
const processId = "geometry.buffer";
const catalog = await processes.list();
if (!catalog.processes.some(entry => entry.id === processId)) throw new Error("Buffer unavailable");
const description = await processes.describe(processId);
if (!["wkb", "srid", "distance"].every(key => key in description.inputs)) throw new Error("Unexpected inputs");

const point = Buffer.alloc(21);
point[0] = 1; // WKB byte order (little endian)
point.writeUInt32LE(1, 1); // Point
point.writeDoubleLE(x, 5);
point.writeDoubleLE(y, 13);
const job = await processes.execute({
  processId, mode: "async",
  inputs: { wkb: point.toString("base64"), srid: "3857", distance: String(radius), geodesic: "false" },
});
const { outputs } = await job.results({ deadlineMs: 30000, pollIntervalMs: 150 });
const status = (await job.poll()).status;
const entries = Object.entries(outputs);
if (entries.length !== 1) throw new Error("Expected exactly one output");
const [[outputId, output]] = entries;
const feature = output.value;
if (feature?.type !== "Feature" || feature.geometry.type !== "Polygon" || feature.geometry.coordinates.length !== 1) {
  throw new Error("Expected a polygon feature with one exterior ring");
}
const ring = feature.geometry.coordinates[0];
const [ox, oy] = ring[0];
let twiceArea = 0;
for (let i = 1; i < ring.length; i++) {
  const [ax, ay] = ring[i - 1], [bx, by] = ring[i];
  twiceArea += (ax - ox) * (by - oy) - (bx - ox) * (ay - oy);
}
const xx = ring.map(p => p[0]), yy = ring.map(p => p[1]);
console.log(JSON.stringify({
  jobId: job.id, outputId, status, crs: feature["honua:spatialReference"]?.srid,
  bounds: [Math.min(...xx), Math.min(...yy), Math.max(...xx), Math.max(...yy)],
  area: Number((Math.abs(twiceArea) / 2).toFixed(2)),
}));
