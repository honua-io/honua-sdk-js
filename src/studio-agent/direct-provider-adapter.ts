/**
 * The seam between {@link DirectProviderTransport} and one provider's wire
 * format: where to POST, which headers carry the key, how a provider-neutral
 * {@link StudioAiChatRequest} becomes the provider's body, and how the
 * provider's stream frames become {@link StudioAiChatEvent}s.
 *
 * @module
 */
import type { StudioAiChatEvent, StudioAiChatRequest, StudioAiStopReason } from "./ai-contract.js";
import type { SseFrame } from "./sse-parser.js";

/** Values the transport resolves before each request, so an adapter never reads options itself. */
export interface DirectProviderRequestDefaults {
  readonly model: string;
  readonly maxTokens: number;
}

/** Turns one provider stream into provider-neutral events; one instance per streamed turn. */
export interface DirectProviderStreamMapper {
  map(frame: SseFrame): readonly StudioAiChatEvent[];
  /** Events still owed when the provider closes the stream, such as a terminal `messageStop`. */
  finish(): readonly StudioAiChatEvent[];
}

export interface DirectProviderAdapter {
  endpoint(baseUrl: string): string;
  headers(apiKey: string | undefined, browserKeyExposure: boolean): Record<string, string>;
  body(request: StudioAiChatRequest, defaults: DirectProviderRequestDefaults): unknown;
  createStreamMapper(defaults: DirectProviderRequestDefaults): DirectProviderStreamMapper;
}

/** Parses accumulated tool-argument text; `undefined` when it is not a JSON object. */
export function parseToolArguments(text: string): Readonly<Record<string, unknown>> | undefined {
  if (text.trim() === "") return {};
  try {
    const parsed = JSON.parse(text) as unknown;
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/** The `toolCallStop` event for a finished call, with parsed arguments when they parse. */
export function toolCallStopEvent(toolCallId: string, argumentText: string): StudioAiChatEvent {
  const toolArguments = parseToolArguments(argumentText);
  return { type: "toolCallStop", toolCallId, ...(toolArguments === undefined ? {} : { toolArguments }) };
}

/** The terminal `messageStop` event, omitting counts the provider did not report. */
export function messageStopEvent(
  stopReason: StudioAiStopReason | undefined,
  promptTokens: number | undefined,
  completionTokens: number | undefined,
): StudioAiChatEvent {
  return {
    type: "messageStop",
    ...(stopReason ? { stopReason } : {}),
    ...(promptTokens === undefined ? {} : { promptTokens }),
    ...(completionTokens === undefined ? {} : { completionTokens }),
  };
}

/** Parses one frame's JSON data, or `undefined` for a keepalive or a malformed frame. */
export function parseFrameData(frame: SseFrame): Record<string, unknown> | undefined {
  if (!frame.data) return undefined;
  try {
    const parsed = JSON.parse(frame.data) as unknown;
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

export function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export function optionalNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function optionalString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}
