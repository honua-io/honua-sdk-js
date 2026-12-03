import type { SseFrame } from "../core/sse-parser.js";
/**
 * OpenAI-compatible Chat Completions wire format for
 * {@link DirectProviderTransport}: `POST {baseUrl}/chat/completions` with
 * `stream: true`. The same shape is served by local and self-hosted model
 * servers, so the base URL alone selects one.
 *
 * @module
 */
import type {
  StudioAiChatEvent,
  StudioAiChatMessage,
  StudioAiChatRequest,
  StudioAiStopReason,
  StudioAiToolChoice,
} from "./ai-contract.js";
import {
  type DirectProviderAdapter,
  type DirectProviderRequestDefaults,
  type DirectProviderStreamMapper,
  asRecord,
  confirmedToolStops,
  messageStopEvent,
  optionalNumber,
  optionalString,
  toolCallStopEvent,
  truncatedStreamEvent,
} from "./direct-provider-adapter.js";

const STOP_REASONS: Readonly<Record<string, StudioAiStopReason>> = {
  stop: "EndTurn",
  tool_calls: "ToolCall",
  function_call: "ToolCall",
  length: "MaxTokens",
  content_filter: "ContentFilter",
};

function toolChoice(choice: StudioAiToolChoice): unknown {
  if (choice.mode === "specific") return { type: "function", function: { name: choice.toolName ?? "" } };
  return choice.mode;
}

function toOpenAiMessage(message: StudioAiChatMessage): Record<string, unknown> {
  if (message.role === "tool")
    return { role: "tool", tool_call_id: message.toolCallId ?? "", content: message.content };
  if (message.role !== "assistant" || !message.toolCalls?.length)
    return { role: message.role, content: message.content };
  return {
    role: "assistant",
    content: message.content || null,
    tool_calls: message.toolCalls.map((call) => ({
      id: call.id,
      type: "function",
      function: { name: call.name, arguments: JSON.stringify(call.arguments) },
    })),
  };
}

function requestBody(request: StudioAiChatRequest, defaults: DirectProviderRequestDefaults): unknown {
  return {
    model: defaults.model,
    stream: true,
    stream_options: { include_usage: true },
    [defaults.tokenLimitField]: defaults.maxTokens,
    messages: [
      ...(request.system ? [{ role: "system", content: request.system }] : []),
      ...request.messages.map(toOpenAiMessage),
    ],
    ...(request.tools && request.tools.length > 0
      ? {
          tools: request.tools.map((tool) => ({
            type: "function",
            function: {
              name: tool.name,
              ...(tool.description ? { description: tool.description } : {}),
              parameters: tool.inputSchema,
            },
          })),
        }
      : {}),
    ...(request.toolChoice ? { tool_choice: toolChoice(request.toolChoice) } : {}),
    ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
  };
}

interface OpenToolCall {
  readonly toolCallId: string;
  argumentText: string;
}

class OpenAiStreamMapper implements DirectProviderStreamMapper {
  readonly #toolCalls = new Map<number, OpenToolCall>();
  readonly #fallbackModel: string;
  #started = false;
  #stopped = false;
  #stopReason: StudioAiStopReason | undefined;
  #promptTokens: number | undefined;
  #completionTokens: number | undefined;

  public constructor(fallbackModel: string) {
    this.#fallbackModel = fallbackModel;
  }

