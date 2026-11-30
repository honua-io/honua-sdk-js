import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ANTHROPIC_MESSAGES_API_VERSION,
  CHAT_EVENT_TYPE_TO_SSE_NAME,
  type ChatTransport,
  ChatTransportError,
  DirectProviderTransport,
  type McpToolsListResult,
  SseChatTransport,
  type StudioAiChatEvent,
  type StudioAiChatRequest,
  createStudioAgentSession,
} from "@honua/sdk-js/studio-agent";

const MODEL = "claude-opus-5-5";
const API_KEY = "user-supplied-key";

interface LogicalToolCall {
  readonly id: string;
  readonly name: string;
  readonly args: Readonly<Record<string, unknown>>;
}

/** One model turn, independent of how a provider frames it. */
interface LogicalTurn {
  readonly text?: string;
  readonly toolCalls?: readonly LogicalToolCall[];
}

type TransportKind = "proxy-sse" | "anthropic-messages" | "openai-chat-completions";
const TRANSPORT_KINDS: readonly TransportKind[] = ["proxy-sse", "anthropic-messages", "openai-chat-completions"];

function frame(event: string | undefined, data: unknown): string {
  return `${event ? `event: ${event}\n` : ""}data: ${typeof data === "string" ? data : JSON.stringify(data)}\n\n`;
}

function proxyFrames(turn: LogicalTurn): string {
  const events: StudioAiChatEvent[] = [{ type: "messageStart", model: MODEL }];
  if (turn.text) events.push({ type: "textDelta", text: turn.text });
  for (const call of turn.toolCalls ?? []) {
    events.push({ type: "toolCallStart", toolCallId: call.id, toolName: call.name });
    events.push({ type: "toolCallDelta", toolCallId: call.id, toolArgumentsDelta: JSON.stringify(call.args) });
    events.push({ type: "toolCallStop", toolCallId: call.id, toolArguments: call.args });
  }
  events.push({ type: "messageStop", stopReason: turn.toolCalls?.length ? "ToolCall" : "EndTurn" });
  return events.map(({ type, ...rest }) => frame(CHAT_EVENT_TYPE_TO_SSE_NAME[type], rest)).join("");
}

function anthropicToolBlocks(calls: readonly LogicalToolCall[], firstIndex: number): string[] {
  return calls.flatMap((call, offset) => {
    const index = firstIndex + offset;
    const json = JSON.stringify(call.args);
    const half = Math.ceil(json.length / 2);
    return [
      frame("content_block_start", {
        type: "content_block_start",
        index,
        content_block: { type: "tool_use", id: call.id, name: call.name, input: {} },
      }),
      ...[json.slice(0, half), json.slice(half)].map((partial) =>
        frame("content_block_delta", {
          type: "content_block_delta",
          index,
          delta: { type: "input_json_delta", partial_json: partial },
        }),
      ),
      frame("content_block_stop", { type: "content_block_stop", index }),
    ];
  });
}

/** A thinking block precedes every tool call, as current models stream it. */
function anthropicFrames(turn: LogicalTurn): string {
  const calls = turn.toolCalls ?? [];
  const blocks: string[] = [];
  if (calls.length > 0) {
    blocks.push(
      frame("content_block_start", {
        type: "content_block_start",
        index: 0,
        content_block: { type: "thinking", thinking: "" },
      }),
      frame("content_block_delta", {
        type: "content_block_delta",
        index: 0,
        delta: { type: "signature_delta", signature: `sig-${calls[0]?.id}` },
      }),
      frame("content_block_stop", { type: "content_block_stop", index: 0 }),
    );
  }
  const textIndex = blocks.length > 0 ? 1 : 0;
  if (turn.text) {
    blocks.push(
      frame("content_block_start", {
        type: "content_block_start",
        index: textIndex,
        content_block: { type: "text", text: "" },
      }),
      frame("content_block_delta", {
        type: "content_block_delta",
        index: textIndex,
        delta: { type: "text_delta", text: turn.text },
      }),
      frame("content_block_stop", { type: "content_block_stop", index: textIndex }),
    );
  }
  return anthropicEnvelope(turn, [...blocks, ...anthropicToolBlocks(calls, textIndex + (turn.text ? 1 : 0))]);
}

