/**
 * Provider-neutral Studio AI proxy wire contract.
 *
 * **Origin.** Ported verbatim from `honua-studio`'s
 * `src/chat/ai-contract.ts` (honua-studio#6, AD-4/AD-8), where it is
 * zero-import, DOM-free, and node-tested. The shapes mirror honua-server's
 * `POST /api/v1/studio/ai/chat` (SSE) exactly — see that server's
 * `src/Honua.Ai/Features/StudioAiProxy/Domain/StudioAiChatEvent.cs` and
 * `StudioAiChatModels.cs`, and
 * `src/Honua.Ai/Features/StudioAiProxy/Endpoints/StudioAiProxyEndpoints.cs`. This module
 * owns ONLY the shapes; transport (SSE framing) lives in sibling modules so
 * the contract can be unit-tested independent of `fetch`/`ReadableStream`.
 *
 * Wire-shape notes:
 *  - The server's `StudioAiProxyJsonContext` uses camelCase object keys.
 *    Its string enum converter preserves PascalCase enum values such as
 *    `"MessageStart"` and `"EndTurn"`; property naming does not rename enums.
 *  - The SSE `event:` line is a SEPARATE, hardcoded snake_case vocabulary
 *    written by `StudioAiProxyEndpoints.EventName()` — `message_start`,
 *    `text_delta`, `tool_call_start`, `tool_call_delta`, `tool_call_stop`,
 *    `message_stop`, `error`, `transcript_provenance`.
 *    {@link SSE_EVENT_NAME_TO_TYPE} supplies the SDK's camelCase `type`
 *    discriminant. Other event values, including `stopReason`, stay intact.
 *  - Signed provider events include the original stop-reason spelling.
 *    {@link StudioAiStopReason} includes the established server values and
 *    the SDK's existing camelCase aliases. Do not rewrite signed event
 *    values to perform semantic comparisons; that changes the transcript.
 *
 * @module
 */

/** Outbound role of one {@link StudioAiChatMessage}, accepted by the server's `StudioAiRole` converter. */
export type StudioAiRole = "system" | "user" | "assistant" | "tool";

/** One turn of provider-neutral chat history sent to `POST /v1/studio/ai/chat`. */
export interface StudioAiChatMessage {
  readonly role: StudioAiRole;
  readonly content: string;
  /** For `role: "tool"` messages: the id of the tool call this responds to. */
  readonly toolCallId?: string;
  /** For `role: "tool"` messages: the name of the tool that was called. */
  readonly toolName?: string;
  /** For `role: "assistant"` messages: the tool calls the model made in that turn. */
  readonly toolCalls?: ReadonlyArray<StudioAiChatToolCall>;
}

/** One assistant tool call carried back to the proxy (honua-server `message.toolCalls`). */
export interface StudioAiChatToolCall {
  readonly id: string;
  readonly name: string;
  /** The JSON object arguments the call was dispatched with. */
  readonly arguments: Readonly<Record<string, unknown>>;
}

/**
 * Provider-neutral proxy tool contract, mirrored from honua-server's
 * StudioAiToolDefinition (honua-server#3707). Optional MCP annotations and
 * output schema are forwarded opaquely; the server adapts them to each
 * provider's model-visible tool description.
 */
export interface StudioAiToolDefinition {
  readonly name: string;
  readonly description?: string;
  readonly inputSchema: unknown;
  readonly annotations?: Readonly<Record<string, unknown>>;
  readonly outputSchema?: Readonly<Record<string, unknown>>;
}

export type StudioAiToolChoiceMode = "auto" | "none" | "required" | "specific";

export interface StudioAiToolChoice {
  readonly mode: StudioAiToolChoiceMode;
  /** Required when `mode` is `"specific"`. */
  readonly toolName?: string;
}

/** Request body for `POST /v1/studio/ai/chat`. */
export interface StudioAiChatRequest {
  /**
   * Candidate certification. The server signs the transcript only when this
   * is present, and returns 403 when a non-admin caller sends it. End-user
   * sessions omit it. Admin model and token overrides are separate fields.
   */
  readonly certification?: StudioAiTranscriptCertification;
  /** Name of the configured provider to route to. Omit to use the server's configured default. */
  readonly provider?: string;
  /** Optional model override. */
  readonly model?: string;
  /** Optional system/developer prompt, carried out-of-band from `messages`. */
  readonly system?: string;
  /** Conversation turns, oldest first. */
  readonly messages: readonly StudioAiChatMessage[];
  readonly tools?: readonly StudioAiToolDefinition[];
  readonly toolChoice?: StudioAiToolChoice;
  readonly maxTokens?: number;
  readonly temperature?: number;
}

/**
 * SDK-normalized discriminant describing which {@link StudioAiChatEvent} fields
 * are populated. The transport derives it from the snake_case SSE `event:` line
 * using {@link SSE_EVENT_NAME_TO_TYPE}. The raw server JSON body's `type` retains
 * its PascalCase enum spelling; this union describes parsed SDK events.
 */
export type StudioAiChatEventType =
  | "messageStart"
  | "textDelta"
  | "toolCallStart"
  | "toolCallDelta"
  | "toolCallStop"
  | "messageStop"
  | "error"
  | "transcriptProvenance";

