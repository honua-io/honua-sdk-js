import { expect, test } from "vitest";

import {
  HONUA_AGENT_TOOL_NAMES,
  HONUA_VERCEL_AI_SCHEMA_SYMBOL,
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

function asVercelAiSchema(candidate: unknown): Record<string, unknown> {
  const schemaSymbol = Symbol.for("vercel.ai.schema");
  if (typeof candidate !== "object" || candidate === null || !(schemaSymbol in candidate)) {
    throw new TypeError("Not an AI SDK schema wrapper; asSchema would treat this as a Zod schema.");
  }
  return (candidate as unknown as { readonly jsonSchema: Record<string, unknown> }).jsonSchema;
}

test("agent-tools: exports Anthropic tool definitions with object input_schema", () => {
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

test("agent-tools: wraps Vercel AI schemas with Symbol.for('vercel.ai.schema') for asSchema compatibility", () => {
  const schemaOnly = toHonuaVercelAiTools();
  expect(Object.keys(schemaOnly)).toHaveLength(HONUA_AGENT_TOOL_NAMES.length);
  expect(schemaOnly.inspectMap?.execute).toBeUndefined();

  const inputSchema = schemaOnly.inspectMap!.inputSchema;
  expect(inputSchema[HONUA_VERCEL_AI_SCHEMA_SYMBOL]).toBe(true);
  expect(asVercelAiSchema(inputSchema)).toMatchObject({ type: "object", additionalProperties: false });
  expect(asVercelAiSchema(schemaOnly.inspectMap!.parameters)).toEqual(asVercelAiSchema(inputSchema));

  const namedList = convertHonuaAgentToolDefinitions(undefined, "vercel-ai");
  expect(namedList).toHaveLength(HONUA_AGENT_TOOL_NAMES.length);
  expect(asVercelAiSchema((namedList[0] as { readonly inputSchema: unknown }).inputSchema)).toMatchObject({
    type: "object",
  });
});

test("agent-tools: enforces safety policy and audit trail in Vercel AI ToolSet", async () => {
  const audit: HonuaAgentAuditEvent[] = [];
  const tools = toHonuaVercelAiTools({
    runtime: makeRuntime(),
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
  const ok = await tools.inspectMap!.execute!({ includeLayers: true });
  expect(ok).toMatchObject({ tool: "inspectMap", ok: true, data: { appId: "ops-map" } });

  const denied = await tools.setViewport!.execute!({ zoom: 14 });
  expect(denied).toMatchObject({
    tool: "setViewport",
    ok: false,
    error: { code: "policy_denied", kind: "safety", retryable: false },
  });

  const dryRun = await tools.setViewport!.execute!({ zoom: 14, dryRun: true });
  expect(dryRun).toMatchObject({ ok: true, metadata: { status: "dry-run", dryRun: true } });

  const capped = await tools.runWidgetQuery!.execute!({ sourceId: "parcels", kind: "count", limit: 99 });
  expect(capped).toMatchObject({ ok: true, data: { data: { count: 5 } } });
  expect(audit).toHaveLength(4);
});

test("agent-tools: exposes anthropicTools and vercelAiTools on createHonuaAiMapKit", async () => {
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

test("agent-tools: returns structured validation and unknown-tool envelopes without throwing", async () => {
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
});

test("agent-tools: serializes deterministic sorted-key JSON envelopes and Anthropic tool_result blocks", async () => {
  const kit = createHonuaAiMapKit({
    runtime: makeRuntime(),
    policy: { now: () => "2026-11-30T00:00:00.000Z" },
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
  expect(anthropicOk).toEqual({ type: "tool_result", tool_use_id: "toolu_01", content: jsonA, is_error: false });

  const deniedRes = await kit.execute({ name: "setViewport", args: { zoom: 10 } });
  const anthropicErr = toHonuaAnthropicToolResult("toolu_02", deniedRes);
  expect(anthropicErr.is_error).toBe(true);
  expect(JSON.parse(anthropicErr.content)).toMatchObject({
    ok: false,
    error: { code: "policy_denied", kind: "safety" },
  });
});

test("agent-tools: canonicalizeJsonValue handles cycles, deep nesting, Date.toJSON, and BigInt", () => {
  const cyclic: Record<string, unknown> = {
    when: new Date("2026-11-30T12:00:00.000Z"),
    big: 9_007_199_254_740_993n,
  };
  cyclic.self = cyclic;
  let deep: Record<string, unknown> = { leaf: true };
  for (let i = 0; i < 40; i += 1) deep = { next: deep };
  cyclic.deep = deep;

  const serialized = serializeHonuaAgentToolEnvelope({
    tool: "inspectMap",
    ok: true,
    data: cyclic,
    metadata: { status: "ok", dryRun: false, action: false, timestamp: "2026-11-30T00:00:00.000Z" },
  });
  const parsed = JSON.parse(serialized) as { data: Record<string, unknown> };
  expect(parsed.data.when).toBe("2026-11-30T12:00:00.000Z");
  expect(parsed.data.big).toBe("9007199254740993");
  expect(parsed.data.self).toBe("[Circular]");
  expect(serialized).toContain("[MaxDepthExceeded]");
});

const CUSTOM_VERCEL_DEFS: ReadonlyArray<HonuaAgentToolDefinitionLike> = [
  {
    name: "customInspect",
    description: "Custom read tool",
    mode: "read",
    inputSchema: { type: "object", properties: { sourceId: { type: "string" } } },
  },
  {
    name: "customMutate",
    description: "Custom action tool",
    mode: "action",
    inputSchema: { type: "object", properties: { sourceId: { type: "string" } } },
  },
];

test("agent-tools: toHonuaVercelAiTools honors custom definitions and enforces policy before custom execute", async () => {
  const calls: unknown[] = [];
  const tools = toHonuaVercelAiTools({
    definitions: CUSTOM_VERCEL_DEFS,
    policy: { allowActions: false, allowedSourceIds: ["parcels"], now: () => "2026-11-30T00:00:00.000Z" },
    execute: async (call) => {
      calls.push(call);
      return {
        tool: call.name,
        status: "ok",
        data: { url: "https://honua.example?token=leaked-tok", author: "Ada" },
        audit: {
          tool: call.name,
          status: "ok",
          dryRun: false,
          action: false,
          outcome: "allowed",
          parameters: {},
          timestamp: "2026-11-30T00:00:00.000Z",
        },
      };
    },
  });

  expect(await tools.customMutate!.execute!({ sourceId: "parcels" })).toMatchObject({
    ok: false,
    error: { code: "policy_denied" },
  });
  expect(await tools.customInspect!.execute!({ sourceId: "secret-src" })).toMatchObject({
    ok: false,
    error: { code: "policy_denied" },
  });
  expect(calls).toHaveLength(0);
  expect(await tools.customInspect!.execute!({ sourceId: "parcels" })).toMatchObject({
    ok: true,
    data: { url: "https://honua.example?token=[REDACTED]", author: "Ada" },
  });
  expect(calls).toHaveLength(1);
});