function anthropicEnvelope(turn: LogicalTurn, blocks: readonly string[]): string {
  const stopReason = turn.toolCalls?.length ? "tool_use" : "end_turn";
  return [
    frame("message_start", { type: "message_start", message: { model: MODEL, usage: { input_tokens: 12 } } }),
    frame("ping", { type: "ping" }),
    ...blocks,
    frame("message_delta", { type: "message_delta", delta: { stop_reason: stopReason }, usage: { output_tokens: 7 } }),
    frame("message_stop", { type: "message_stop" }),
  ].join("");
}

function openAiFrames(turn: LogicalTurn): string {
  const chunk = (delta: unknown, finish: string | null = null) =>
    frame(undefined, { model: MODEL, choices: [{ index: 0, delta, finish_reason: finish }] });
  const chunks = [chunk({ role: "assistant" })];
  if (turn.text) chunks.push(chunk({ content: turn.text }));
  (turn.toolCalls ?? []).forEach((call, index) => {
    const json = JSON.stringify(call.args);
    chunks.push(chunk({ tool_calls: [{ index, id: call.id, type: "function", function: { name: call.name } }] }));
    chunks.push(chunk({ tool_calls: [{ index, function: { arguments: json } }] }));
  });
  chunks.push(chunk({}, turn.toolCalls?.length ? "tool_calls" : "stop"));
  chunks.push(frame(undefined, { model: MODEL, choices: [], usage: { prompt_tokens: 12, completion_tokens: 7 } }));
  chunks.push(frame(undefined, "[DONE]"));
  return chunks.join("");
}

const ENCODERS: Readonly<Record<TransportKind, (turn: LogicalTurn) => string>> = {
  "proxy-sse": proxyFrames,
  "anthropic-messages": anthropicFrames,
  "openai-chat-completions": openAiFrames,
};

const CHAT_PATHS: Readonly<Record<TransportKind, string>> = {
  "proxy-sse": "/api/v1/studio/ai/chat",
  "anthropic-messages": "https://provider.test/v1/messages",
  "openai-chat-completions": "https://provider.test/v1/chat/completions",
};

/** Streams `body` one byte per chunk, so every frame boundary is split. */
function byteStream(body: string, signal: AbortSignal | null | undefined): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(body);
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (signal?.aborted) controller.error(new DOMException("Aborted", "AbortError"));
      else if (offset >= bytes.length) controller.close();
      else controller.enqueue(bytes.slice(offset, ++offset));
    },
  });
}

interface RecordedChat {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: Record<string, unknown>;
}

interface ScriptedProvider {
  readonly fetchImpl: typeof fetch;
  readonly chats: RecordedChat[];
  readonly mcpCalls: Array<{ readonly name: string; readonly arguments: unknown }>;
}

function mcpReply(id: unknown, result: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ jsonrpc: "2.0", id, result }), {
    status: 200,
    headers: { "content-type": "application/json", ...headers },
  });
}

const fixturesDir = resolve(dirname(fileURLToPath(import.meta.url)), "fixtures/studio-agent");
const TOOL_PAGE = JSON.parse(
  readFileSync(resolve(fixturesDir, "tools-list.page1.v1.json"), "utf8"),
) as McpToolsListResult;

function answerMcp(envelope: Record<string, unknown>, mcpCalls: ScriptedProvider["mcpCalls"]): Response {
  if (envelope.method === "initialize") {
    return mcpReply(envelope.id, { protocolVersion: "2025-03-26" }, { "mcp-session-id": "session-1" });
  }
  if (envelope.method === "tools/list") return mcpReply(envelope.id, { tools: TOOL_PAGE.tools });
  const params = envelope.params as { readonly name: string; readonly arguments: unknown };
  mcpCalls.push({ name: params.name, arguments: params.arguments });
  return mcpReply(envelope.id, { structuredContent: { draftId: "draft-1", generation: 3, layerId: "parcels" } });
}

