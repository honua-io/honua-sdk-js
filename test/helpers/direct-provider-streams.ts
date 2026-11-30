/**
 * Scripted model-provider streams for the chat transport tests: one logical
 * turn encoded as the Studio AI proxy's SSE, Anthropic Messages events and
 * OpenAI-compatible chat-completion chunks, served one byte per chunk.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  CHAT_EVENT_TYPE_TO_SSE_NAME,
  type ChatTransport,
  DirectProviderTransport,
  type McpToolsListResult,
  SseChatTransport,
  type StudioAiChatEvent,
  type StudioAiChatRequest,
} from "@honua/sdk-js/studio-agent";

export const MODEL = "claude-opus-5-5";
export const API_KEY = "user-supplied-key";

export interface LogicalToolCall {
  readonly id: string;
  readonly name: string;
  readonly args: Readonly<Record<string, unknown>>;
}

/** One model turn, independent of how a provider frames it. */
export interface LogicalTurn {
  readonly text?: string;
  readonly toolCalls?: readonly LogicalToolCall[];
}

export type TransportKind = "proxy-sse" | "anthropic-messages" | "openai-chat-completions";
export const TRANSPORT_KINDS: readonly TransportKind[] = ["proxy-sse", "anthropic-messages", "openai-chat-completions"];

export function frame(event: string | undefined, data: unknown): string {
  return `${event ? `event: ${event}\n` : ""}data: ${typeof data === "string" ? data : JSON.stringify(data)}\n\n`;
}

export function proxyFrames(turn: LogicalTurn): string {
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

export function anthropicToolBlocks(calls: readonly LogicalToolCall[], firstIndex: number): string[] {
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
export function anthropicFrames(turn: LogicalTurn): string {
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

export function anthropicEnvelope(turn: LogicalTurn, blocks: readonly string[]): string {
  const stopReason = turn.toolCalls?.length ? "tool_use" : "end_turn";
  return [
    frame("message_start", { type: "message_start", message: { model: MODEL, usage: { input_tokens: 12 } } }),
    frame("ping", { type: "ping" }),
    ...blocks,
    frame("message_delta", { type: "message_delta", delta: { stop_reason: stopReason }, usage: { output_tokens: 7 } }),
    frame("message_stop", { type: "message_stop" }),
  ].join("");
}

export function openAiFrames(turn: LogicalTurn): string {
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

export const ENCODERS: Readonly<Record<TransportKind, (turn: LogicalTurn) => string>> = {
  "proxy-sse": proxyFrames,
  "anthropic-messages": anthropicFrames,
  "openai-chat-completions": openAiFrames,
};

export const CHAT_PATHS: Readonly<Record<TransportKind, string>> = {
  "proxy-sse": "/api/v1/studio/ai/chat",
  "anthropic-messages": "https://provider.test/v1/messages",
  "openai-chat-completions": "https://provider.test/v1/chat/completions",
};

/** Streams `body` one byte per chunk, so every frame boundary is split. */
export function byteStream(body: string, signal: AbortSignal | null | undefined): ReadableStream<Uint8Array> {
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

export interface RecordedChat {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: Record<string, unknown>;
  readonly redirect: RequestRedirect | undefined;
}

export interface ScriptedProvider {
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

const fixturesDir = resolve(dirname(fileURLToPath(import.meta.url)), "../fixtures/studio-agent");
const TOOL_PAGE = JSON.parse(
  readFileSync(resolve(fixturesDir, "tools-list.page1.v1.json"), "utf8"),
) as McpToolsListResult;

interface McpAnswer {
  readonly response: Response;
  readonly toolCall?: { readonly name: string; readonly arguments: unknown };
}

function answerMcp(envelope: Record<string, unknown>): McpAnswer {
  if (envelope.method === "initialize") {
    return { response: mcpReply(envelope.id, { protocolVersion: "2025-03-26" }, { "mcp-session-id": "session-1" }) };
  }
  if (envelope.method === "tools/list") return { response: mcpReply(envelope.id, { tools: TOOL_PAGE.tools }) };
  const params = envelope.params as { readonly name: string; readonly arguments: unknown };
  const result = { structuredContent: { draftId: "draft-1", generation: 3, layerId: "parcels" } };
  return { response: mcpReply(envelope.id, result), toolCall: { name: params.name, arguments: params.arguments } };
}

export function scriptedProvider(kind: TransportKind, turns: readonly LogicalTurn[]): ScriptedProvider {
  const chats: RecordedChat[] = [];
  const mcpCalls: ScriptedProvider["mcpCalls"] = [];
  const queue = [...turns];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    if (url.endsWith("/mcp")) {
      const answer = answerMcp(body);
      if (answer.toolCall) mcpCalls.push(answer.toolCall);
      return answer.response;
    }
    if (url !== CHAT_PATHS[kind]) throw new Error(`Unexpected request: ${url}`);
    chats.push({ url, headers: { ...(init?.headers as Record<string, string>) }, body, redirect: init?.redirect });
    const turn = queue.shift() ?? { text: "" };
    return new Response(byteStream(ENCODERS[kind](turn), init?.signal), {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });
  }) as typeof fetch;
  return { fetchImpl, chats, mcpCalls };
}

export function transportFor(kind: TransportKind, fetchImpl: typeof fetch): ChatTransport {
  if (kind === "proxy-sse") return new SseChatTransport({ baseUrl: "/api", fetchImpl });
  return new DirectProviderTransport({
    api: kind,
    baseUrl: "https://provider.test/v1/",
    model: MODEL,
    credentials: { getApiKey: () => API_KEY },
    fetchImpl,
  });
}

export async function collect(
  transport: ChatTransport,
  request: StudioAiChatRequest,
  signal = new AbortController().signal,
) {
  const events: StudioAiChatEvent[] = [];
  for await (const event of transport.streamChat(request, signal)) events.push(event);
  return events;
}

/** The turn a session reads from the events: what every transport must agree on. */
export function logicalTurn(events: readonly StudioAiChatEvent[]) {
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

export const ADD_LAYER: LogicalToolCall = {
  id: "toolu_1",
  name: "honua_studio_add_layer",
  args: { layer: { id: "parcels", sourceId: "parcels" } },
};
export const SET_VIEW: LogicalToolCall = { id: "toolu_2", name: "honua_studio_set_view", args: { zoom: 12 } };
export const USER_TURN: StudioAiChatRequest = { messages: [{ role: "user", content: "Add the parcels layer." }] };

export function followUpRequest(tools: StudioAiChatRequest["tools"]): StudioAiChatRequest {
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

/** A provider answer that streams `body` and then never closes the connection. */
export function heldOpenResponse(body: string): Response {
  const bytes = new TextEncoder().encode(body);
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes);
      },
    }),
    { status: 200 },
  );
}

/** A fetch that answers every chat request with the given raw stream body. */
export function rawStreamFetch(body: string): typeof fetch {
  return (async () => new Response(byteStream(body, undefined), { status: 200 })) as unknown as typeof fetch;
}
