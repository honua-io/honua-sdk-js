import { createHonuaCommandRuntime, sceneResolveCommand } from "@honua/app-platform/control-plane";
import { HonuaClient } from "@honua/sdk-js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";

import { createServer } from "../../src/index.js";
import { controlPlaneCommandToolName } from "../../src/tools/control-plane-command.js";

const SCENE_URL = "https://scenes.test/scenes/downtown/tileset.json";

const SCENE = {
  sceneId: "downtown",
  servingFormat: "3d-tiles",
  tilesetUrl: SCENE_URL,
  capabilities: ["3d-tiles"],
  endpoints: [{ kind: "3d-tiles", endpointFormat: "3d-tiles", url: SCENE_URL, format: "3d-tiles" }],
};

function sceneServer(): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const path = new URL(String(input)).pathname;
    const found = path === "/api/scenes/downtown" || path === "/api/scenes/downtown/resolve";
    return new Response(JSON.stringify(found ? SCENE : { title: "not found" }), {
      status: found ? 200 : 404,
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof fetch;
}

async function connectSceneTools() {
  const client = new HonuaClient({ baseUrl: "https://scenes.test", fetchFn: sceneServer() });
  const server = createServer(client, { controlPlaneCommands: { runtime: createHonuaCommandRuntime({ client }) } });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const mcp = new Client({ name: "scene-probe", version: "1.0.0" });
  await server.connect(serverTransport);
  await mcp.connect(clientTransport);
  return { client, mcp, close: () => Promise.all([mcp.close(), server.close()]) };
}

describe("scene command tools", () => {
  it("publishes the read-only scene commands and keeps retirement off the agent surface", async () => {
    const { mcp, close } = await connectSceneTools();
    try {
      const tools = (await mcp.listTools()).tools;
      const names = tools.map((tool) => tool.name);
      expect(names).toContain("honua_command_scene_job_status");
      expect(names).toContain("honua_command_scene_resolve");
      expect(names).not.toContain(controlPlaneCommandToolName("scene.retire"));
      const resolve = tools.find((tool) => tool.name === "honua_command_scene_resolve");
      expect(resolve?.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    } finally {
      await close();
    }
  });
});

describe("scene command tool receipts", () => {
  it("resolves through the shared command, with the same audit key as a direct call", async () => {
    const { client, mcp, close } = await connectSceneTools();
    try {
      const result = (await mcp.callTool({
        name: "honua_command_scene_resolve",
        arguments: { input: { sceneId: "downtown" } },
      })) as { content: Array<{ text: string }> };
      const receipt = JSON.parse(result.content[0]?.text ?? "{}");
      const direct = await createHonuaCommandRuntime({ client }).execute(
        sceneResolveCommand,
        { sceneId: "downtown" },
        { transport: "sdk" },
      );
      expect(receipt).toMatchObject({ commandId: "scene.resolve", status: "ok", transport: "mcp" });
      expect(receipt.output.tilesetUrl).toBe(SCENE_URL);
      expect(receipt.auditKey).toBe(direct.auditKey);
    } finally {
      await close();
    }
  });
});

describe("scene command tool errors", () => {
  it("returns a typed tool error for an unknown scene", async () => {
    const { mcp, close } = await connectSceneTools();
    try {
      const result = (await mcp.callTool({
        name: "honua_command_scene_resolve",
        arguments: { input: { sceneId: "missing" } },
      })) as { isError?: boolean; content: Array<{ text: string }> };
      expect(result.isError).toBe(true);
      expect(JSON.parse(result.content[0]?.text ?? "{}")).toMatchObject({
        kind: "honua.command.error.v1",
        errorKind: "validation",
        commandId: "scene.resolve",
      });
    } finally {
      await close();
    }
  });
});