function scriptedProvider(kind: TransportKind, turns: readonly LogicalTurn[]): ScriptedProvider {
  const chats: RecordedChat[] = [];
  const mcpCalls: ScriptedProvider["mcpCalls"] = [];
  const queue = [...turns];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    if (url.endsWith("/mcp")) return answerMcp(body, mcpCalls);
    if (url !== CHAT_PATHS[kind]) throw new Error(`Unexpected request: ${url}`);
    chats.push({ url, headers: { ...(init?.headers as Record<string, string>) }, body });
    const turn = queue.shift() ?? { text: "" };
    return new Response(byteStream(ENCODERS[kind](turn), init?.signal), {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });
  }) as typeof fetch;
  return { fetchImpl, chats, mcpCalls };
}

function transportFor(kind: TransportKind, fetchImpl: typeof fetch): ChatTransport {
  if (kind === "proxy-sse") return new SseChatTransport({ baseUrl: "/api", fetchImpl });
  return new DirectProviderTransport({
    api: kind,
    baseUrl: "https://provider.test/v1/",
    model: MODEL,
    credentials: { getApiKey: () => API_KEY },
    fetchImpl,
  });
}

async function collect(transport: ChatTransport, request: StudioAiChatRequest, signal = new AbortController().signal) {
  const events: StudioAiChatEvent[] = [];
  for await (const event of transport.streamChat(request, signal)) events.push(event);
  return events;
}

/** The turn a session reads from the events: what every transport must agree on. */
function logicalTurn(events: readonly StudioAiChatEvent[]) {
  const calls = new Map<string, { name: string; argumentText: string; args?: unknown }>();
  for (const event of events) {
    const id = event.toolCallId ?? "";
    if (event.type === "toolCallStart") calls.set(id, { name: event.toolName ?? "", argumentText: "" });
    const call = calls.get(id);
    if (event.type === "toolCallDelta" && call) call.argumentText += event.toolArgumentsDelta ?? "";
    if (event.type === "toolCallStop" && call) call.args = event.toolArguments;
  }
  return {
    text: events.map((event) => (event.type === "textDelta" ? event.text : "")).join(""),
    toolCalls: [...calls].map(([id, call]) => ({
      id,
      name: call.name,
      args: call.args,
      argumentText: call.argumentText,
    })),
    stopReason: events.find((event) => event.type === "messageStop")?.stopReason,
    lastType: events[events.length - 1]?.type,
  };
}

const ADD_LAYER: LogicalToolCall = {
  id: "toolu_1",
  name: "honua_studio_add_layer",
  args: { layer: { id: "parcels", sourceId: "parcels" } },
};
const SET_VIEW: LogicalToolCall = { id: "toolu_2", name: "honua_studio_set_view", args: { zoom: 12 } };
const USER_TURN: StudioAiChatRequest = { messages: [{ role: "user", content: "Add the parcels layer." }] };