  public map(frame: SseFrame): readonly StudioAiChatEvent[] {
    if (frame.data.trim() === "[DONE]") return this.finish();
    let chunk: Record<string, unknown>;
    try {
      chunk = asRecord(JSON.parse(frame.data));
    } catch {
      return [];
    }
    if (chunk.error !== undefined) {
      this.#stopped = true;
      return [errorEvent(asRecord(chunk.error))];
    }
    const events = this.#start(chunk);
    const usage = asRecord(chunk.usage);
    this.#promptTokens = optionalNumber(usage.prompt_tokens) ?? this.#promptTokens;
    this.#completionTokens = optionalNumber(usage.completion_tokens) ?? this.#completionTokens;
    const choices = Array.isArray(chunk.choices) ? chunk.choices : [];
    for (const choice of choices) events.push(...this.#choice(asRecord(choice)));
    return events;
  }

  /** At `[DONE]` or end of stream: a turn that never reported why it stopped was cut off. */
  public finish(): readonly StudioAiChatEvent[] {
    if (this.#stopped) return [];
    if (this.#stopReason !== undefined) return this.#complete();
    this.#stopped = true;
    return [truncatedStreamEvent()];
  }

  #complete(): readonly StudioAiChatEvent[] {
    if (this.#stopped) return [];
    this.#stopped = true;
    const stops = confirmedToolStops(this.#stopReason, this.#closeToolCalls());
    return [...stops, messageStopEvent(this.#stopReason, this.#promptTokens, this.#completionTokens)];
  }

  #start(chunk: Record<string, unknown>): StudioAiChatEvent[] {
    if (this.#started) return [];
    this.#started = true;
    return [{ type: "messageStart", model: optionalString(chunk.model) ?? this.#fallbackModel }];
  }

  #choice(choice: Record<string, unknown>): StudioAiChatEvent[] {
    const delta = asRecord(choice.delta);
    const events: StudioAiChatEvent[] = [];
    const text = optionalString(delta.content);
    if (text) events.push({ type: "textDelta", text });
    const toolCalls = Array.isArray(delta.tool_calls) ? delta.tool_calls : [];
    for (const call of toolCalls) events.push(...this.#toolCallDelta(asRecord(call)));
    const finishReason = optionalString(choice.finish_reason);
    if (finishReason) this.#stopReason = this.#finishStopReason(finishReason);
    return events;
  }

  /** Local servers often end a tool-calling turn with `stop`; streamed calls make it a tool-call finish. */
  #finishStopReason(finishReason: string): StudioAiStopReason {
    if (finishReason === "stop" && this.#toolCalls.size > 0) return "ToolCall";
    return STOP_REASONS[finishReason] ?? "EndTurn";
  }

  #toolCallDelta(call: Record<string, unknown>): StudioAiChatEvent[] {
    const index = optionalNumber(call.index) ?? this.#toolCalls.size;
    const fn = asRecord(call.function);
    const events: StudioAiChatEvent[] = [];
    let open = this.#toolCalls.get(index);
    if (!open) {
      open = { toolCallId: optionalString(call.id) ?? `call-${index}`, argumentText: "" };
      this.#toolCalls.set(index, open);
      events.push({ type: "toolCallStart", toolCallId: open.toolCallId, toolName: optionalString(fn.name) ?? "" });
    }
    const argumentsDelta = optionalString(fn.arguments);
    if (argumentsDelta) {
      open.argumentText += argumentsDelta;
      events.push({ type: "toolCallDelta", toolCallId: open.toolCallId, toolArgumentsDelta: argumentsDelta });
    }
    return events;
  }

  #closeToolCalls(): StudioAiChatEvent[] {
    const events = [...this.#toolCalls.values()].map((call) => toolCallStopEvent(call.toolCallId, call.argumentText));
    this.#toolCalls.clear();
    return events;
  }
}

function errorEvent(error: Record<string, unknown>): StudioAiChatEvent {
  const errorCode = optionalString(error.code) ?? optionalString(error.type);
  return {
    type: "error",
    errorMessage: optionalString(error.message) ?? "The model provider reported an error.",
    ...(errorCode ? { errorCode } : {}),
  };
}

export function createOpenAiChatCompletionsAdapter(): DirectProviderAdapter {
  return {
    endpoint: (baseUrl) => `${baseUrl}/chat/completions`,
    headers: (apiKey) => ({
      "content-type": "application/json",
      accept: "text/event-stream",
      ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
    }),
    body: requestBody,
    createStreamMapper: (defaults) => new OpenAiStreamMapper(defaults.model),
  };
}
