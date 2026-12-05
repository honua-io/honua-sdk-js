import { webcrypto } from "node:crypto";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { describe, expect, it } from "vitest";
import type {
  StudioAiChatEvent,
  StudioAiChatRequest,
  StudioAiSignedTranscript,
} from "../src/studio-agent/ai-contract.js";
import { SSE_EVENT_NAME_TO_TYPE, SseChatTransport, type StudioAiStopReason } from "../src/studio-agent/index.js";
import { InMemoryStudioAiReplayStore, StudioAiTranscriptVerifier } from "../src/studio-agent/transcript-verifier.js";

const crypto = webcrypto as unknown as Crypto;
const encoder = new TextEncoder();
const b64 = (value: ArrayBuffer | Uint8Array): string =>
  Buffer.from(value instanceof Uint8Array ? value : new Uint8Array(value)).toString("base64");
const canonical = (value: unknown): string => {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object)
    .filter((key) => object[key] !== undefined)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonical(object[key])}`)
    .join(",")}}`;
};
const digest = async (bytes: Uint8Array<ArrayBuffer>): Promise<string> =>
  Buffer.from(await crypto.subtle.digest("SHA-256", bytes)).toString("hex");

// honua-canonical-json-v1 as honua-server writes it: strings use the server's JSON escaping
// (System.Text.Json's default encoder), which writes HTML-sensitive characters and every
// non-ASCII UTF-16 code unit as an uppercase \uXXXX escape. JSON structure characters never match.
const serverCanonical = (value: unknown): string =>
  canonical(value).replace(
    /[<>&'+`\u0080-\uffff]/g,
    (character) => `\\u${character.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}`,
  );

// The server signs provider events with its own enum spelling of `type` (`MessageStart`), while
// the SDK's SSE parser types each event from the `event:` line (`messageStart`).
const serverEventType = (type: string): string => type.charAt(0).toUpperCase() + type.slice(1);

async function fixture(
  requestedProvider: string | undefined = "anthropic",
  options: {
    readonly content?: string;
    readonly serverEscaping?: boolean;
    readonly stopReason?: StudioAiStopReason;
    readonly signedEventTypes?: (type: string) => string;
  } = {},
) {
  const encode = options.serverEscaping ? serverCanonical : canonical;
  const signedEvents = (events: readonly StudioAiChatEvent[]) =>
    options.signedEventTypes
      ? events.map((event) => ({ ...event, type: options.signedEventTypes!(event.type) }))
      : events;
  const keys = ml_dsa65.keygen();
  const publicKey = new Uint8Array(keys.publicKey);
  const request: StudioAiChatRequest = {
    certification: {
      candidateId: "sha256:candidate",
      releaseId: "2026.1-rc.1",
      endpointIdentity: "candidate-proxy",
      actionId: "setup",
      runNonce: "nonce-1",
    },
    ...(requestedProvider === undefined ? {} : { provider: requestedProvider }),
    model: "claude-sonnet",
    messages: [{ role: "user", content: options.content ?? "create the map" }],
  };
  const events: StudioAiChatEvent[] = [
    { type: "messageStart", model: "claude-sonnet" },
    { type: "toolCallStart", toolCallId: "call-1", toolName: "honua_studio_propose_operation" },
    { type: "toolCallStop", toolCallId: "call-1", toolArguments: { title: "map" } },
    { type: "messageStop", stopReason: options.stopReason ?? "toolCall" },
  ];
  const issuedAt = new Date("2026-09-02T10:00:00Z");
  const transcript = encoder.encode(
    canonical({
      actionId: "setup",
      candidateId: "sha256:candidate",
      canonicalization: "honua-canonical-json-v1",
      digestAlgorithm: "sha-256",
      endpointIdentity: "candidate-proxy",
      expiresAt: "2026-09-02T10:05:00.0000000+00:00",
      issuedAt: "2026-09-02T10:00:00.0000000+00:00",
      keyId: "key-1",
      model: "claude-sonnet",
      provider: "anthropic",
      providerEvents: b64(encoder.encode(encode(signedEvents(events)))),
      releaseId: "2026.1-rc.1",
      request: b64(encoder.encode(encode(request))),
      runNonce: "nonce-1",
      schemaVersion: "honua.studio-ai.transcript.v2",
      selectedResponse: "",
      terminalResultDigest: b64(await crypto.subtle.digest("SHA-256", encoder.encode(encode(signedEvents(events))))),
    }),
  );
  const provenance: StudioAiSignedTranscript = {
    schemaVersion: "honua.studio-ai.transcript.v2",
    canonicalization: "honua-canonical-json-v1",
    digestAlgorithm: "sha-256",
    signatureAlgorithm: "ML-DSA-65",
    keyId: "key-1",
    canonicalTranscript: b64(transcript),
    transcriptDigest: await digest(transcript),
    signature: b64(new Uint8Array(ml_dsa65.sign(transcript, keys.secretKey))),
  };
  const replayStore = new InMemoryStudioAiReplayStore();
  const manifest = {
    requiredForCertification: true as const,
    keys: [
      {
        keyId: "key-1",
        algorithm: "ML-DSA-65" as const,
        publicKey: b64(publicKey),
        fingerprint: `sha256:${await digest(publicKey)}`,
        revoked: false,
      },
    ],
  };
  const verifier = new StudioAiTranscriptVerifier({
    manifest,
    replayStore,
    now: () => issuedAt,
    crypto,
  });
  return { request, events, wireEvents: signedEvents(events), provenance, verifier, manifest, issuedAt };
}

async function streamSignedFixture(value: Awaited<ReturnType<typeof fixture>>): Promise<StudioAiChatEvent[]> {
  const eventNames = new Map(Object.entries(SSE_EVENT_NAME_TO_TYPE).map(([name, type]) => [type, name]));
  const frames = value.wireEvents.map(
    (event, index) => `event: ${eventNames.get(value.events[index].type)}\ndata: ${JSON.stringify(event)}\n\n`,
  );
  frames.push(
    `event: transcript_provenance\ndata: ${JSON.stringify({ type: "TranscriptProvenance", provenance: value.provenance })}\n\n`,
  );
  const transport = new SseChatTransport({
    fetchImpl: async () => new Response(frames.join(""), { headers: { "Content-Type": "text/event-stream" } }),
  });
  const received: StudioAiChatEvent[] = [];
  for await (const event of transport.streamChat(value.request, new AbortController().signal)) received.push(event);
  expect(received.at(-1)?.provenance).toEqual(value.provenance);
  return received.filter((event) => event.type !== "transcriptProvenance");
}

describe("StudioAiTranscriptVerifier", () => {
  it.each(["ToolCall", "EndTurn"] as const)(
    "preserves signed server %s through SSE and verifies it once",
    async (stopReason) => {
      const value = await fixture("anthropic", { stopReason, signedEventTypes: serverEventType, serverEscaping: true });
      const events = await streamSignedFixture(value);
      expect(events.at(-1)?.stopReason).toBe(stopReason);
      expect(events).toEqual(value.events);
      await expect(value.verifier.verify(value.provenance, value.request, events)).resolves.toMatchObject({ ok: true });
      await expect(value.verifier.verify(value.provenance, value.request, events)).resolves.toEqual({
        ok: false,
        reason: "replay",
      });
    },
  );

  it.each(["toolCall", "EndTurn"] as const)(
    "rejects changing signed ToolCall to %s without consuming the valid nonce",
    async (replacement) => {
      const value = await fixture("anthropic", {
        stopReason: "ToolCall",
        signedEventTypes: serverEventType,
        serverEscaping: true,
      });
      const original = await streamSignedFixture(value);
      const changed = original.map((event) =>
        event.type === "messageStop" ? { ...event, stopReason: replacement } : event,
      );
      await expect(value.verifier.verify(value.provenance, value.request, changed)).resolves.toEqual({
        ok: false,
        reason: "terminal-events-mismatch",
      });
      await expect(value.verifier.verify(value.provenance, value.request, original)).resolves.toMatchObject({
        ok: true,
      });
    },
  );

  it("accepts the exact signed proxy transcript once and atomically rejects replay", async () => {
    const value = await fixture();
    await expect(value.verifier.verify(value.provenance, value.request, value.events)).resolves.toMatchObject({
      ok: true,
    });
    await expect(value.verifier.verify(value.provenance, value.request, value.events)).resolves.toEqual({
      ok: false,
      reason: "replay",
    });
  });

  it("accepts a transcript whose canonical request and events use the server's string escaping", async () => {
    // The real candidate's tool descriptions carry apostrophes and backticks
    // ("the returned draft's generation must be passed as `generation`"); the
    // server signs them as \u0027 and \u0060.
    const value = await fixture("anthropic", {
      content: "set the draft's `generation` + <view> & café",
      serverEscaping: true,
      signedEventTypes: serverEventType,
    });
    await expect(value.verifier.verify(value.provenance, value.request, value.events)).resolves.toMatchObject({
      ok: true,
    });
  });

  it("rejects a signed event whose server type names a different event than the one received", async () => {
    const value = await fixture("anthropic", {
      signedEventTypes: (type) => (type === "toolCallStop" ? "ToolCallDelta" : serverEventType(type)),
    });
    await expect(value.verifier.verify(value.provenance, value.request, value.events)).resolves.toEqual({
      ok: false,
      reason: "terminal-events-mismatch",
    });
  });

  it("still rejects a request whose value differs from the escaped signed request", async () => {
    const value = await fixture("anthropic", { content: "set the draft's `generation`", serverEscaping: true });
    (value.request as { messages: unknown }).messages = [{ role: "user", content: "set the draft's `generation`!" }];
    await expect(value.verifier.verify(value.provenance, value.request, value.events)).resolves.toEqual({
      ok: false,
      reason: "request-mismatch",
    });
  });

  it("accepts the signed provider selected by the server default", async () => {
    const value = await fixture(undefined);
    await expect(value.verifier.verify(value.provenance, value.request, value.events)).resolves.toMatchObject({
      ok: true,
    });
  });

  it.each([
    [
      "text mutation",
      (value: Awaited<ReturnType<typeof fixture>>) =>
        value.events.splice(1, 0, { type: "textDelta", text: "tampered" }),
    ],
    [
      "tool mutation",
      (value: Awaited<ReturnType<typeof fixture>>) => {
        value.events[1] = { ...value.events[1], toolName: "direct_execute" };
      },
    ],
    [
      "binding mutation",
      (value: Awaited<ReturnType<typeof fixture>>) => {
        (value.request as { certification: unknown }).certification = {
          ...value.request.certification!,
          candidateId: "wrong",
        };
      },
    ],
    [
      "duplicate terminal",
      (value: Awaited<ReturnType<typeof fixture>>) =>
        value.events.push({ type: "messageStop", stopReason: "toolCall" }),
    ],
  ])("rejects %s before dispatch", async (_name, mutate) => {
    const value = await fixture();
    mutate(value);
    await expect(value.verifier.verify(value.provenance, value.request, value.events)).resolves.toMatchObject({
      ok: false,
    });
  });

  it.each([
    [
      "unsupported contract",
      (value: Awaited<ReturnType<typeof fixture>>) => ({
        provenance: { ...value.provenance, signatureAlgorithm: "RSA" as "ML-DSA-65" },
      }),
    ],
    [
      "unknown key",
      (value: Awaited<ReturnType<typeof fixture>>) => ({
        provenance: { ...value.provenance, keyId: "missing" },
      }),
    ],
    [
      "malformed transcript",
      (value: Awaited<ReturnType<typeof fixture>>) => ({
        provenance: { ...value.provenance, canonicalTranscript: "%%%" },
      }),
    ],
    [
      "digest mismatch",
      (value: Awaited<ReturnType<typeof fixture>>) => ({
        provenance: { ...value.provenance, transcriptDigest: "00".repeat(32) },
      }),
    ],
    [
      "wrong signature length",
      (value: Awaited<ReturnType<typeof fixture>>) => ({
        provenance: { ...value.provenance, signature: b64(new Uint8Array(64)) },
      }),
    ],
  ])("rejects an envelope with %s", async (_name, mutate) => {
    const value = await fixture();
    const changed = mutate(value);
    await expect(value.verifier.verify(changed.provenance, value.request, value.events)).resolves.toMatchObject({
      ok: false,
    });
  });

  it("rejects a modified ML-DSA signature of the correct length", async () => {
    const value = await fixture();
    const signature = Buffer.from(value.provenance.signature, "base64");
    signature[0] = signature[0]! ^ 1;
    const provenance = { ...value.provenance, signature: b64(signature) };

    await expect(value.verifier.verify(provenance, value.request, value.events)).resolves.toMatchObject({
      ok: false,
      reason: "invalid-signature",
    });
  });

  it.each([
    ["revoked key", { revoked: true }, (value: Awaited<ReturnType<typeof fixture>>) => value.issuedAt],
    [
      "future key",
      { notBefore: "2026-09-02T10:01:00Z" },
      (value: Awaited<ReturnType<typeof fixture>>) => value.issuedAt,
    ],
    [
      "expired key",
      { notAfter: "2026-09-02T09:59:00Z" },
      (value: Awaited<ReturnType<typeof fixture>>) => value.issuedAt,
    ],
    [
      "fingerprint mismatch",
      { fingerprint: "sha256:deadbeef" },
      (value: Awaited<ReturnType<typeof fixture>>) => value.issuedAt,
    ],
  ] as const)("rejects a %s", async (_name, keyPatch, clock) => {
    const value = await fixture();
    const verifier = new StudioAiTranscriptVerifier({
      manifest: { ...value.manifest, keys: [{ ...value.manifest.keys[0]!, ...keyPatch }] },
      replayStore: new InMemoryStudioAiReplayStore(),
      now: () => clock(value),
      crypto,
    });
    await expect(verifier.verify(value.provenance, value.request, value.events)).resolves.toMatchObject({ ok: false });
  });
});
