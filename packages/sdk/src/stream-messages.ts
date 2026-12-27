import type { Feature, Geometry } from "geojson";
import { HonuaError, HonuaNetworkError, HonuaValidationError } from "./errors.js";
import { parseFeatureJson } from "./feature-json.js";
import { redactServerText } from "./server-redaction.js";
import type { FeatureDelta } from "./types.js";

export interface StreamMessage {
  readonly type?: string;
  readonly data: string;
  readonly id?: string;
}

export interface StreamChange {
  readonly delta: FeatureDelta;
  readonly cursor?: string;
  /** Equal for every delivery of the same change. */
  readonly eventId?: string;
}

interface Payload {
  readonly [key: string]: unknown;
  readonly type?: string;
  readonly resumeCursor?: string;
}

function readPayload({ data }: StreamMessage): Payload {
  let payload: unknown;
  try {
    payload = parseFeatureJson(data);
  } catch (cause) {
    throw new HonuaValidationError("The stream sent a message that is not JSON", { cause });
  }
  if (typeof payload === "object" && payload) return payload as Payload;
  throw new HonuaValidationError("The stream sent a message that is not an object");
}

function readChange({ operation, eventId, objectId, featureId, geometry, attributes }: Payload) {
  const id = (objectId ?? featureId ?? undefined) as string | number | undefined;
  if (id === undefined) throw new HonuaValidationError("The stream sent a change that names no feature");
  if (operation === "delete") return { eventId: eventId as string, delta: { kind: "delete", operation, id } as const };
  if (operation !== "insert" && operation !== "update")
    throw new HonuaValidationError(`The stream sent an unknown operation "${operation}"`);
  const feature = { type: "Feature", id, geometry: geometry ?? null, properties: attributes ?? {} };
  const delta = { kind: "upsert", operation, id, feature: feature as Feature<Geometry, Payload> } as const;
  return { eventId: eventId as string, delta };
}

function readSnapshot({ complete, features }: Payload): { readonly delta: FeatureDelta } {
  if (complete === false)
    throw new HonuaValidationError("The layer has more features than the server puts in a snapshot");
  if (!Array.isArray(features) || !features.every((entry) => entry?.feature))
    throw new HonuaValidationError("The stream sent a snapshot without features");
  const entries = features as readonly { readonly feature: Feature<Geometry, Payload> }[];
  return { delta: { kind: "snapshot", features: entries.map(({ feature }) => feature) } };
}

function rejectStatus({ status, message, code }: Payload, secrets?: readonly string[]): void {
  if (status !== "error") return;
  const reason = String(message ?? code ?? "The server ended the stream");
  throw new HonuaError(redactServerText(reason, secrets), { code: "honua.stream.ended", retryable: true });
}

/** Turns the messages of one connection into changes. */
export function createMessageReader(): (
  message: StreamMessage,
  secrets?: readonly string[],
) => StreamChange | "alive" | undefined {
  let previous = -1;

  function requireNext({ sequence }: Payload): void {
    if (typeof sequence !== "number" || !Number.isFinite(sequence)) return;
    if (sequence > previous + 1 && previous >= 0)
      throw new HonuaNetworkError(`The stream lost ${sequence - previous - 1} messages`);
    previous = Math.max(previous, sequence);
  }

  return (message, secrets) => {
    const payload = readPayload(message);
    const type = message.type ?? payload.type;
    if (type === "status") {
      rejectStatus(payload, secrets);
      return undefined;
    }
    if (type === "heartbeat") return "alive";
    if (type === "reset") {
      previous = -1;
      const cursor = payload.head as string | undefined;
      return { delta: { kind: "reset", reason: String(payload.reason) }, cursor };
    }
    if (type !== "feature-change" && type !== "snapshot")
      throw new HonuaValidationError(`The stream sent an unknown message "${type}"`);
    requireNext(payload);
    const cursor = payload.resumeCursor ?? message.id;
    return { cursor, ...(type === "snapshot" ? readSnapshot(payload) : readChange(payload)) };
  };
}
