---
type: reference
title: "Studio AI proxy event casing"
description: "The signed stop-reason spelling, SSE event discriminants, and bounded aliases in the Studio agent contract."
resource: "https://www.npmjs.com/package/@honua/sdk-js"
---
# Studio AI proxy event casing

> **Native application path:** [gRPC for live data and edits; PMTiles, GeoParquet and COG through the CDN](native-data-paths.md). Start there for browser gRPC-Web setup, signed private URLs and regeneration after changes. OGC API and GeoServices REST examples below are compatibility workflows.

`@honua/sdk-js/agent-tools` preserves the server's stop-reason spelling. The
public `StudioAiStopReason` type accepts these established values:

| Meaning | Honua server value | Existing SDK alias |
| --- | --- | --- |
| Normal turn completion | `EndTurn` | `endTurn` |
| Tool call | `ToolCall` | `toolCall` |
| Token limit | `MaxTokens` | `maxTokens` |
| Content filtering | `ContentFilter` | `contentFilter` |
| Cancellation | `Cancelled` | `cancelled` |
| Failure | `Error` | `error` |

The server's JSON property naming policy makes object keys camelCase, such as
`stopReason`. Its string enum converter preserves enum identifiers, such as
`EndTurn`. These are separate rules. The
[server JSON context](https://github.com/honua-io/honua-server/blob/81346cbe1b85913f065046a3dba66df3a5de8a53/src/Honua.Ai/Features/StudioAiProxy/StudioAiProxyJsonContext.cs)
and [enum definitions](https://github.com/honua-io/honua-server/blob/81346cbe1b85913f065046a3dba66df3a5de8a53/src/Honua.Ai/Features/StudioAiProxy/Domain/StudioAiChatEvent.cs)
define that wire format.

`SseChatTransport` obtains the SDK's camelCase event `type` from the separate
snake_case SSE event name: `event: message_stop` becomes `type: "messageStop"`.
It leaves `stopReason` and other payload values unchanged.

Signed transcripts bind the original provider-event values. Do not lowercase or
rewrite an event before verification. A consumer may compare known aliases
without mutating the received payload:

```ts doc-test=compile
import type { StudioAiChatEvent } from "@honua/sdk-js/agent-tools";

function endedNormally(event: StudioAiChatEvent): boolean {
  return event.stopReason === "EndTurn" || event.stopReason === "endTurn";
}
```

A recognized value is not proof of successful completion or authorization to
execute tools. Token limits, filtering, cancellation, and errors retain their
separate meanings; signed action rounds still require transcript verification
and replay protection. Changing signed `ToolCall` to `toolCall` is a transcript
mismatch even though both spellings belong to the public type.

## Which sessions require certified provenance

Certified provenance is required only for a candidate-certification session:
one constructed with `certification` or `transcriptVerifier`. Those turns
dispatch a model-selected tool only after exactly one terminal verified
`transcriptProvenance` event.

An interactive end-user session sets neither. honua-server
`StudioAiProxyEndpoints.HandleChat` returns 403 when `Certification` is set
and the caller is not an admin. The session therefore omits `certification`
and dispatches the model's tool calls with no provenance event. Server Studio
RBAC still authorizes each `honua_studio_*` call. Browser Studio's live agent
uses that uncertified session for a non-admin end user. Candidate
qualification stays on the certified path, and only an admin caller can send
the certification binding.

## Promotion criteria

Decision: `/studio-agent` stays experimental. It leaves
experimental only when every row below is met. The same criteria are recorded
in the `studio-agent-honua-facade` claim of
[`config/support-manifest.v1.json`](../config/support-manifest.v1.json).

| Criterion | Evidence it needs | Today |
| --- | --- | --- |
| Live certification run | A recurring run against a pinned Honua Server candidate executes a certification session end to end and records its receipt | Not met: sessions are proven against recorded proxy and MCP exchanges only |
| Server-sourced tool baseline | The deprecated `HONUA_STUDIO_MCP_TOOL_NAMES` table and `isHonuaStudioMcpToolName` are removed and the session reads its tool roster solely from the server | Met: fixed table removed; `test/studio-agent-session.test.ts`, `test/studio-agent-server-classification.test.ts` |
| Stable server contracts | Honua Server declares the Studio AI proxy and `honua_studio_*` tool contracts stable | Not met: the SDK records no server-side stability declaration for either contract, and its module documentation says both may change before 1.0 |
| API review | A symbol-by-symbol keep/rename/remove table, as recorded for [`/agent-tools` and `/agent-safety`](./decisions/agent-surface-stabilization.md) | Not met |
| Server-discovered tools | Discovery pages `tools/list` and re-discovers on `notifications/tools/list_changed` | Met: `test/studio-agent-session.test.ts`, `test/studio-agent-tool-list-changed.test.ts` |
| Transcript provenance | Certification sessions dispatch a model-selected tool only after one verified provenance event | Met: `test/studio-agent-transcript-verifier.test.ts` |

Target package on promotion: `@honua/sdk-js`. The stable `./cli` bounded
qualification imports the session's MCP client, so moving the entrypoint to
`@honua/app-platform` would recreate a stable-to-app-platform import edge. The
subpath and its bundle ceiling stay as they are.
