import { describe, expect, it } from "vitest";

import { ANTHROPIC_MESSAGES_API_VERSION, DirectProviderTransport } from "@honua/sdk-js/studio-agent";

import {
  ADD_LAYER,
  API_KEY,
  MODEL,
  USER_TURN,
  byteStream,
  collect,
  followUpRequest,
  frame,
  scriptedProvider,
  transportFor,
} from "./helpers/direct-provider-streams.js";

describe("DirectProviderTransport: Anthropic reasoning replay", () => {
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
});

describe("DirectProviderTransport: Anthropic tool results and tool choice", () => {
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
});

describe("DirectProviderTransport: Anthropic key and error events", () => {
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
});

describe("DirectProviderTransport: OpenAI-compatible local servers", () => {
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
