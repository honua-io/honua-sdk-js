import { describe, expect, it } from "vitest";

import {
  HONUA_AGENT_TOOL_NAMES,
  type HonuaAgentAuditEvent,
  type HonuaAgentRuntime,
  type HonuaAgentToolDefinitionLike,
  convertHonuaAgentToolDefinitions,
  createHonuaAiMapKit,
  serializeHonuaAgentToolEnvelope,
  toHonuaAgentToolEnvelope,
  toHonuaAnthropicToolDefinitions,
  toHonuaAnthropicToolResult,
  toHonuaVercelAiTools,
} from "../src/agent-tools/index.js";

function makeRuntime(): HonuaAgentRuntime {
  let viewport = { center: [-157.85, 21.3] as readonly [number, number], zoom: 11 };
  return {
    id: "ops-map",
    snapshot: () => ({
      appId: "ops-map",
      viewport,
      sources: [{ id: "parcels", title: "Parcels", protocol: "geoservices-feature-service" }],
      layers: [{ id: "parcels-fill", sourceId: "parcels", type: "fill", visible: true }],
      selection: [],
    }),
    setViewport: (next) => {
      viewport = { ...viewport, ...next };
      return viewport;
    },
    runWidgetQuery: (request) => ({
      sourceId: request.sourceId,
      kind: request.kind,
      data: { count: request.limit ?? 10 },
    }),
  };
}

