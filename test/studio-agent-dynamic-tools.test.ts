import { describe, expect, it } from "vitest";

import {
  CHAT_EVENT_TYPE_TO_SSE_NAME,
  HONUA_STUDIO_TOOL_FAMILY,
  HONUA_STUDIO_TOOL_METADATA_KEY,
  HONUA_STUDIO_TOOL_SETUP_VIEW,
  type McpToolDescriptor,
  type StudioAiCapabilitiesResponse,
  type StudioAiChatEvent,
  type StudioAiChatRequest,
  createStudioAgentSession,
} from "@honua/sdk-js/agent-tools";

const CAPABILITIES: StudioAiCapabilitiesResponse = {
  enabled: true,
  defaultProvider: "anthropic",
  providers: [
    {
      provider: "anthropic",
      kind: "anthropic",
      model: "test-model",
      maxTokens: 4096,
      toolSupport: true,
      streaming: true,
      isDefault: true,
      configured: true,
    },
  ],
};

const COMPOSITION_META = {
  [HONUA_STUDIO_TOOL_METADATA_KEY]: {
    family: HONUA_STUDIO_TOOL_FAMILY,
    view: HONUA_STUDIO_TOOL_SETUP_VIEW,
    revision: "setup.v1",
  },
};

function draftTool(name: string, extraProp?: string): McpToolDescriptor {
  const properties: Record<string, unknown> = {
    draftId: { type: "string" },
    generation: { type: "integer" },
    ...(extraProp ? { [extraProp]: { type: "string" } } : {}),
  };
  return {
    name,
    description: `Server tool ${name}.`,
    inputSchema: { type: "object", properties, required: Object.keys(properties) },
    _meta: COMPOSITION_META,
  };
}

function textTurn(text: string): readonly StudioAiChatEvent[] {
  return [
    { type: "messageStart", model: "test-model" },
    { type: "textDelta", text },
    { type: "messageStop", stopReason: "endTurn" },
  ];
}

function toolTurn(
  calls: ReadonlyArray<{ readonly id: string; readonly name: string; readonly args: Record<string, unknown> }>,
): readonly StudioAiChatEvent[] {
  const events: StudioAiChatEvent[] = [{ type: "messageStart", model: "test-model" }];
  for (const call of calls) {
    events.push({ type: "toolCallStart", toolCallId: call.id, toolName: call.name });
    events.push({ type: "toolCallStop", toolCallId: call.id, toolArguments: call.args });
  }
  events.push({ type: "messageStop", stopReason: "toolCall" });
  return events;
}

function sseBody(events: readonly StudioAiChatEvent[]): string {
  return events
    .map(
      ({ type, ...rest }) =>
        `event: ${CHAT_EVENT_TYPE_TO_SSE_NAME[type]}\ndata: ${JSON.stringify({ type, ...rest })}\n\n`,
    )
    .join("");
}

function jsonResponse(body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json", ...headers },
  });
}

interface McpReply {
  readonly isError?: boolean;
  readonly result: Record<string, unknown>;
}

interface RosterServerConfig {
  readonly tools: readonly McpToolDescriptor[];
  readonly turns: ReadonlyArray<readonly StudioAiChatEvent[]>;
  readonly mcpReplies?: readonly McpReply[];
}

interface RosterServer {
  readonly fetchImpl: typeof fetch;
  readonly chatRequests: StudioAiChatRequest[];
  readonly mcpCalls: Array<{ readonly name: string; readonly arguments: Record<string, unknown> }>;
  setTools(tools: readonly McpToolDescriptor[]): void;
}

interface McpHandled {
  readonly response: Response;
  readonly call?: { readonly name: string; readonly arguments: Record<string, unknown> };
}

function handleMcp(body: string, tools: readonly McpToolDescriptor[], nextReply: () => McpReply): McpHandled {
  const { id, method, params } = JSON.parse(body) as { id: string; method: string; params?: Record<string, unknown> };
  if (method === "initialize") {
    return {
      response: jsonResponse(
        { jsonrpc: "2.0", id, result: { protocolVersion: "2025-03-26" } },
        { "mcp-session-id": "s-1" },
      ),
    };
  }
  if (method === "tools/list") {
    return { response: jsonResponse({ jsonrpc: "2.0", id, result: { tools } }) };
  }
  const call = { name: String(params?.name), arguments: (params?.arguments ?? {}) as Record<string, unknown> };
  const reply = nextReply();
  return {
    call,
    response: jsonResponse({
      jsonrpc: "2.0",
      id,
      result: { ...(reply.isError ? { isError: true } : {}), structuredContent: reply.result },
    }),
  };
}

