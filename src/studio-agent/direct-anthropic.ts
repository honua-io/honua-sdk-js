/**
 * Anthropic Messages wire format for {@link DirectProviderTransport}:
 * `POST {baseUrl}/messages` with `stream: true`.
 *
 * Reasoning blocks (`thinking`, `redacted_thinking`) that precede a tool call
 * must be sent back unchanged with that call on the next request, but the
 * provider-neutral history has no slot for them. The adapter therefore keeps
 * them in memory, keyed by the tool call they preceded, and re-attaches them
 * when the session replays that assistant message. They are never persisted.
 *
 * Sampling parameters (`temperature`) are not sent: the Messages API version
 * in {@link ANTHROPIC_MESSAGES_API_VERSION} rejects them on every model
 * (https://platform.claude.com/docs/en/api/versioning).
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
  parseFrameData,
  toolCallStopEvent,
  truncatedStreamEvent,
} from "./direct-provider-adapter.js";

/** The Messages API version this adapter speaks. */
export const ANTHROPIC_MESSAGES_API_VERSION = "2026-10-21";

const REMEMBERED_REASONING_LIMIT = 256;

type ContentBlock = Readonly<Record<string, unknown>>;
type ReasoningMemory = Map<string, readonly ContentBlock[]>;

interface AnthropicMessage {
  role: "user" | "assistant";
  content: ContentBlock[];
}

const STOP_REASONS: Readonly<Record<string, StudioAiStopReason>> = {
  end_turn: "EndTurn",
  stop_sequence: "EndTurn",
  tool_use: "ToolCall",
  max_tokens: "MaxTokens",
  refusal: "ContentFilter",
};

function toolChoice(choice: StudioAiToolChoice): ContentBlock {
  if (choice.mode === "none") return { type: "none" };
  if (choice.mode === "required") return { type: "any" };
  if (choice.mode === "specific") return { type: "tool", name: choice.toolName ?? "" };
  return { type: "auto" };
}

function assistantBlocks(message: StudioAiChatMessage, reasoning: ReasoningMemory): ContentBlock[] {
  const calls = message.toolCalls ?? [];
  const replayed = calls.length > 0 ? (reasoning.get(calls[0]?.id ?? "") ?? []) : [];
  return [
    ...replayed,
    ...(message.content ? [{ type: "text", text: message.content }] : []),
    ...calls.map((call) => ({ type: "tool_use", id: call.id, name: call.name, input: call.arguments })),
  ];
}

function toAnthropicMessage(message: StudioAiChatMessage, reasoning: ReasoningMemory): AnthropicMessage {
  if (message.role === "assistant") return { role: "assistant", content: assistantBlocks(message, reasoning) };
  if (message.role === "tool") {
    return {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: message.toolCallId ?? "", content: message.content }],
    };
  }
  return { role: "user", content: [{ type: "text", text: message.content }] };
}

/** Consecutive same-role turns merge: the API requires alternation, and parallel tool results share one turn. */
function anthropicMessages(messages: readonly StudioAiChatMessage[], reasoning: ReasoningMemory): AnthropicMessage[] {
  const merged: AnthropicMessage[] = [];
  for (const message of messages) {
    if (message.role === "system") continue;
    const next = toAnthropicMessage(message, reasoning);
    if (next.content.length === 0) continue;
    const previous = merged[merged.length - 1];
    if (previous?.role === next.role) previous.content.push(...next.content);
    else merged.push(next);
  }
  return merged;
}

function systemPrompt(request: StudioAiChatRequest): string | undefined {
  const parts = [request.system, ...request.messages.filter((m) => m.role === "system").map((m) => m.content)];
  const text = parts.filter((part): part is string => Boolean(part)).join("\n\n");
  return text || undefined;
}

