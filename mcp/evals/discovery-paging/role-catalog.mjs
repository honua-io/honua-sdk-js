import { createHash, randomUUID } from "node:crypto";
import { open, readFile } from "node:fs/promises";
import { catalog, openClient, origin } from "./catalog.mjs";

const [keyFile, output] = process.argv.slice(2);
if (!keyFile || !output || !["localhost", "127.0.0.1", "[::1]"].includes(new URL(origin).hostname)) {
  throw new Error("Supply a bootstrap key file and a new private report path for a loopback Honua service");
}
const bootstrap = (await readFile(keyFile, "utf8")).trim();
const reportFile = await open(output, "wx", 0o600);
const run = randomUUID();
const profiles = [
  ["data-reader", ["read:*"]], ["admin-reader", ["admin:read"]], ["ops-reader", ["ops:read"]],
  ["proposal-reader", ["admin:approve"]], ["agent-reader", ["admin:read", "read:*"], "agent"],
  ["scoped-writer", [`write:qualification-${run}/0`]], ["admin-writer", ["admin:write"]],
];
const report = { builtInRoles: [], profiles: [] };
async function admin(path, body) {
  return fetch(new URL("/api/v1/admin/" + path, origin), {
    method: body === undefined ? "GET" : "POST", redirect: "error",
    headers: { "X-API-Key": bootstrap, ...(body !== undefined && { "Content-Type": "application/json" }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
}
function sorted(value) {
  if (Array.isArray(value)) return value.map(sorted);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, sorted(value[key])]));
}
async function inspect(mode, key, views) {
  const result = { mode, views: {} };
  const name = mode === "standalone" ? "honua_list_sources" : "honua_list_layers";
  let client;
  try {
    client = await openClient(mode, key);
    for (const view of mode === "standalone" ? ["default"] : views) {
      try {
        const tools = await catalog(client, view === "default" ? undefined : view);
        const sha256 = createHash("sha256").update(JSON.stringify(sorted(tools))).digest("hex");
        result.views[view] = { count: tools.length, sha256 };
        if (view === "default") result.discoveryListed = tools.some(tool => tool.name === name);
      } catch (error) {
        const code = Number.isInteger(error.code) ? error.code : null;
        result.views[view] = { errorCode: code };
        if (view !== "full" || code !== -32000) process.exitCode = 1;
      }
    }
    if (result.discoveryListed) {
      const args = mode === "standalone" ? { protocol: "geoservices", maxServices: 1 } : { limit: 1 };
      const call = await client.callTool({ name, arguments: args });
      result.readResult = call.isError ? "tool-error" : "returned";
      if (call.isError) {
        const code = call.structuredContent?.code;
        if (typeof code === "string" && /^[a-z_]{1,64}$/.test(code)) result.readErrorCode = code;
      } else {
        const payload = call.structuredContent ?? JSON.parse(call.content.find(item => item.type === "text").text);
        const rows = mode === "standalone" ? payload.sources : payload.layers;
        if (Array.isArray(rows)) result.readRows = rows.length;
        if (Array.isArray(payload.warnings)) result.warningCount = payload.warnings.length;
      }
    } else {
      result.readResult = "unlisted";
    }
  } catch (error) {
    result.errorCode = Number.isInteger(error.code) ? error.code : null;
    process.exitCode = 1;
  } finally {
    await client?.close();
  }
  return result;
}

try {
  const catalogResponse = await admin("roles");
  report.rolesStatus = catalogResponse.status;
  if (!catalogResponse.ok) throw new Error("Local role registry unavailable");
  const roles = (await catalogResponse.json()).data;
  report.builtInRoles = roles.filter(role => role.isBuiltIn).map(role => role.name).sort();
  report.customRoleCount = roles.filter(role => !role.isBuiltIn).length;
  report.identityRegistry = {};
  for (const path of ["oidc/providers", "oauth-clients", "users"]) {
    const response = await admin(path);
    if (!response.ok) throw new Error("Identity registry unavailable");
    const { data } = await response.json();
    report.identityRegistry[path] = Array.isArray(data) ? data.length : data.totalCount;
  }
  const nativeClient = await openClient("native", bootstrap);
  let views;
  try {
    const result = await nativeClient.callTool({ name: "honua_list_capabilities", arguments: {} });
    if (result.isError) throw new Error("Workflow view discovery failed");
    const info = result.structuredContent ?? JSON.parse(result.content.find(item => item.type === "text").text);
    views = [...new Set(["default", ...info.workflowViews.map(view => view.name), "full"])];
  } finally {
    await nativeClient.close();
  }
  for (const [label, permissions, kind = "standard"] of profiles) {
    const profile = { label, kind, surfaces: [] };
    report.profiles.push(profile);
    const created = await admin("api-keys", {
      name: `qualification-${label}-${run}`, permissions, kind,
      expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
    });
    profile.createStatus = created.status;
    if (!created.ok) { process.exitCode = 1; continue; }
    const { key, apiKey } = (await created.json()).data;
    try {
      if (!key || !apiKey?.id) throw new Error("Issued key metadata missing");
      for (const mode of ["native", "standalone", "proxy"]) profile.surfaces.push(await inspect(mode, key, views));
    } finally {
      const revoked = await admin(`api-keys/${encodeURIComponent(apiKey.id)}/revoke`, {});
      profile.revokeStatus = revoked.status;
      if (!revoked.ok) throw new Error("Credential revocation failed");
    }
  }
} finally {
  await reportFile.writeFile(JSON.stringify(report, null, 2) + "\n");
  await reportFile.close();
}