function createRosterServer(config: RosterServerConfig): RosterServer {
  let currentTools = config.tools;
  const replies = [...(config.mcpReplies ?? [])];
  const turns = [...config.turns];
  const chatRequests: StudioAiChatRequest[] = [];
  const mcpCalls: RosterServer["mcpCalls"] = [];
  const nextReply = (): McpReply => replies.shift() ?? { result: { draftId: "draft-1", generation: 5 } };

  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    if (url.endsWith("/v1/studio/ai/capabilities")) return jsonResponse({ success: true, data: CAPABILITIES });
    if (url.endsWith("/v1/studio/ai/chat")) {
      chatRequests.push(JSON.parse(String(init?.body)) as StudioAiChatRequest);
      const events = turns.shift() ?? textTurn("done");
      return new Response(sseBody(events), { status: 200, headers: { "content-type": "text/event-stream" } });
    }
    if (url.endsWith("/mcp")) {
      const handled = handleMcp(String(init?.body), currentTools, nextReply);
      if (handled.call) mcpCalls.push(handled.call);
      return handled.response;
    }
    throw new Error(`Unexpected request: ${url}`);
  }) as typeof fetch;

  return {
    fetchImpl,
    chatRequests,
    mcpCalls,
    setTools(tools) {
      currentTools = tools;
    },
  };
}

function startSession(config: RosterServerConfig) {
  const server = createRosterServer(config);
  const session = createStudioAgentSession({
    baseUrl: "/api",
    fetchImpl: server.fetchImpl,
    draft: { draftId: "draft-1", generation: 4 },
  });
  return { server, session };
}

describe("StudioAgentSession extra server tool", () => {
  it("routes a classified extra tool and refuses an unrecognized extra tool", async () => {
    const unrecognized: McpToolDescriptor = {
      name: "honua_studio_unrecognized_extra",
      description: "Unclassified server tool.",
      inputSchema: { type: "object" },
    };
    const { server, session } = startSession({
      tools: [draftTool("honua_studio_get_draft"), draftTool("honua_studio_add_annotation", "text"), unrecognized],
      turns: [
        toolTurn([
          { id: "c1", name: "honua_studio_add_annotation", args: { text: "Check parcel" } },
          { id: "c2", name: "honua_studio_unrecognized_extra", args: {} },
        ]),
        textTurn("Done."),
      ],
    });

    const turn = await session.chat("Add an annotation.");

    expect(turn.status).toBe("completed");
    expect(session.toolDiscovery?.missingRequired).toEqual([]);
    expect(session.compositionTools).toEqual(["honua_studio_get_draft", "honua_studio_add_annotation"]);
    expect(server.chatRequests[0]?.tools?.map((tool) => tool.name)).not.toContain("honua_studio_unrecognized_extra");
    expect(turn.toolCalls[0]).toMatchObject({ plane: "composition", ok: true, draft: { generation: 5 } });
    expect(turn.toolCalls[1]).toMatchObject({ plane: "composition", ok: false });
    expect(turn.toolCalls[1]?.errorMessage).toContain('Tool "honua_studio_unrecognized_extra" is not routable');
    expect(server.mcpCalls).toEqual([
      { name: "honua_studio_add_annotation", arguments: { draftId: "draft-1", generation: 4, text: "Check parcel" } },
    ]);
  });
});