function requestBody(
  request: StudioAiChatRequest,
  defaults: DirectProviderRequestDefaults,
  reasoning: ReasoningMemory,
): unknown {
  const system = systemPrompt(request);
  return {
    model: defaults.model,
    max_tokens: defaults.maxTokens,
    stream: true,
    ...(system ? { system } : {}),
    messages: anthropicMessages(request.messages, reasoning),
    ...(request.tools && request.tools.length > 0
      ? {
          tools: request.tools.map((tool) => ({
            name: tool.name,
            ...(tool.description ? { description: tool.description } : {}),
            input_schema: tool.inputSchema,
          })),
        }
      : {}),
    ...(request.toolChoice ? { tool_choice: toolChoice(request.toolChoice) } : {}),
  };
}

interface OpenBlock {
  readonly type: string;
  readonly toolCallId?: string;
  text: string;
  signature: string;
  readonly data?: string;
}

class AnthropicStreamMapper implements DirectProviderStreamMapper {
  readonly #blocks = new Map<number, OpenBlock>();
  readonly #reasoningBlocks: ContentBlock[] = [];
  readonly #toolCallIds: string[] = [];
  readonly #pendingToolStops: StudioAiChatEvent[] = [];
  #stopped = false;
  readonly #remember: (toolCallId: string, blocks: readonly ContentBlock[]) => void;
  #stopReason: StudioAiStopReason | undefined;
  #promptTokens: number | undefined;
  #completionTokens: number | undefined;

  public constructor(remember: (toolCallId: string, blocks: readonly ContentBlock[]) => void) {
    this.#remember = remember;
  }

  public map(frame: { readonly event: string; readonly data: string }): readonly StudioAiChatEvent[] {
    const data = parseFrameData(frame);
    if (!data) return [];
    switch (data.type) {
      case "message_start":
        return this.#messageStart(asRecord(data.message));
      case "content_block_start":
        return this.#blockStart(Number(data.index), asRecord(data.content_block));
      case "content_block_delta":
        return this.#blockDelta(Number(data.index), asRecord(data.delta));
      case "content_block_stop":
        return this.#blockStop(Number(data.index));
      case "message_delta":
        this.#messageDelta(asRecord(data.delta), asRecord(data.usage));
        return [];
      case "message_stop":
        return this.#messageStop();
      case "error":
        this.#stopped = true;
        return [errorEvent(asRecord(data.error))];
      default:
        return [];
    }
  }

  /** At end of stream: a turn without `message_stop` was cut off. */
  public finish(): readonly StudioAiChatEvent[] {
    if (this.#stopped) return [];
    this.#stopped = true;
    return [truncatedStreamEvent()];
  }

  #messageStart(message: Record<string, unknown>): readonly StudioAiChatEvent[] {
    this.#promptTokens = promptTokens(asRecord(message.usage));
    const model = optionalString(message.model);
    return [{ type: "messageStart", ...(model ? { model } : {}) }];
  }

