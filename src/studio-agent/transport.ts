/**
 * Chat transport seam.
 *
 * **Origin.** Ported verbatim from `honua-studio`'s `src/chat/transport.ts`
 * (honua-studio#6, AD-4). A session depends only on this interface — never on
 * `fetch` or a concrete provider — so the same session drives a turn whether
 * the model is behind the real server AI proxy ({@link SseChatTransport}) or
 * a deterministic scripted conversation in a test.
 *
 * @module
 */
import { HonuaSdkError } from "../core/error-envelope.js";
import type { StudioAiCapabilitiesResponse, StudioAiChatEvent, StudioAiChatRequest } from "./ai-contract.js";

export interface ChatTransport {
  /**
   * Streams one chat turn. Implementations MUST respect `signal` —
   * cancellation is mid-stream abort, not merely "don't start" (the proxy
   * contract follows the same abort-the-HTTP-request convention as the rest
   * of the platform's streaming surfaces).
   */
  streamChat(request: StudioAiChatRequest, signal: AbortSignal): AsyncIterable<StudioAiChatEvent>;
  /**
   * The providers this transport reaches. A transport that bypasses the
   * server proxy answers this itself, so the session never asks the proxy
   * about a model it does not route to.
   */
  capabilities?(): Promise<StudioAiCapabilitiesResponse>;
}

/**
 * Thrown by {@link ChatTransport} implementations for transport-level
 * failures (network, non-2xx, malformed stream) — distinct from an in-band
 * `{ type: "error" }` event, which is a normal, well-formed turn outcome.
 */
export class ChatTransportError extends HonuaSdkError {
  public override readonly cause?: unknown;

  public constructor(message: string, cause?: unknown) {
    super("agent.chat.transport", message, cause === undefined ? {} : { cause });
    this.name = "ChatTransportError";
    this.cause = cause;
  }
}
