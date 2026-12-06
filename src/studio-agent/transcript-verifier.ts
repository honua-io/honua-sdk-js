import type {
  StudioAiChatEvent,
  StudioAiChatRequest,
  StudioAiSignedTranscript,
  StudioAiTranscriptCertification,
  StudioAiTranscriptSigningManifest,
  StudioAiTranscriptVerificationKey,
} from "./ai-contract.js";

export interface StudioAiReplayStore {
  /** Atomically inserts a digest. False means it was already consumed. */
  consume(transcriptDigest: string): boolean | Promise<boolean>;
}

export class InMemoryStudioAiReplayStore implements StudioAiReplayStore {
  readonly #consumed = new Set<string>();
  public consume(digest: string): boolean {
    if (this.#consumed.has(digest)) return false;
    this.#consumed.add(digest);
    return true;
  }
}

export interface StudioAiTranscriptVerifierOptions {
  readonly manifest: StudioAiTranscriptSigningManifest;
  readonly replayStore: StudioAiReplayStore;
  readonly now?: () => Date;
  readonly crypto?: Crypto;
}

export interface StudioAiTranscriptVerification {
  readonly ok: boolean;
  readonly reason?: string;
  readonly transcriptDigest?: string;
}

export interface StudioAiTranscriptVerifierLike {
  verify(
    provenance: StudioAiSignedTranscript,
    request: StudioAiChatRequest,
    events: readonly StudioAiChatEvent[],
  ): Promise<StudioAiTranscriptVerification>;
}

function base64Bytes(value: string): Uint8Array<ArrayBuffer> {
  try {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return new Uint8Array();
  }
}

function hex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((value) => value.toString(16).padStart(2, "0")).join("");
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object)
    .filter((key) => object[key] !== undefined)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(object[key])}`)
    .join(",")}}`;
}

// The server signs provider events with its enum spelling of `type` (`MessageStart`), the same
// spelling as its SSE data bodies; the SDK types each event from the SSE `event:` line instead.
const SERVER_EVENT_TYPE_TO_SDK: Readonly<Record<string, StudioAiChatEvent["type"]>> = {
  MessageStart: "messageStart",
  TextDelta: "textDelta",
  ToolCallStart: "toolCallStart",
  ToolCallDelta: "toolCallDelta",
  ToolCallStop: "toolCallStop",
  MessageStop: "messageStop",
  Error: "error",
  TranscriptProvenance: "transcriptProvenance",
};

function withSdkEventType(event: unknown): unknown {
  if (!event || typeof event !== "object" || Array.isArray(event)) return event;
  const type = (event as { type?: unknown }).type;
  const mapped = typeof type === "string" ? SERVER_EVENT_TYPE_TO_SDK[type] : undefined;
  return mapped ? { ...(event as Record<string, unknown>), type: mapped } : event;
}

function decodeSignedJson(value: unknown): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(base64Bytes(String(value))));
  } catch {
    return undefined;
  }
}

function sameBinding(value: Record<string, unknown>, binding: StudioAiTranscriptCertification): boolean {
  return (
    value.candidateId === binding.candidateId &&
    value.releaseId === binding.releaseId &&
    value.endpointIdentity === binding.endpointIdentity &&
    value.actionId === binding.actionId &&
    value.runNonce === binding.runNonce
  );
}

const UNSUPPORTED_PROVENANCE = "unsupported-provenance-contract";

function isSupportedProvenance(provenance: StudioAiSignedTranscript): boolean {
  return (
    provenance.schemaVersion === "honua.studio-ai.transcript.v2" &&
    provenance.canonicalization === "honua-canonical-json-v1" &&
    provenance.digestAlgorithm === "sha-256" &&
    provenance.signatureAlgorithm === "ML-DSA-65"
  );
}

function checkKeyValidity(key: StudioAiTranscriptVerificationKey, now: Date): string | undefined {
  if (key.algorithm !== "ML-DSA-65") return UNSUPPORTED_PROVENANCE;
  if (key.revoked) return "revoked-key";
  if ((key.notBefore && now < new Date(key.notBefore)) || (key.notAfter && now > new Date(key.notAfter))) {
    return "key-outside-validity-window";
  }
}

type TranscriptProof = { transcriptBytes: Uint8Array<ArrayBuffer>; digest: string } | { reason: string };

async function verifyTranscriptProof(
  provenance: StudioAiSignedTranscript,
  key: StudioAiTranscriptVerificationKey,
  cryptoImpl: Crypto,
): Promise<TranscriptProof> {
  const transcriptBytes = base64Bytes(provenance.canonicalTranscript);
  if (transcriptBytes.length === 0) return { reason: "malformed-transcript" };
  const digest = hex(await cryptoImpl.subtle.digest("SHA-256", transcriptBytes));
  if (digest !== provenance.transcriptDigest.toLowerCase()) return { reason: "transcript-digest-mismatch" };

  const { ml_dsa65 } = await import("@noble/post-quantum/ml-dsa.js");
  const publicKey = base64Bytes(key.publicKey);
  if (publicKey.length !== ml_dsa65.lengths.publicKey) return { reason: "signature-verification-failed" };
  const fingerprint = `sha256:${hex(await cryptoImpl.subtle.digest("SHA-256", publicKey))}`;
  if (fingerprint !== key.fingerprint.toLowerCase()) return { reason: "key-fingerprint-mismatch" };

  try {
    const signature = base64Bytes(provenance.signature);
    if (signature.length !== ml_dsa65.lengths.signature || !ml_dsa65.verify(signature, transcriptBytes, publicKey)) {
      return { reason: "invalid-signature" };
    }
  } catch {
    return { reason: "signature-verification-failed" };
  }
  return { transcriptBytes, digest };
}