  #blockStart(index: number, block: Record<string, unknown>): readonly StudioAiChatEvent[] {
    const type = optionalString(block.type) ?? "";
    const toolCallId = type === "tool_use" ? (optionalString(block.id) ?? `tool-${index}`) : undefined;
    const text = optionalString(block.text) ?? optionalString(block.thinking) ?? "";
    const data = optionalString(block.data);
    this.#blocks.set(index, {
      type,
      text,
      signature: optionalString(block.signature) ?? "",
      ...(toolCallId ? { toolCallId } : {}),
      ...(data === undefined ? {} : { data }),
    });
    if (toolCallId) {
      this.#toolCallIds.push(toolCallId);
      return [{ type: "toolCallStart", toolCallId, toolName: optionalString(block.name) ?? "" }];
    }
    return type === "text" && text ? [{ type: "textDelta", text }] : [];
  }

  #blockDelta(index: number, delta: Record<string, unknown>): readonly StudioAiChatEvent[] {
    const block = this.#blocks.get(index);
    if (!block) return [];
    if (delta.type === "text_delta") {
      const text = optionalString(delta.text) ?? "";
      return text ? [{ type: "textDelta", text }] : [];
    }
    if (delta.type === "input_json_delta" && block.toolCallId) {
      const partial = optionalString(delta.partial_json) ?? "";
      block.text += partial;
      return partial ? [{ type: "toolCallDelta", toolCallId: block.toolCallId, toolArgumentsDelta: partial }] : [];
    }
    if (delta.type === "thinking_delta") block.text += optionalString(delta.thinking) ?? "";
    if (delta.type === "signature_delta") block.signature += optionalString(delta.signature) ?? "";
    return [];
  }

  #blockStop(index: number): readonly StudioAiChatEvent[] {
    const block = this.#blocks.get(index);
    if (!block) return [];
    if (block.toolCallId) {
      this.#pendingToolStops.push(toolCallStopEvent(block.toolCallId, block.text));
      return [];
    }
    if (block.type === "thinking") {
      this.#reasoningBlocks.push({ type: "thinking", thinking: block.text, signature: block.signature });
    } else if (block.type === "redacted_thinking") {
      this.#reasoningBlocks.push({ type: "redacted_thinking", data: block.data ?? "" });
    }
    return [];
  }

  #messageDelta(delta: Record<string, unknown>, usage: Record<string, unknown>): void {
    const reason = optionalString(delta.stop_reason);
    if (reason) this.#stopReason = STOP_REASONS[reason];
    this.#completionTokens = optionalNumber(usage.output_tokens) ?? this.#completionTokens;
  }

  #messageStop(): readonly StudioAiChatEvent[] {
    this.#stopped = true;
    const stops = confirmedToolStops(this.#stopReason, this.#pendingToolStops);
    const firstToolCall = this.#toolCallIds[0];
    if (firstToolCall && this.#reasoningBlocks.length > 0) this.#remember(firstToolCall, this.#reasoningBlocks);
    return [...stops, messageStopEvent(this.#stopReason, this.#promptTokens, this.#completionTokens)];
  }
}

/** Every input token the provider billed: uncached plus cache reads and cache writes. */
function promptTokens(usage: Record<string, unknown>): number | undefined {
  const counts = [usage.input_tokens, usage.cache_read_input_tokens, usage.cache_creation_input_tokens]
    .map(optionalNumber)
    .filter((count): count is number => count !== undefined);
  return counts.length > 0 ? counts.reduce((sum, count) => sum + count, 0) : undefined;
}

function errorEvent(error: Record<string, unknown>): StudioAiChatEvent {
  const errorCode = optionalString(error.type);
  return {
    type: "error",
    errorMessage: optionalString(error.message) ?? "The model provider reported an error.",
    ...(errorCode ? { errorCode } : {}),
  };
}

/** One adapter per transport: the reasoning it remembers belongs to that transport's conversation. */
export function createAnthropicMessagesAdapter(): DirectProviderAdapter {
  const reasoning: ReasoningMemory = new Map();
  const remember = (toolCallId: string, blocks: readonly ContentBlock[]): void => {
    reasoning.set(toolCallId, blocks);
    if (reasoning.size > REMEMBERED_REASONING_LIMIT) reasoning.delete(reasoning.keys().next().value as string);
  };
  return {
    endpoint: (baseUrl) => `${baseUrl}/messages`,
    headers: (apiKey, keyExposure) => ({
      "content-type": "application/json",
      accept: "text/event-stream",
      "anthropic-version": ANTHROPIC_MESSAGES_API_VERSION,
      ...(apiKey ? { "x-api-key": apiKey } : {}),
      ...(keyExposure === "browser-page" ? { "anthropic-dangerous-direct-browser-access": "true" } : {}),
    }),
    body: (request, defaults) => requestBody(request, defaults, reasoning),
    createStreamMapper: () => new AnthropicStreamMapper(remember),
  };
}
