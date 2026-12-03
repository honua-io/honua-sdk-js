import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { connectUpstream } from "../../dist/src/proxy.js";

export const origin = process.env.HONUA_BASE_URL || "http://127.0.0.1:38480";

export async function openClient(mode, apiKey) {
  if (mode === "native") return connectUpstream({ remoteUrl: origin + "/mcp", apiKey });
  if (!["proxy", "standalone"].includes(mode)) throw new Error("Unknown catalog mode");
  const env = { PATH: process.env.PATH, HONUA_BASE_URL: origin, HONUA_TRANSPORT: process.env.HONUA_TRANSPORT || "rest",
    HONUA_MCP_REMOTE_URL: origin + "/mcp", ...(apiKey && { HONUA_API_KEY: apiKey }) };
  const entry = mode === "proxy" ? "proxy" : "index";
  const program = fileURLToPath(new URL(`../../dist/src/${entry}.js`, import.meta.url));
  const client = new Client({ name: "discovery-paging-qualification", version: "1" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [program], env, stderr: "pipe" }));
  return client;
}

export async function catalog(client, view) {
  const cursors = new Set();
  const tools = [];
  let cursor;
  do {
    const page = await client.listTools({ ...(cursor && { cursor }),
      ...(view && { _meta: { "honua.io/workflow-view": view } }) });
    tools.push(...page.tools);
    cursor = page.nextCursor;
    if (cursor && cursors.has(cursor)) throw new Error("Repeated tools/list cursor");
    if (cursor) cursors.add(cursor);
  } while (cursor);
  return tools.sort((a, b) => a.name.localeCompare(b.name));
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const output = process.argv[2];
  if (!output) throw new Error("Supply a private output directory for the raw schemas");
  await mkdir(output, { recursive: true, mode: 0o700 });
  for (const role of ["anonymous", ...(process.env.HONUA_API_KEY ? ["admin-key"] : [])]) {
    for (const mode of ["native", "standalone", "proxy"]) {
      let client;
      try {
        client = await openClient(mode, role === "admin-key" ? process.env.HONUA_API_KEY : undefined);
        const views = mode === "standalone" ? [undefined] : [undefined, "setup", "configure", "folders",
          "operate", "analyze", "review", "metadata", "access", "exports", "full"];
        for (const view of views) {
          let tools;
          try {
            tools = await catalog(client, view);
          } catch (error) {
            if (role === "anonymous" && view === "full" && error.code === -32000) {
              console.log(JSON.stringify({ mode, role, view, denied: true, code: error.code }));
              continue;
            }
            throw error;
          }
          const hash = createHash("sha256").update(JSON.stringify(canonical(tools))).digest("hex");
          const filename = `${mode}-${role}${view ? `-${view}` : ""}.json`;
          await writeFile(resolve(output, filename), JSON.stringify(tools), { mode: 0o600 });
          console.log(JSON.stringify({ mode, role, view: view || "default", toolCount: tools.length, catalogSha256: hash }));
        }
      } catch (error) {
        console.log(JSON.stringify({ mode, role, error: String(error.message).slice(0, 200) }));
        process.exitCode = 1;
      } finally { await client?.close(); }
    }
  }
}