describe("@honua/sdk-js/agent-tools provider adapters (Anthropic + Vercel AI SDK)", () => {
  it("exports Anthropic tool definitions with name, description, and object input_schema", () => {
    const tools = toHonuaAnthropicToolDefinitions();

    expect(tools).toHaveLength(HONUA_AGENT_TOOL_NAMES.length);
    expect(tools[0]).toEqual({
      name: "inspectMap",
      description: expect.any(String),
      input_schema: expect.objectContaining({ type: "object", additionalProperties: false }),
    });
    expect(convertHonuaAgentToolDefinitions(undefined, "anthropic")).toEqual(tools);

    const custom: HonuaAgentToolDefinitionLike[] = [
      { name: "customCheck", description: "Custom check", inputSchema: { properties: {} } },
    ];
    expect(toHonuaAnthropicToolDefinitions(custom)[0]?.input_schema.type).toBe("object");
  });

  it("produces Vercel AI SDK ToolSet entries with description, parameters, inputSchema, and execute", async () => {
    const runtime = makeRuntime();
    const audit: HonuaAgentAuditEvent[] = [];
    const tools = toHonuaVercelAiTools({
      runtime,
      policy: {
        actor: "vercel-agent",
        allowActions: false,
        allowedTools: ["inspectMap", "setViewport", "runWidgetQuery"],
        allowedSourceIds: ["parcels"],
        maxResults: 5,
        now: () => "2026-11-30T00:00:00.000Z",
        onAudit: (event) => audit.push(event),
      },
    });

    expect(Object.keys(tools)).toEqual(["inspectMap", "setViewport", "runWidgetQuery"]);
    expect(tools.inspectMap?.parameters).toEqual(tools.inspectMap?.inputSchema);
    expect(typeof tools.inspectMap?.execute).toBe("function");

    const ok = await tools.inspectMap!.execute!({ includeLayers: true });
    expect(ok).toMatchObject({
      tool: "inspectMap",
      ok: true,
      data: { appId: "ops-map" },
      metadata: { status: "ok", dryRun: false, action: false, actor: "vercel-agent" },
    });

    const denied = await tools.setViewport!.execute!({ zoom: 14 });
    expect(denied).toMatchObject({
      tool: "setViewport",
      ok: false,
      error: { code: "policy_denied", kind: "safety", retryable: false },
      metadata: { status: "denied", action: true },
    });

    const dryRun = await tools.setViewport!.execute!({ zoom: 14, dryRun: true });
    expect(dryRun).toMatchObject({
      tool: "setViewport",
      ok: true,
      data: { viewport: { zoom: 14 } },
      metadata: { status: "dry-run", dryRun: true, action: true },
    });

    const capped = await tools.runWidgetQuery!.execute!({ sourceId: "parcels", kind: "count", limit: 99 });
    expect(capped).toMatchObject({ ok: true, data: { data: { count: 5 } } });
    expect(audit).toHaveLength(4);
  });

  it("supports schema-only Vercel AI conversion and createHonuaAiMapKit provider formats", async () => {
    const schemaOnly = toHonuaVercelAiTools();
    expect(Object.keys(schemaOnly)).toHaveLength(HONUA_AGENT_TOOL_NAMES.length);
    expect(schemaOnly.inspectMap?.execute).toBeUndefined();

    const namedList = convertHonuaAgentToolDefinitions(undefined, "vercel-ai");
    expect(namedList).toHaveLength(HONUA_AGENT_TOOL_NAMES.length);
    expect(namedList[0]).toMatchObject({
      name: "inspectMap",
      parameters: { type: "object" },
      inputSchema: { type: "object" },
    });

    const kit = createHonuaAiMapKit({
      runtime: makeRuntime(),
      providerFormat: "anthropic",
      tools: ["inspectMap", "setViewport"],
      policy: { allowActions: true, now: () => "2026-11-30T00:00:00.000Z" },
    });

    expect(kit.providerTools).toEqual(kit.anthropicTools);
    expect(kit.anthropicTools.map((tool) => tool.name)).toEqual(["inspectMap", "setViewport"]);
    const moved = await kit.vercelAiTools.setViewport!.execute!({ zoom: 15 });
    expect(moved).toMatchObject({ ok: true, data: { zoom: 15 } });
  });

  it("returns structured validation/unknown-tool envelopes without throwing and serializes deterministically", async () => {
    const kit = createHonuaAiMapKit({
      runtime: makeRuntime(),
      policy: { now: () => "2026-11-30T00:00:00.000Z" },
    });

    const badArgs = await kit.vercelAiTools.inspectMap!.execute!(["not-an-object"] as unknown as Readonly<
      Record<string, unknown>
    >);
    expect(badArgs).toMatchObject({
      tool: "inspectMap",
      ok: false,
      error: { code: "invalid_arguments", kind: "validation", retryable: false },
    });

    const customTools = toHonuaVercelAiTools(
      [{ name: "unknownTool", description: "Unknown", inputSchema: { type: "object" } }],
      { execute: kit.execute, now: () => "2026-11-30T00:00:00.000Z" },
    );
    const unknown = await customTools.unknownTool!.execute!({});
    expect(unknown).toMatchObject({
      tool: "unknownTool",
      ok: false,
      error: { code: "unknown_tool", kind: "not_found", retryable: false },
    });

    const resA = await kit.execute({ name: "inspectMap" });
    const envA = toHonuaAgentToolEnvelope(resA);
    const jsonA = serializeHonuaAgentToolEnvelope(resA);
    const jsonB = serializeHonuaAgentToolEnvelope({
      metadata: envA.metadata,
      data: envA.data,
      ok: envA.ok,
      tool: envA.tool,
    });
    expect(jsonA).toBe(jsonB);
    expect(jsonA.startsWith('{"data":')).toBe(true);

    const anthropicOk = toHonuaAnthropicToolResult("toolu_01", resA);
    expect(anthropicOk).toEqual({
      type: "tool_result",
      tool_use_id: "toolu_01",
      content: jsonA,
      is_error: false,
    });

    const deniedRes = await kit.execute({ name: "setViewport", args: { zoom: 10 } });
    const anthropicErr = toHonuaAnthropicToolResult("toolu_02", deniedRes);
    expect(anthropicErr.is_error).toBe(true);
    expect(JSON.parse(anthropicErr.content)).toMatchObject({
      ok: false,
      error: { code: "policy_denied", kind: "safety" },
    });
  });
});
