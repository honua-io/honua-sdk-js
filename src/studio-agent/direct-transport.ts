/**
 * A chat transport that calls the model provider directly instead of the
 * Honua Server Studio AI proxy. It is a peer of {@link SseChatTransport}: the
 * same {@link ChatTransport} contract and the same provider-neutral events, so
 * a {@link StudioAgentSession} runs the same tool loop on either.
 *
 * Use it where the process already holds the user's own key: a local agent
 * host, a command-line tool, a single-operator self-hosted install, or a
 * browser page where the user brings their own key. It is not the hosted
 * browser default; there the proxy keeps the key on the server.
 *
 * The key comes from a caller-owned {@link DirectProviderCredentialSource} on
 * every request. The transport keeps no copy and writes it nowhere.
 *
 * @experimental Tracks the providers' streaming wire formats.
 * @module
 */
import type { StudioAiCapabilitiesResponse, StudioAiChatEvent, StudioAiChatRequest } from "./ai-contract.js";
import { createAnthropicMessagesAdapter } from "./direct-anthropic.js";
import { createOpenAiChatCompletionsAdapter } from "./direct-openai.js";
import type {
  DirectProviderAdapter,
  DirectProviderKeyExposure,
  DirectProviderRequestDefaults,
  DirectProviderStreamMapper,
  DirectProviderTokenLimitField,
} from "./direct-provider-adapter.js";
export type { DirectProviderKeyExposure } from "./direct-provider-adapter.js";
import { readSseFrames } from "../core/sse-parser.js";
import { type ChatTransport, ChatTransportError } from "./transport.js";

/** Which provider wire format the transport speaks. */
export type DirectProviderApi = "anthropic-messages" | "openai-chat-completions";

/** Supplies the user's provider key for each request. The SDK never stores what it returns. */
export interface DirectProviderCredentialSource {
  getApiKey(): string | undefined | Promise<string | undefined>;
}

export interface DirectProviderTransportOptions {
  readonly api: DirectProviderApi;
  /** The provider's API base, e.g. `"https://api.anthropic.com/v1"` or `"http://localhost:11434/v1"`. */
  readonly baseUrl: string;
  /** Model id, e.g. `"claude-opus-5-5"`. A request's own `model` overrides it. */
  readonly model: string;
  /** Required for the Anthropic Messages API; optional for a local OpenAI-compatible server. */
  readonly credentials?: DirectProviderCredentialSource;
  /** @default "process" */
  readonly keyExposure?: DirectProviderKeyExposure;
  /** Output ceiling when a request sets none. @default 16000 */
  readonly maxTokens?: number;
  /**
   * The request field an OpenAI-compatible endpoint takes the ceiling in. Hosted
   * reasoning models need `"max_completion_tokens"`. @default "max_tokens"
   */
  readonly tokenLimitField?: DirectProviderTokenLimitField;
  /** Name reported by {@link DirectProviderTransport.capabilities}. @default the `api` value */
  readonly providerName?: string;
  /** Override for tests. Defaults to `globalThis.fetch`. */
  readonly fetchImpl?: typeof fetch;
}

const DEFAULT_MAX_TOKENS = 16000;

function createAdapter(api: DirectProviderApi): DirectProviderAdapter {
  if (api === "anthropic-messages") return createAnthropicMessagesAdapter();
  if (api === "openai-chat-completions") return createOpenAiChatCompletionsAdapter();
  throw new ChatTransportError(`Unknown direct provider API "${String(api)}".`);
}

function runsInBrowserPage(): boolean {
  const scope = globalThis as { readonly window?: unknown; readonly document?: unknown };
  return scope.window !== undefined && scope.document !== undefined;
}

/** Streams one chat turn straight from a model provider. */
export class DirectProviderTransport implements ChatTransport {
  readonly #options: DirectProviderTransportOptions;
  readonly #adapter: DirectProviderAdapter;
  readonly #keyExposure: DirectProviderKeyExposure;

  public constructor(options: DirectProviderTransportOptions) {
    const exposure = options.keyExposure ?? "process";
    if (runsInBrowserPage() && exposure !== "browser-page") {
      throw new ChatTransportError(
        'DirectProviderTransport in a browser exposes the provider key to every script on the page. Set keyExposure: "browser-page" only for a bring-your-own-key page; otherwise use SseChatTransport.',
      );
    }
    this.#options = options;
    this.#adapter = createAdapter(options.api);
    this.#keyExposure = exposure;
  }