describe.each(TRANSPORT_KINDS)("ChatTransport contract: %s", (kind) => {
  it("streams a text turn as text deltas ending in messageStop", async () => {
    const provider = scriptedProvider(kind, [{ text: "Here is the map." }]);
    const turn = logicalTurn(await collect(transportFor(kind, provider.fetchImpl), USER_TURN));
    expect(turn).toEqual({ text: "Here is the map.", toolCalls: [], stopReason: "EndTurn", lastType: "messageStop" });
  });

  it("streams parallel tool calls with their assembled arguments", async () => {
    const provider = scriptedProvider(kind, [{ text: "Adding it.", toolCalls: [ADD_LAYER, SET_VIEW] }]);
    const turn = logicalTurn(await collect(transportFor(kind, provider.fetchImpl), USER_TURN));
    expect(turn.text).toBe("Adding it.");
    expect(turn.stopReason).toBe("ToolCall");
    expect(turn.toolCalls).toEqual(
      [ADD_LAYER, SET_VIEW].map((call) => ({ ...call, argumentText: JSON.stringify(call.args) })),
    );
  });

  it("ends quietly when the caller aborts mid-stream", async () => {
    const provider = scriptedProvider(kind, [{ text: "A long answer that will be cut off." }]);
    const controller = new AbortController();
    const events: StudioAiChatEvent[] = [];
    for await (const event of transportFor(kind, provider.fetchImpl).streamChat(USER_TURN, controller.signal)) {
      events.push(event);
      controller.abort();
    }
    expect(events.some((event) => event.type === "messageStop")).toBe(false);
  });

  it("reports an unreachable endpoint and a non-2xx answer as ChatTransportError", async () => {
    const unreachable = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    await expect(collect(transportFor(kind, unreachable), USER_TURN)).rejects.toBeInstanceOf(ChatTransportError);
    const refused = (async () => new Response("{}", { status: 401 })) as unknown as typeof fetch;
    await expect(collect(transportFor(kind, refused), USER_TURN)).rejects.toThrow(/401/);
  });
});

describe.each(TRANSPORT_KINDS)("Studio tool loop over %s", (kind) => {
  it("dispatches a honua_studio_* call, feeds the result back, and lets the model continue", async () => {
    const provider = scriptedProvider(kind, [{ toolCalls: [ADD_LAYER] }, { text: "The parcels layer is on the map." }]);
    const session = createStudioAgentSession({
      baseUrl: "/api",
      fetchImpl: provider.fetchImpl,
      transport: transportFor(kind, provider.fetchImpl),
      system: "You compose Honua maps.",
      draft: { draftId: "draft-1", generation: 2 },
      studioTools: { allowlist: [ADD_LAYER.name], required: [] },
    });
    const turn = await session.chat("Add the parcels layer.");
    expect(turn.status).toBe("completed");
    expect(turn.text).toBe("The parcels layer is on the map.");
    expect(turn.rounds).toBe(2);
    expect(turn.toolCalls.map((call) => [call.toolCallId, call.toolName, call.ok])).toEqual([
      [ADD_LAYER.id, ADD_LAYER.name, true],
    ]);
    expect(provider.mcpCalls.map((call) => call.name)).toEqual([ADD_LAYER.name]);
    expect(
      session.messages.map((message) => [message.role, message.toolCallId ?? "", message.toolCalls?.length ?? 0]),
    ).toEqual([
      ["user", "", 0],
      ["assistant", "", 1],
      ["tool", ADD_LAYER.id, 0],
      ["assistant", "", 0],
    ]);
    expect(session.draft).toEqual({ draftId: "draft-1", generation: 3 });
  });
});

