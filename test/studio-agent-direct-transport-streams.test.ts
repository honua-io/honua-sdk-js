import { describe, expect, it } from "vitest";

import { DirectProviderTransport, type StudioAiChatEvent } from "@honua/sdk-js/studio-agent";

import {
  ADD_LAYER,
  API_KEY,
  MODEL,
  USER_TURN,
  anthropicToolBlocks,
  collect,
  frame,
  heldOpenResponse,
  rawStreamFetch,
  scriptedProvider,
  transportFor,
} from "./helpers/direct-provider-streams.js";

function direct(api: "anthropic-messages" | "openai-chat-completions", fetchImpl: typeof fetch) {
  return new DirectProviderTransport({
    api,
    baseUrl: "https://provider.test/v1",
    model: MODEL,
    credentials: { getApiKey: () => API_KEY },
    fetchImpl,
  });
}

function types(events: readonly StudioAiChatEvent[]): string[] {
  return events.map((event) => event.type);
}

const OPENAI_TOOL_DELTA = frame(undefined, {
  model: MODEL,
  choices: [
    {
      index: 0,
      delta: { tool_calls: [{ index: 0, id: ADD_LAYER.id, function: { name: ADD_LAYER.name, arguments: "{}" } }] },
      finish_reason: null,
    },
  ],
});

describe("direct transports run a tool call only on a confirmed tool-use finish", () => {
  it("withholds the stop of a tool call cut off by the output ceiling", async () => {
    const finish = frame(undefined, { model: MODEL, choices: [{ index: 0, delta: {}, finish_reason: "length" }] });
    const events = await collect(
      direct("openai-chat-completions", rawStreamFetch(`${OPENAI_TOOL_DELTA}${finish}`)),
      USER_TURN,
    );
    expect(types(events)).toEqual(["messageStart", "toolCallStart", "toolCallDelta", "messageStop"]);
    expect(events.at(-1)?.stopReason).toBe("MaxTokens");
  });

  it("reports a chat-completions stream that ends without a finish reason", async () => {
    const events = await collect(direct("openai-chat-completions", rawStreamFetch(OPENAI_TOOL_DELTA)), USER_TURN);
    expect(types(events)).toEqual(["messageStart", "toolCallStart", "toolCallDelta", "error"]);
    expect(events.at(-1)?.errorCode).toBe("stream_truncated");
  });

  it("reports a Messages stream that ends before message_stop and withholds its tool stops", async () => {
    const start = frame("message_start", { type: "message_start", message: { model: MODEL } });
    const body = [start, ...anthropicToolBlocks([ADD_LAYER], 0)].join("");
    const events = await collect(direct("anthropic-messages", rawStreamFetch(body)), USER_TURN);
    expect(types(events)).not.toContain("toolCallStop");
    expect(events.at(-1)).toMatchObject({ type: "error", errorCode: "stream_truncated" });
  });
});

describe("chat-completions finish reasons", () => {
  it("runs tool calls a local server finished with stop", async () => {
    const finish = frame(undefined, { model: MODEL, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
    const body = `${OPENAI_TOOL_DELTA}${finish}${frame(undefined, "[DONE]")}`;
    const events = await collect(direct("openai-chat-completions", rawStreamFetch(body)), USER_TURN);
    expect(types(events)).toContain("toolCallStop");
    expect(events.at(-1)).toMatchObject({ type: "messageStop", stopReason: "ToolCall" });
  });

  it("treats [DONE] without a finish reason as a truncated turn", async () => {
    const body = `${OPENAI_TOOL_DELTA}${frame(undefined, "[DONE]")}`;
    const events = await collect(direct("openai-chat-completions", rawStreamFetch(body)), USER_TURN);
    expect(events.at(-1)).toMatchObject({ type: "error", errorCode: "stream_truncated" });
  });
});

describe("direct transport connection handling", () => {
  it("ends the turn at the terminal event even when the provider keeps the socket open", async () => {
    const body = [
      frame("message_start", { type: "message_start", message: { model: MODEL } }),
      frame("message_delta", {
        type: "message_delta",
        delta: { stop_reason: "end_turn" },
        usage: { output_tokens: 1 },
      }),
      frame("message_stop", { type: "message_stop" }),
    ].join("");
    const fetchImpl = (async () => heldOpenResponse(body)) as unknown as typeof fetch;
    const events = await collect(direct("anthropic-messages", fetchImpl), USER_TURN);
    expect(types(events)).toEqual(["messageStart", "messageStop"]);
  });

  it("refuses to follow redirects, so the key header never reaches another origin", async () => {
    const provider = scriptedProvider("anthropic-messages", [{ text: "ok" }]);
    await collect(transportFor("anthropic-messages", provider.fetchImpl), USER_TURN);
    expect(provider.chats[0]?.redirect).toBe("error");
  });

  it("counts cached prompt tokens toward the prompt total", async () => {
    const usage = { input_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 20 };
    const body = [
      frame("message_start", { type: "message_start", message: { model: MODEL, usage } }),
      frame("message_delta", {
        type: "message_delta",
        delta: { stop_reason: "end_turn" },
        usage: { output_tokens: 3 },
      }),
      frame("message_stop", { type: "message_stop" }),
    ].join("");
    const events = await collect(direct("anthropic-messages", rawStreamFetch(body)), USER_TURN);
    expect(events.at(-1)).toMatchObject({ type: "messageStop", promptTokens: 125, completionTokens: 3 });
  });
});

describe("provider failures", () => {
  it("never repeats the provider's message on an authentication failure", async () => {
    const quoted = { error: { message: `Invalid key ${API_KEY.slice(0, 8)}...` } };
    const fetchImpl = (async () => new Response(JSON.stringify(quoted), { status: 401 })) as unknown as typeof fetch;
    const failure = collect(direct("anthropic-messages", fetchImpl), USER_TURN);
    await expect(failure).rejects.toThrow("The model provider responded 401 for the chat request.");
    await expect(failure).rejects.not.toThrow(API_KEY.slice(0, 8));
  });

  it("keeps the provider's message for other failures", async () => {
    const body = { error: { message: "Model is overloaded" } };
    const fetchImpl = (async () => new Response(JSON.stringify(body), { status: 529 })) as unknown as typeof fetch;
    await expect(collect(direct("anthropic-messages", fetchImpl), USER_TURN)).rejects.toThrow(
      /529.*Model is overloaded/,
    );
  });
});

describe("OpenAI-compatible output ceiling field", () => {
  it("sends the ceiling under the configured field", async () => {
    const provider = scriptedProvider("openai-chat-completions", [{ text: "ok" }]);
    const transport = new DirectProviderTransport({
      api: "openai-chat-completions",
      baseUrl: "https://provider.test/v1",
      model: MODEL,
      maxTokens: 900,
      tokenLimitField: "max_completion_tokens",
      fetchImpl: provider.fetchImpl,
    });
    await collect(transport, USER_TURN);
    expect(provider.chats[0]?.body).toMatchObject({ max_completion_tokens: 900 });
    expect(provider.chats[0]?.body).not.toHaveProperty("max_tokens");
  });
});