describe("StudioAgentSession missing server tool", () => {
  it("accepts a smaller roster without diagnostics and refuses calls to an unoffered tool", async () => {
    const { server, session } = startSession({
      tools: [draftTool("honua_studio_add_layer")],
      turns: [
        toolTurn([{ id: "c1", name: "honua_studio_remove_layer", args: { layerId: "roads" } }]),
        textTurn("Not offered."),
      ],
    });

    const turn = await session.chat("Remove roads.");

    expect(session.toolDiscovery?.missingRequired).toEqual([]);
    expect(session.toolDiscovery?.diagnostics).toEqual([]);
    expect(session.compositionTools).toEqual(["honua_studio_add_layer"]);
    expect(turn.toolCalls[0]).toMatchObject({ plane: "unknown", toolName: "honua_studio_remove_layer", ok: false });
    expect(turn.toolCalls[0]?.errorMessage).toContain(
      'No tool named "honua_studio_remove_layer" is offered by the server',
    );
    expect(server.mcpCalls).toEqual([]);
  });
});

describe("StudioAgentSession conflict reload with missing get_draft", () => {
  it("refuses draft conflict reload when honua_studio_get_draft is not offered", async () => {
    const { server, session } = startSession({
      tools: [draftTool("honua_studio_add_layer", "layer")],
      turns: [
        toolTurn([{ id: "c1", name: "honua_studio_add_layer", args: { layer: "roads" } }]),
        textTurn("Conflict."),
      ],
      mcpReplies: [{ isError: true, result: { code: "failed_precondition", message: "stale generation" } }],
    });

    const turn = await session.chat("Add roads.");

    expect(server.mcpCalls.map((call) => call.name)).toEqual(["honua_studio_add_layer"]);
    expect(turn.toolCalls[0]).toMatchObject({ plane: "composition", ok: false, errorCode: "failed_precondition" });
    expect(turn.toolCalls[0]?.errorMessage).toContain(
      'No tool named "honua_studio_get_draft" is offered by the server',
    );
  });
});

describe("StudioAgentSession renamed server tool", () => {
  it("routes a renamed tool and refuses the retired name with a clear message", async () => {
    const { server, session } = startSession({
      tools: [draftTool("honua_studio_get_draft"), draftTool("honua_studio_attach_layer", "layer")],
      turns: [
        toolTurn([
          { id: "c-old", name: "honua_studio_add_layer", args: { layer: "roads" } },
          { id: "c-new", name: "honua_studio_attach_layer", args: { layer: "roads" } },
        ]),
        textTurn("Attached."),
      ],
    });

    const turn = await session.chat("Attach roads.");

    expect(session.toolDiscovery?.missingRequired).toEqual([]);
    expect(session.compositionTools).toEqual(["honua_studio_get_draft", "honua_studio_attach_layer"]);
    expect(turn.toolCalls[0]).toMatchObject({ plane: "unknown", toolName: "honua_studio_add_layer", ok: false });
    expect(turn.toolCalls[0]?.errorMessage).toContain(
      'No tool named "honua_studio_add_layer" is offered by the server',
    );
    expect(turn.toolCalls[1]).toMatchObject({ plane: "composition", toolName: "honua_studio_attach_layer", ok: true });
    expect(server.mcpCalls).toEqual([
      { name: "honua_studio_attach_layer", arguments: { draftId: "draft-1", generation: 4, layer: "roads" } },
    ]);
  });
});

describe("StudioAgentSession mid-session tool rename", () => {
  it("refuses a retired tool after refreshTools and routes its replacement", async () => {
    const { server, session } = startSession({
      tools: [draftTool("honua_studio_add_layer")],
      turns: [
        textTurn("ready"),
        toolTurn([
          { id: "c-old", name: "honua_studio_add_layer", args: {} },
          { id: "c-new", name: "honua_studio_attach_layer", args: {} },
        ]),
        textTurn("done"),
      ],
    });

    await session.chat("first");
    server.setTools([draftTool("honua_studio_attach_layer")]);
    await session.refreshTools();

    const turn = await session.chat("second");

    expect(session.compositionTools).toEqual(["honua_studio_attach_layer"]);
    expect(turn.toolCalls[0]).toMatchObject({ plane: "unknown", toolName: "honua_studio_add_layer", ok: false });
    expect(turn.toolCalls[0]?.errorMessage).toContain(
      'No tool named "honua_studio_add_layer" is offered by the server',
    );
    expect(turn.toolCalls[1]).toMatchObject({ plane: "composition", toolName: "honua_studio_attach_layer", ok: true });
    expect(server.mcpCalls.map((call) => call.name)).toEqual(["honua_studio_attach_layer"]);
  });
});