  /** The one provider this transport reaches, in the shape the session's capability check reads. */
  public async capabilities(): Promise<StudioAiCapabilitiesResponse> {
    const provider = this.#options.providerName ?? this.#options.api;
    return {
      enabled: true,
      defaultProvider: provider,
      providers: [
        {
          provider,
          kind: this.#options.api,
          model: this.#options.model,
          maxTokens: this.#options.maxTokens ?? DEFAULT_MAX_TOKENS,
          toolSupport: true,
          streaming: true,
          isDefault: true,
          configured: this.#options.credentials !== undefined || this.#options.api === "openai-chat-completions",
        },
      ],
    };
  }

  public async *streamChat(request: StudioAiChatRequest, signal: AbortSignal): AsyncGenerator<StudioAiChatEvent> {
    const defaults: DirectProviderRequestDefaults = {
      model: request.model ?? this.#options.model,
      maxTokens: request.maxTokens ?? this.#options.maxTokens ?? DEFAULT_MAX_TOKENS,
      tokenLimitField: this.#options.tokenLimitField ?? "max_tokens",
    };
    const startedAt = Date.now();
    const response = await this.#post(request, defaults, signal);
    if (!response) return;
    const mapper = this.#adapter.createStreamMapper(defaults);
    try {
      for await (const event of mappedEvents(response, mapper)) {
        yield withLatency(event, startedAt);
      }
    } catch (error) {
      if (signal.aborted) return;
      throw new ChatTransportError("The model provider stream failed.", error);
    }
  }

  async #post(
    request: StudioAiChatRequest,
    defaults: DirectProviderRequestDefaults,
    signal: AbortSignal,
  ): Promise<(Response & { readonly body: ReadableStream<Uint8Array> }) | undefined> {
    const apiKey = await this.#options.credentials?.getApiKey();
    if (!apiKey && this.#options.api === "anthropic-messages") {
      throw new ChatTransportError("DirectProviderTransport needs a caller-supplied API key for this provider.");
    }
    const url = this.#adapter.endpoint(withoutTrailingSlashes(this.#options.baseUrl));
    const fetchImpl = this.#options.fetchImpl ?? fetch.bind(globalThis);
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: "POST",
        headers: this.#adapter.headers(apiKey, this.#keyExposure),
        body: JSON.stringify(this.#adapter.body(request, defaults)),
        signal,
        // A redirect would resend the key header to whatever origin it names.
        redirect: "error",
      });
    } catch (error) {
      if (signal.aborted) return undefined;
      throw new ChatTransportError(`Could not reach the model provider at ${url}.`, error);
    }
    if (!response.ok) throw new ChatTransportError(await providerFailure(response));
    if (!response.body) throw new ChatTransportError("The model provider response had no body to stream.");
    return response as Response & { readonly body: ReadableStream<Uint8Array> };
  }
}

async function* providerEvents(
  body: ReadableStream<Uint8Array>,
  mapper: DirectProviderStreamMapper,
): AsyncGenerator<StudioAiChatEvent> {
  for await (const frame of readSseFrames(body)) yield* mapper.map(frame);
  yield* mapper.finish();
}

async function* mappedEvents(
  response: Response & { readonly body: ReadableStream<Uint8Array> },
  mapper: DirectProviderStreamMapper,
): AsyncGenerator<StudioAiChatEvent> {
  for await (const event of providerEvents(response.body, mapper)) {
    yield event;
    // The turn's outcome is known; a provider that keeps the socket open must not hold the turn.
    if (event.type === "messageStop" || event.type === "error") return;
  }
}

function withoutTrailingSlashes(url: string): string {
  let end = url.length;
  while (end > 0 && url[end - 1] === "/") end -= 1;
  return url.slice(0, end);
}

function withLatency(event: StudioAiChatEvent, startedAt: number): StudioAiChatEvent {
  if (event.type !== "messageStop" && event.type !== "error") return event;
  return { ...event, latencyMs: Date.now() - startedAt };
}

const PROVIDER_MESSAGE_LIMIT = 300;

/** Statuses whose provider text can quote the submitted credential back. */
const CREDENTIAL_STATUSES = new Set([401, 403]);

/**
 * The status, plus the provider's own error message when its body carries
 * one. Authentication failures report the status only: some providers quote
 * part of the submitted key in that message.
 */
async function providerFailure(response: Response): Promise<string> {
  const prefix = `The model provider responded ${response.status} for the chat request.`;
  if (CREDENTIAL_STATUSES.has(response.status)) return prefix;
  try {
    const body = (await response.json()) as { readonly error?: { readonly message?: unknown } };
    const message = body.error?.message;
    return typeof message === "string" ? `${prefix} ${message.slice(0, PROVIDER_MESSAGE_LIMIT)}` : prefix;
  } catch {
    return prefix;
  }
}