type DecodedTranscript = { transcript: Record<string, unknown> } | { reason: string };

function readTranscript(bytes: Uint8Array<ArrayBuffer>, provenance: StudioAiSignedTranscript): DecodedTranscript {
  let transcript: Record<string, unknown>;
  try {
    transcript = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
  } catch {
    return { reason: "malformed-transcript" };
  }
  if (
    transcript?.schemaVersion !== provenance.schemaVersion ||
    transcript.canonicalization !== provenance.canonicalization ||
    transcript.digestAlgorithm !== provenance.digestAlgorithm
  ) {
    return { reason: UNSUPPORTED_PROVENANCE };
  }
  return { transcript };
}

function checkTranscriptBinding(
  transcript: Record<string, unknown>,
  request: StudioAiChatRequest,
  context: { keyId: string; model: string | undefined; now: Date },
): string | undefined {
  if (!request.certification || !sameBinding(transcript, request.certification)) return "binding-mismatch";
  if (transcript.keyId !== context.keyId) return "key-binding-mismatch";
  if (
    (request.provider !== undefined && transcript.provider !== request.provider) ||
    transcript.model !== context.model
  ) {
    return "provider-model-mismatch";
  }
  if (!isInValidityWindow(transcript, context.now)) return "expired-envelope";
}

function isInValidityWindow(transcript: Record<string, unknown>, now: Date): boolean {
  const issuedAt = new Date(String(transcript.issuedAt));
  const expiresAt = new Date(String(transcript.expiresAt));
  return (
    Number.isFinite(issuedAt.valueOf()) &&
    Number.isFinite(expiresAt.valueOf()) &&
    !(now < issuedAt) &&
    !(now > expiresAt)
  );
}

function checkTranscriptContents(
  transcript: Record<string, unknown>,
  request: StudioAiChatRequest,
  events: readonly StudioAiChatEvent[],
): string | undefined {
  // Server JSON escaping can differ from JSON.stringify. The digest and signature bind
  // the exact bytes, and here the decoded values must match the session's request and events.
  const signedRequest = decodeSignedJson(transcript.request);
  if (signedRequest === undefined || canonicalJson(signedRequest) !== canonicalJson(request)) {
    return "request-mismatch";
  }
  const signedEvents = decodeSignedJson(transcript.providerEvents);
  if (!Array.isArray(signedEvents) || canonicalJson(signedEvents.map(withSdkEventType)) !== canonicalJson(events)) {
    return "terminal-events-mismatch";
  }
  const terminal = events.filter((event) => event.type === "messageStop" || event.type === "error");
  if (terminal.length !== 1 || events.at(-1) !== terminal[0] || terminal[0]?.type !== "messageStop") {
    return "invalid-terminal-sequence";
  }
}

function failed(reason: string): StudioAiTranscriptVerification {
  return { ok: false, reason };
}

/** Independently verifies every server binding before atomically consuming replay state. */
export class StudioAiTranscriptVerifier implements StudioAiTranscriptVerifierLike {
  readonly #options: StudioAiTranscriptVerifierOptions;
  public constructor(options: StudioAiTranscriptVerifierOptions) {
    this.#options = options;
  }

  public async verify(
    provenance: StudioAiSignedTranscript,
    request: StudioAiChatRequest,
    events: readonly StudioAiChatEvent[],
  ): Promise<StudioAiTranscriptVerification> {
    if (!isSupportedProvenance(provenance)) return failed(UNSUPPORTED_PROVENANCE);
    const key = this.#options.manifest.keys.find((candidate) => candidate.keyId === provenance.keyId);
    if (!key) return failed("unknown-key");
    const now = this.#options.now?.() ?? new Date();
    const keyFailure = checkKeyValidity(key, now);
    if (keyFailure) return failed(keyFailure);

    const proof = await verifyTranscriptProof(provenance, key, this.#options.crypto ?? globalThis.crypto);
    if ("reason" in proof) return failed(proof.reason);
    const decoded = readTranscript(proof.transcriptBytes, provenance);
    if ("reason" in decoded) return failed(decoded.reason);
    const model = events.find((event) => event.type === "messageStart")?.model;
    const failure =
      checkTranscriptBinding(decoded.transcript, request, { keyId: provenance.keyId, model, now }) ??
      checkTranscriptContents(decoded.transcript, request, events);
    if (failure) return failed(failure);
    if (!(await this.#options.replayStore.consume(proof.digest))) return failed("replay");
    return { ok: true, transcriptDigest: proof.digest };
  }
}
