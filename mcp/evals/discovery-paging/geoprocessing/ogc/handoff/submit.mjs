#!/usr/bin/env node
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { isAbsolute, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

// Node can walk into an ancestor's node_modules when the requested installation is missing.
const packageRoot = realpathSync(new URL("./node_modules/@honua/sdk-js", import.meta.url));
const entry = import.meta.resolve("@honua/sdk-js");
const entryPath = relative(packageRoot, realpathSync(fileURLToPath(entry)));
if (!entryPath || entryPath === ".." || entryPath.startsWith(".." + sep) || isAbsolute(entryPath)) {
  throw Error("The public SDK entry must resolve inside the supplied installation");
}
const { HonuaClient } = await import(entry);

const [origin, casePath, acknowledgementPath, operationKeyPath] = process.argv.slice(2);
const { x, y, radius } = JSON.parse(readFileSync(casePath, "utf8"));
if (![x, y, radius].every(Number.isFinite) || radius <= 0) throw Error("Invalid point or radius");
const point = Buffer.alloc(21);
point[0] = 1;
point.writeUInt32LE(1, 1);
point.writeDoubleLE(x, 5);
point.writeDoubleLE(y, 13);

const processes = new HonuaClient({ baseUrl: origin }).ogcProcesses();
const job = await processes.execute({
  processId: "geometry.buffer", mode: "async",
  headers: operationKeyPath ? { "Idempotency-Key": readFileSync(operationKeyPath, "utf8").trim() } : undefined,
  inputs: { wkb: point.toString("base64"), srid: "3857", distance: String(radius), geodesic: "false" },
});
if (!job.id) throw Error("A durable job ID is required");
writeFileSync(acknowledgementPath, JSON.stringify({ jobId: job.id, status: job.status }), { flag: "wx", mode: 0o600 });
process.exit(0);
