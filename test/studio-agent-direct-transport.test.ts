import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ChatTransportError,
  DirectProviderTransport,
  type StudioAiChatEvent,
  createStudioAgentSession,
} from "@honua/sdk-js/studio-agent";

import {
  ADD_LAYER,
  API_KEY,
  MODEL,
  SET_VIEW,
  TRANSPORT_KINDS,
  USER_TURN,
  collect,
  logicalTurn,
  scriptedProvider,
  transportFor,
} from "./helpers/direct-provider-streams.js";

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
});

describe("DirectProviderTransport: browser access and capabilities", () => {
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
