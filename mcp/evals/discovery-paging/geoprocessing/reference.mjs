import { randomUUID } from "node:crypto";
import { open, readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { catalog, openClient } from "../catalog.mjs";

const [mode, keyFile, caseFile, output, jobId] = process.argv.slice(2);
if (!["run", "negative", "read"].includes(mode) || !output || (mode === "read" && !jobId)) {
  throw new Error("Use run|negative|read KEYFILE PRIVATE_CASE.json NEW_OUTPUT.json [JOB_ID]");
}
const { x, y, radius } = JSON.parse(await readFile(caseFile, "utf8"));
if (![x, y, radius].every(Number.isFinite) || radius <= 0) throw new Error("Invalid point or radius");
const file = await open(output, "wx", 0o600);
const report = { mode, operations: [], started: new Date().toISOString() };
let client;
const started = performance.now();

async function tool(name, args) {
  const entry = { tool: name };
  report.operations.push(entry);
  const result = await client.callTool({ name, arguments: args });
  entry.ok = !result.isError;
  const data = result.structuredContent ?? JSON.parse(result.content.find(item => item.type === "text").text);
  if (result.isError) throw new Error(name + " failed: " + JSON.stringify(data).slice(0, 500));
  return data;
}
async function resource(uri) {
  const texts = [], seen = new Set();
  let cursor;
  do {
    report.operations.push({ resource: uri });
    const r = await client.readResource({ uri, ...(cursor && { cursor }) });
    texts.push(...r.contents.filter(item => item.uri === uri).map(item => item.text));
    cursor = r.nextCursor;
    if (cursor && seen.has(cursor)) throw new Error("Repeated resource cursor");
    if (cursor) seen.add(cursor);
  } while (cursor);
  return JSON.parse(texts.join(""));
}
function wkbPoint() {
  const bytes = Buffer.alloc(21);
  bytes[0] = 1;
  bytes.writeUInt32LE(1, 1);
  bytes.writeDoubleLE(x, 5);
  bytes.writeDoubleLE(y, 13);
  return bytes.toString("base64");
}
function measure(artifact) {
  const [, meta, payload] = /^data:([^,]*),([\s\S]*)$/.exec(artifact.uri) ?? [];
  if (!payload) throw new Error("Expected the public inline buffer artifact");
  const decoded = meta.endsWith(";base64") ? Buffer.from(payload, "base64").toString() : decodeURIComponent(payload);
  const value = JSON.parse(decoded);
  const crs = value["honua:spatialReference"];
  const feature = value.type === "Feature" ? value : value.features?.length === 1 && value.features[0];
  if (feature?.geometry?.type !== "Polygon")
    throw new Error("Expected one polygon feature");
  const rings = feature.geometry.coordinates;
  if (rings.length !== 1) throw new Error("Unexpected polygon holes");
  const ring = rings[0];
  const [firstX, firstY] = ring[0];
  if (ring.length < 4 || ring.at(-1)[0] !== firstX || ring.at(-1)[1] !== firstY)
    throw new Error("Unclosed polygon ring");
  let twiceArea = 0;
  for (let i = 1; i < ring.length; i++) {
    const [ax, ay] = ring[i - 1], [bx, by] = ring[i];
    twiceArea += (ax - firstX) * (by - firstY) - (bx - firstX) * (ay - firstY);
  }
  const xx = ring.map(p => p[0]), yy = ring.map(p => p[1]);
  return { artifactId: artifact.artifactId, crs: crs?.state === "known" ? crs.srid : null,
    vertices: ring.length - 1, area: Math.abs(twiceArea) / 2,
    bounds: [Math.min(...xx), Math.min(...yy), Math.max(...xx), Math.max(...yy)] };
}
try {
  client = await openClient("native", (await readFile(keyFile, "utf8")).trim());
  report.jobId = jobId;
  if (mode !== "read") {
    const tools = await catalog(client, "analyze");
    report.operations.push({ listTools: "analyze", count: tools.length });
    const names = new Set(tools.map(t => t.name));
    const needed = ["honua_validate_plan", "honua_dry_run_plan", "honua_execute_plan", "honua_get_job_results"];
    if (needed.some(name => !names.has(name))) throw new Error("Analysis tool missing from native view");
    const processes = await resource("honua://catalog/processes");
    const process = processes.processes.find(p => p.processId === "geometry.buffer");
    if (!process?.supportedExecutionModes.includes("Async") ||
        !["wkb", "srid", "distance"].every(k => process.parameters.some(p => p.name === k))) {
      throw new Error("Advertised buffer process differs from required contract");
    }
    const inputs = { wkb: mode === "negative" ? "AQAAAA==" : wkbPoint(), srid: "3857", distance: String(radius), geodesic: "false" };
    const plan = { planId: randomUUID(), steps: [{ stepId: "buffer", kind: "Geoprocess", processId: process.processId, inputs,
      dependsOn: [] }], outputs: ["FeatureLayer"] };
    const validation = await tool("honua_validate_plan", { plan });
    report.executable = validation.isExecutable;
    if (!report.executable) throw new Error("Validation denied the plan: " + JSON.stringify(validation).slice(0,500));
    await tool("honua_dry_run_plan", { plan });
    const submitted = await tool("honua_execute_plan", { plan, idempotencyKey: randomUUID() });
    report.jobId = submitted.jobId;
    if (!report.jobId) throw new Error("Submission returned no job");
  }
  const deadline = performance.now() + 60_000;
  do {
    report.status = (await resource("honua://jobs/" + report.jobId)).status;
    if (["Succeeded", "Cancelled", "Failed"].includes(report.status)) break;
    await sleep(500);
  } while (performance.now() < deadline);
  if (!["Succeeded", "Cancelled", "Failed"].includes(report.status)) throw new Error("No terminal job within 60s");
  const result = await tool("honua_get_job_results", { jobId: report.jobId, includeUri: true });
  const expectedPackageStatus = report.status === "Succeeded" ? "Completed" : report.status;
  if (result.jobId !== report.jobId || result.status !== expectedPackageStatus) throw new Error("Result identity/status mismatch");
  report.artifactCount = result.artifacts.length;
  report.errorCount = result.errors?.length ?? 0;
  report.resultStatus = result.status;
  if (mode === "negative") {
    if (result.status !== "Failed" || result.artifacts.length || !report.errorCount) throw new Error("Control did not fail as expected");
  } else {
    if (report.status !== "Succeeded" || result.artifacts.length !== 1) throw new Error("Expected one successful result");
    report.result = measure(result.artifacts[0]);
    const expected = [x - radius, y - radius, x + radius, y + radius];
    const areaError = Math.abs(report.result.area / (Math.PI * radius ** 2) - 1);
    report.geometryChecks = { projectedCrs: report.result.crs === 3857,
      circleArea: Number.isFinite(areaError) && areaError < .01,
      bounds: expected.every((v, i) => Number.isFinite(report.result.bounds[i]) && Math.abs(v - report.result.bounds[i]) <= 1e-6) };
    if (!Object.values(report.geometryChecks).every(Boolean)) {
      throw new Error("Geometry disagrees with independent projected CRS, planar bounds or area");
    }
  }
  report.passed = true;
} catch (error) {
  report.error = String(error.message);
  process.exitCode = 1;
} finally {
  await client?.close();
  report.elapsedMs = Math.round(performance.now() - started);
  await file.writeFile(JSON.stringify(report, null, 2));
  await file.close();
  console.log(JSON.stringify({ mode, passed: !!report.passed, status: report.status, artifacts: report.artifactCount,
    operations: report.operations.length, elapsedMs: report.elapsedMs }));
}
