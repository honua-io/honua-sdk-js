import { createHash } from "node:crypto";
import { realpath, readFile, writeFile } from "node:fs/promises";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const origin = process.env.HONUA_BASE_URL;

const [keyPath, receiptPath, outputPath] = process.argv.slice(2);
const repo = fileURLToPath(new URL("../../../../", import.meta.url));
if (!outputPath || !origin || new URL(origin).hostname !== "127.0.0.1") {
  throw new Error("Supply private key, receipt and new output paths with a loopback HONUA_BASE_URL");
}
const outputDir = await realpath(dirname(resolve(outputPath)));
if (!relative(repo, outputDir).startsWith(".." + sep) && relative(repo, outputDir) !== "..") {
  throw new Error("Use a private output directory outside the checkout");
}
const { jobId } = JSON.parse(await readFile(receiptPath, "utf8"));
const client = new Client({name: "gp-independent-readback", version: "1"});
const key = (await readFile(keyPath, "utf8")).trim();
await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", origin), {
  requestInit: {headers: {"x-api-key": key}, redirect: "manual"},
}));
try {
  const uri = "honua://jobs/" + jobId;
  const chunks = [], cursors = new Set();
  let cursor;
  do {
    const page = await client.readResource({ uri, ...(cursor && { cursor }) });
    chunks.push(...page.contents.filter(item => item.uri === uri).map(item => item.text));
    cursor = page.nextCursor;
    if (cursor && cursors.has(cursor)) throw new Error("Repeated status cursor");
    if (cursor) cursors.add(cursor);
  } while (cursor);
  const job = JSON.parse(chunks.join(""));
  const result = await client.callTool({name: "honua_get_job_results", arguments: {jobId, includeUri: true}});
  const pack = result.structuredContent ?? JSON.parse(result.content.find(item => item.type === "text").text);
  if (job.jobId !== jobId || job.status !== "Succeeded" || result.isError
      || pack.jobId !== jobId || pack.status !== "Completed" || pack.artifacts.length !== 1) {
    throw new Error("Expected one completed artifact from this successful job");
  }
  const artifact = pack.artifacts[0];
  const [, header, body] = /^data:([^,]*),([\s\S]+)$/.exec(artifact.uri) ?? [];
  if (!body) throw new Error("Expected inline artifact");
  const bytes = header.toLowerCase().endsWith(";base64")
    ? Buffer.from(body, "base64") : Buffer.from(decodeURIComponent(body), "utf8");
  const digest = {job: jobId, artifact: artifact.artifactId, jobStatus: job.status, resultStatus: pack.status,
    sha256: createHash("sha256").update(bytes).digest("hex")};
  await writeFile(outputPath, JSON.stringify(digest), {mode: 0o600, flag: "wx"});
} finally {
  await client.close();
}