describe("DirectProviderTransport: Anthropic Messages request", () => {
  it("sends the key, version and tools, and replays the reasoning that preceded a tool call", async () => {
    const provider = scriptedProvider("anthropic-messages", [{ toolCalls: [ADD_LAYER] }, { text: "Done." }]);
    const transport = transportFor("anthropic-messages", provider.fetchImpl);
    const tools = [{ name: ADD_LAYER.name, description: "Add a layer.", inputSchema: { type: "object" } }];
    await collect(transport, { ...USER_TURN, system: "Compose maps.", tools, toolChoice: { mode: "auto" } });
    await collect(transport, followUpRequest(tools));
    const [first, second] = provider.chats;
    expect(first?.headers).toMatchObject({ "x-api-key": API_KEY, "anthropic-version": ANTHROPIC_MESSAGES_API_VERSION });
    expect(first?.headers).not.toHaveProperty("anthropic-dangerous-direct-browser-access");
    expect(first?.body).toMatchObject({
      model: MODEL,
      stream: true,
      system: "Compose maps.",
      tools: [{ name: ADD_LAYER.name, description: "Add a layer.", input_schema: { type: "object" } }],
      tool_choice: { type: "auto" },
    });
    expect(second?.body.messages).toEqual([
      { role: "user", content: [{ type: "text", text: "Add the parcels layer." }] },
      {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "", signature: `sig-${ADD_LAYER.id}` },
          { type: "tool_use", id: ADD_LAYER.id, name: ADD_LAYER.name, input: ADD_LAYER.args },
        ],
      },
      { role: "user", content: [{ type: "tool_result", tool_use_id: ADD_LAYER.id, content: '{"ok":true}' }] },
    ]);
  });

  it("merges parallel tool results into one user turn and maps forced tool choices", async () => {
    const provider = scriptedProvider("anthropic-messages", [{ text: "ok" }]);
    await collect(transportFor("anthropic-messages", provider.fetchImpl), {
      messages: [
        { role: "user", content: "go" },
        { role: "assistant", content: "", toolCalls: [{ ...ADD_LAYER, arguments: ADD_LAYER.args }] },
        { role: "tool", content: "a", toolCallId: "toolu_1" },
        { role: "tool", content: "b", toolCallId: "toolu_2" },
      ],
      toolChoice: { mode: "specific", toolName: ADD_LAYER.name },
      temperature: 0.2,
    });
    const body = provider.chats[0]?.body ?? {};
    expect((body.messages as unknown[])[2]).toEqual({
      role: "user",
      content: [
        { type: "tool_result", tool_use_id: "toolu_1", content: "a" },
        { type: "tool_result", tool_use_id: "toolu_2", content: "b" },
      ],
    });
    expect(body.tool_choice).toEqual({ type: "tool", name: ADD_LAYER.name });
    expect(body).not.toHaveProperty("temperature");
  });

  it("refuses to call the provider without a caller-supplied key", async () => {
    const provider = scriptedProvider("anthropic-messages", [{ text: "unused" }]);
    const transport = new DirectProviderTransport({
      api: "anthropic-messages",
      baseUrl: "https://provider.test/v1",
      model: MODEL,
      credentials: { getApiKey: async () => undefined },
      fetchImpl: provider.fetchImpl,
    });
    await expect(collect(transport, USER_TURN)).rejects.toThrow(/caller-supplied API key/);
    expect(provider.chats).toEqual([]);
  });

  it("maps an in-band provider error event", async () => {
    const body = frame("error", { type: "error", error: { type: "overloaded_error", message: "Overloaded" } });
    const fetchImpl = (async () =>
      new Response(byteStream(body, undefined), { status: 200 })) as unknown as typeof fetch;
    const events = await collect(transportFor("anthropic-messages", fetchImpl), USER_TURN);
    expect(events).toEqual([
      expect.objectContaining({ type: "error", errorMessage: "Overloaded", errorCode: "overloaded_error" }),
    ]);
  });
});

function followUpRequest(tools: StudioAiChatRequest["tools"]): StudioAiChatRequest {
  return {
    tools,
    messages: [
      ...USER_TURN.messages,
      {
        role: "assistant",
        content: "",
        toolCalls: [{ id: ADD_LAYER.id, name: ADD_LAYER.name, arguments: ADD_LAYER.args }],
      },
      { role: "tool", content: '{"ok":true}', toolCallId: ADD_LAYER.id, toolName: ADD_LAYER.name },
    ],
  };
}