export interface StudioAiTranscriptCertification {
  readonly candidateId: string;
  readonly releaseId: string;
  readonly endpointIdentity: string;
  readonly actionId: string;
  readonly runNonce: string;
}

export interface StudioAiSignedTranscript {
  readonly schemaVersion: "honua.studio-ai.transcript.v2";
  readonly canonicalization: "honua-canonical-json-v1";
  readonly digestAlgorithm: "sha-256";
  readonly signatureAlgorithm: "ML-DSA-65";
  readonly keyId: string;
  readonly canonicalTranscript: string;
  readonly transcriptDigest: string;
  readonly signature: string;
}

export interface StudioAiTranscriptVerificationKey {
  readonly keyId: string;
  readonly algorithm: "ML-DSA-65";
  readonly publicKey: string;
  readonly fingerprint: string;
  readonly notBefore?: string;
  readonly notAfter?: string;
  readonly revoked: boolean;
}

export interface StudioAiTranscriptSigningManifest {
  readonly requiredForCertification: boolean;
  readonly keys: readonly StudioAiTranscriptVerificationKey[];
}

/**
 * Why a turn stopped generating, set on `messageStop`.
 * The server sends PascalCase values; existing camelCase aliases remain supported.
 * The transport preserves the received spelling because it is signed transcript data.
 * Recognizing a spelling does not imply successful completion: truncation, filtering,
 * cancellation, and errors retain their distinct meanings.
 */
export type StudioAiStopReason =
  | "EndTurn"
  | "ToolCall"
  | "MaxTokens"
  | "ContentFilter"
  | "Cancelled"
  | "Error"
  | "endTurn"
  | "toolCall"
  | "maxTokens"
  | "contentFilter"
  | "cancelled"
  | "error";

/**
 * One event in a streamed provider-neutral chat turn — a single flat shape
 * (matches the server's `StudioAiChatEvent`, one C# class rather than a
 * discriminated hierarchy). Unused fields for a given `type` are simply
 * absent (the server omits nulls: `DefaultIgnoreCondition = WhenWritingNull`).
 */
export interface StudioAiChatEvent {
  readonly type: StudioAiChatEventType;
  /** Model id actually used. Set on `messageStart`. */
  readonly model?: string;
  /** Incremental assistant text. Set on `textDelta`. */
  readonly text?: string;
  /** Tool call id. Set on `toolCallStart` / `toolCallDelta` / `toolCallStop`. */
  readonly toolCallId?: string;
  /** Tool name. Set on `toolCallStart`. */
  readonly toolName?: string;
  /** Incremental JSON-argument text. Set on `toolCallDelta`. */
  readonly toolArgumentsDelta?: string;
  /** Full parsed arguments, when assembly succeeded. Set on `toolCallStop`. */
  readonly toolArguments?: unknown;
  /** Set on `messageStop`. */
  readonly stopReason?: StudioAiStopReason;
  readonly promptTokens?: number;
  readonly completionTokens?: number;
  /** Wall-clock time from request dispatch to this event. Set on `messageStop` / `error`. */
  readonly latencyMs?: number;
  /** Human-readable failure detail. Set on `error`. */
  readonly errorMessage?: string;
  /** Stable non-secret failure code, set on `error`. */
  readonly errorCode?: string;
  /** Detached signed transcript, set only on `transcriptProvenance`. */
  readonly provenance?: StudioAiSignedTranscript;
}

/** The SSE `event:` line's hardcoded snake_case vocabulary (`StudioAiProxyEndpoints.EventName()`) mapped to {@link StudioAiChatEventType}. */
export const SSE_EVENT_NAME_TO_TYPE: Readonly<Record<string, StudioAiChatEventType>> = {
  message_start: "messageStart",
  text_delta: "textDelta",
  tool_call_start: "toolCallStart",
  tool_call_delta: "toolCallDelta",
  tool_call_stop: "toolCallStop",
  message_stop: "messageStop",
  error: "error",
  transcript_provenance: "transcriptProvenance",
};

/** Inverse of {@link SSE_EVENT_NAME_TO_TYPE} — used by fixture transports to write real SSE frames from {@link StudioAiChatEvent}s. */
export const CHAT_EVENT_TYPE_TO_SSE_NAME: Readonly<Record<StudioAiChatEventType, string>> = Object.fromEntries(
  Object.entries(SSE_EVENT_NAME_TO_TYPE).map(([sseName, type]) => [type, sseName]),
) as Record<StudioAiChatEventType, string>;

/** One declared provider's capability descriptor — `GET /v1/studio/ai/capabilities`. */
export interface StudioAiCapability {
  readonly provider: string;
  readonly kind: string;
  readonly model: string;
  readonly maxTokens: number;
  readonly toolSupport: boolean;
  readonly streaming: boolean;
  readonly isDefault: boolean;
  readonly configured: boolean;
}

export interface StudioAiCapabilitiesResponse {
  readonly enabled: boolean;
  readonly defaultProvider: string;
  readonly providers: readonly StudioAiCapability[];
}

/** The minimal token surface the transports depend on — an `AuthSession` satisfies it. */
export interface StudioAiTokenSource {
  getAccessToken(options?: { forceRefresh?: boolean }): Promise<string | undefined>;
}
