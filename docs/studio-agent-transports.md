---
type: guide
title: "Choosing a Studio agent chat transport"
description: "When a Studio agent session talks to the Honua Server AI proxy and when it calls the model provider directly with the user's own key."
resource: "https://www.npmjs.com/package/@honua/sdk-js"
---
# Choosing a Studio agent chat transport

A `StudioAgentSession` streams each model turn through a `ChatTransport`.
Two ship in `@honua/sdk-js/studio-agent`, and the session's tool loop is the
same on both: the model asks for a `honua_studio_*` or runtime tool, the
session runs it, feeds the result back, and the model continues.

| Transport | Model call goes to | Who holds the provider key | Use it for |
|---|---|---|---|
| `SseChatTransport` (the default) | Honua Server's Studio AI proxy, `POST {baseUrl}/v1/studio/ai/chat` | The server | Hosted browser apps, and any page whose user should never see a provider key |
| `DirectProviderTransport` | The model provider: Anthropic Messages, or any OpenAI-compatible `/chat/completions` endpoint | The caller, per request | Local agent hosts, command-line tools, a single-operator self-hosted install, and bring-your-own-key pages |

## Calling the provider directly

```ts doc-test=compile
import { DirectProviderTransport, createStudioAgentSession } from "@honua/sdk-js/studio-agent";

declare const readUserKey: () => Promise<string | undefined>;

const session = createStudioAgentSession({
  baseUrl: "https://honua.example.com/api",
  transport: new DirectProviderTransport({
    api: "anthropic-messages",
    baseUrl: "https://api.anthropic.com/v1",
    model: "claude-opus-5-5",
    credentials: { getApiKey: readUserKey },
  }),
});
```

`api: "openai-chat-completions"` speaks the chat-completions stream, so a
local or self-hosted model server is selected by its base URL alone (for
example `http://localhost:11434/v1`). A local server needs no key; omit
`credentials`.

The transport asks `credentials.getApiKey()` before every request and keeps
no copy of the result. Store the key where your host already keeps secrets
(an operating-system keychain, an environment variable for a CLI); the SDK
never writes it to disk, web storage or a log.

`DirectProviderTransport.capabilities()` describes the one provider it
reaches, and the session uses that answer for its tool-support check instead
of asking the proxy.

How it guards a turn:

- **Tool calls run only on a confirmed tool-use finish.** A turn the provider
  stops for length or a content filter, or a stream that closes (or sends
  `[DONE]`) before the provider reports why the turn ended, never releases its
  tool calls; a truncated stream ends the turn with an `error` event
  (`errorCode: "stream_truncated"`). A chat-completions turn that streamed
  tool calls and finished with `stop`, as local model servers often do, counts
  as a tool-call finish.
- **The turn ends at the provider's terminal event**, even if the connection
  stays open, and the response body is cancelled.
- **Redirects are refused**, so the key header is never resent to another
  origin.
- **Authentication failures (401, 403) report the status only**, never the
  provider's message, which can quote part of the submitted key.
- Hosted reasoning models on chat-completions endpoints take the output
  ceiling as `max_completion_tokens`; set `tokenLimitField` to send it there.

What the direct transport does not do:

- **No signed transcript.** The proxy signs certified transcripts; a provider
  does not. A session that sets `certification` or `transcriptVerifier`
  refuses model-selected tool calls on this transport, by design.
- **No sampling parameters on the Anthropic Messages API.** The current API
  version rejects `temperature`, so the transport does not send it. The
  OpenAI-compatible adapter forwards it.
- **No forced tool choice on current Claude models.** `toolChoice` modes
  `required` and `specific` are sent as the provider's forced choice, which
  current Claude models answer with an error; use `auto`.

## The browser guardrail

A provider key in a browser is readable by every script on the page,
including any extension or injected script. The proxy exists so that the
hosted browser app never holds one. `DirectProviderTransport` therefore
refuses to construct in a browser page unless the caller acknowledges the
exposure:

```ts doc-test=compile
import { DirectProviderTransport } from "@honua/sdk-js/studio-agent";

declare const keyTheUserTypedIn: string;

const transport = new DirectProviderTransport({
  api: "anthropic-messages",
  baseUrl: "https://api.anthropic.com/v1",
  model: "claude-opus-5-5",
  credentials: { getApiKey: () => keyTheUserTypedIn },
  keyExposure: "browser-page",
});
```

Set `keyExposure: "browser-page"` only when both are true:

- the key belongs to the person using the page (they typed or pasted their
  own key, and it never came from your server or build), and
- the page is a local tool or a bring-your-own-key page, not a hosted app
  serving other people.

Everywhere else, use `SseChatTransport` and let the server hold the key.

## Approval still applies

Choosing a transport changes only where the model call goes. It does not
change who may change a Honua Server. Composition and publication calls still
go through the server's MCP tool plane under the signed-in user's
permissions, and an agent-made change to a Honua Server still needs one human
approval before it takes effect. A direct transport is never a way around
that approval.