describe("DirectProviderTransport: OpenAI-compatible request", () => {
  it("sends system, tool calls and tool results in chat-completions shape", async () => {
    const provider = scriptedProvider("openai-chat-completions", [{ text: "ok" }]);
    const tools = [{ name: ADD_LAYER.name, inputSchema: { type: "object" } }];
    await collect(transportFor("openai-chat-completions", provider.fetchImpl), {
      ...followUpRequest(tools),
      system: "Compose maps.",
      toolChoice: { mode: "required" },
      temperature: 0.2,
    });
    const chat = provider.chats[0];
    expect(chat?.headers.authorization).toBe(`Bearer ${API_KEY}`);
    expect(chat?.body).toMatchObject({
      model: MODEL,
      stream: true,
      tool_choice: "required",
      temperature: 0.2,
      tools: [{ type: "function", function: { name: ADD_LAYER.name, parameters: { type: "object" } } }],
      messages: [
        { role: "system", content: "Compose maps." },
        { role: "user", content: "Add the parcels layer." },
        {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id: ADD_LAYER.id,
              type: "function",
              function: { name: ADD_LAYER.name, arguments: JSON.stringify(ADD_LAYER.args) },
            },
          ],
        },
        { role: "tool", tool_call_id: ADD_LAYER.id, content: '{"ok":true}' },
      ],
    });
  });

  it("calls a local server with no key and reports usage on messageStop", async () => {
    const provider = scriptedProvider("openai-chat-completions", [{ text: "ok" }]);
    const transport = new DirectProviderTransport({
      api: "openai-chat-completions",
      baseUrl: "https://provider.test/v1",
      model: MODEL,
      fetchImpl: provider.fetchImpl,
    });
    const events = await collect(transport, USER_TURN);
    expect(provider.chats[0]?.headers).not.toHaveProperty("authorization");
    expect(events[events.length - 1]).toMatchObject({ type: "messageStop", promptTokens: 12, completionTokens: 7 });
    expect(events[events.length - 1]?.latencyMs).toBeGreaterThanOrEqual(0);
  });
});

describe("DirectProviderTransport: credentials and browser guardrail", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("asks the credential source on every request and keeps no copy of the key", async () => {
    const getApiKey = vi.fn(() => API_KEY);
    const provider = scriptedProvider("anthropic-messages", [{ text: "a" }, { text: "b" }]);
    const transport = new DirectProviderTransport({
      api: "anthropic-messages",
      baseUrl: "https://provider.test/v1",
      model: MODEL,
      credentials: { getApiKey },
      fetchImpl: provider.fetchImpl,
    });
    await collect(transport, USER_TURN);
    await collect(transport, USER_TURN);
    expect(getApiKey).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(transport)).not.toContain(API_KEY);
  });

  it("refuses to run in a browser page unless the key exposure is acknowledged", () => {
    vi.stubGlobal("window", {});
    vi.stubGlobal("document", {});
    const options = { api: "anthropic-messages", baseUrl: "https://provider.test/v1", model: MODEL } as const;
    expect(() => new DirectProviderTransport(options)).toThrow(/exposes the provider key/);
    expect(() => new DirectProviderTransport({ ...options, keyExposure: "browser-page" })).not.toThrow();
  });

  it("sends the browser-access header only for an acknowledged browser page", async () => {
    const provider = scriptedProvider("anthropic-messages", [{ text: "ok" }]);
    const transport = new DirectProviderTransport({
      api: "anthropic-messages",
      baseUrl: "https://provider.test/v1",
      model: MODEL,
      credentials: { getApiKey: () => API_KEY },
      keyExposure: "browser-page",
      fetchImpl: provider.fetchImpl,
    });
    await collect(transport, USER_TURN);
    expect(provider.chats[0]?.headers["anthropic-dangerous-direct-browser-access"]).toBe("true");
  });

  it("answers the session capability check itself, so the proxy is never asked", async () => {
    const provider = scriptedProvider("openai-chat-completions", [{ text: "ok" }]);
    const transport = transportFor("openai-chat-completions", provider.fetchImpl);
    const session = createStudioAgentSession({ transport, fetchImpl: provider.fetchImpl, disableToolDiscovery: true });
    await expect(session.resolveProvider()).resolves.toMatchObject({
      provider: "openai-chat-completions",
      model: MODEL,
      toolSupport: true,
    });
  });
});
