import { credentialScreenMessage, screenPersistedString } from "../credential-screen.js";
import {
  EDIT_ID_PATTERN,
  HonuaOfflineEditQueueError,
  type OfflineEditJsonValue,
  type OfflineEditQueueErrorCode,
  encoder,
} from "./types.js";

/** Tracks cumulative node and UTF-8 byte bounds while deep-cloning edit payloads. */
export class JsonCaptureBudgetTracker {
  #nodes = 0;
  #bytes = 0;
  readonly #maxBytes: number;

  public constructor(maxBytes: number) {
    this.#maxBytes = maxBytes;
  }

  public clone(value: unknown, path: string, depth = 0): OfflineEditJsonValue {
    this.#nodes += 1;
    if (this.#nodes > 100_000 || depth > 64) {
      fail("invalid-edit", `${path} exceeds JSON structure limits.`, { path });
    }
    if (value === null || typeof value === "boolean" || typeof value === "string" || typeof value === "number") {
      return this.#capturePrimitive(value, path);
    }
    if (Array.isArray(value)) return this.#cloneArray(value, path, depth);
    return this.#cloneObject(value, path, depth);
  }

  #capturePrimitive(value: null | boolean | string | number, path: string): null | boolean | string | number {
    if (value === null) {
      this.#addBytes(4, path);
      return value;
    }
    if (typeof value === "boolean") {
      this.#addBytes(value ? 4 : 5, path);
      return value;
    }
    if (typeof value === "string") {
      this.#addStringBytes(value, path);
      return value;
    }
    if (!Number.isFinite(value)) fail("invalid-edit", `${path} contains a non-finite number.`, { path });
    this.#addBytes(String(value).length, path);
    return value;
  }

  #cloneArray(value: unknown[], path: string, depth: number): OfflineEditJsonValue[] {
    if (value.length > 100_000 - this.#nodes) {
      fail("invalid-edit", `${path} exceeds JSON structure limits.`, { path });
    }
    const array = denseArray(value, path);
    this.#addBytes(2 + Math.max(0, array.length - 1), path);
    const out: OfflineEditJsonValue[] = [];
    for (let index = 0; index < array.length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(array, index);
      if (!descriptor || !("value" in descriptor)) fail("invalid-edit", `${path} must be dense data.`, { path });
      out.push(this.clone(descriptor.value, `${path}[${index}]`, depth + 1));
    }
    return out;
  }

  #cloneObject(value: unknown, path: string, depth: number): Record<string, OfflineEditJsonValue> {
    const record = plainRecord(value, path);
    const keys = Object.keys(record).sort(compareCodeUnits);
    this.#addBytes(2 + Math.max(0, keys.length - 1) + keys.length, path);
    const out: Record<string, OfflineEditJsonValue> = Object.create(null);
    for (const key of keys) {
      if (key === "__proto__" || key === "prototype" || key === "constructor") {
        fail("invalid-edit", `${path}.${key} is not allowed.`, { path: `${path}.${key}` });
      }
      const descriptor = Object.getOwnPropertyDescriptor(record, key);
      if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) {
        fail("invalid-edit", `${path}.${key} must be an enumerable data property.`, { path: `${path}.${key}` });
      }
      this.#addStringBytes(key, `${path}.${key}`);
      out[key] = this.clone(descriptor.value, `${path}.${key}`, depth + 1);
    }
    return out;
  }

  #addStringBytes(value: string, path: string): void {
    if (value.length > this.#maxBytes - this.#bytes) {
      fail("invalid-edit", `${path} exceeds the offline edit payload byte limit.`, { path });
    }
    this.#addBytes(encoder.encode(JSON.stringify(value)).byteLength, path);
  }

  #addBytes(bytes: number, path: string): void {
    this.#bytes += bytes;
    if (this.#bytes > this.#maxBytes) {
      fail("invalid-edit", `${path} exceeds the offline edit payload byte limit.`, { path });
    }
  }
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort(compareCodeUnits)
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(",")}}`;
}

export async function sha256(value: string): Promise<`sha256:${string}`> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) fail("invalid-edit", "Offline edit identity requires Web Crypto SHA-256.", { path: "crypto" });
  const digest = await subtle.digest("SHA-256", encoder.encode(value));
  return `sha256:${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

export function defaultLeaseToken(): string {
  const token = globalThis.crypto?.randomUUID?.();
  if (!token) fail("invalid-edit", "Offline edit leases require crypto.randomUUID().", { path: "crypto" });
  return token;
}

export function validNow(now: () => Date): Date {
  const value = now();
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) fail("invalid-edit", "Queue clock is invalid.");
  return new Date(value.getTime());
}

export function timestamp(now: () => Date): string {
  return validNow(now).toISOString();
}

export function normalizedTimestamp(value: unknown, path: string): string {
  const raw = requiredString(value, path);
  const date = new Date(raw);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== raw) {
    fail("invalid-edit", `${path} must be a normalized ISO-8601 timestamp.`, { path });
  }
  return raw;
}

export function requiredString(value: unknown, path: string): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 1024 ||
    value.trim() !== value ||
    encoder.encode(value).byteLength > 1024
  ) {
    fail("invalid-edit", `${path} must be a normalized non-empty string of at most 1024 UTF-8 bytes.`, { path });
  }
  return value;
}

/**
 * A durable partition key that is persisted verbatim and used as an index key.
 * Screened with the same denylist that governs endpoint normalization; the
 * message names the path and never echoes the rejected value.
 */
export function requiredPersistedIdentity(value: unknown, path: string): string {
  const normalized = requiredString(value, path);
  const reason = screenPersistedString(normalized, "identity");
  if (reason) fail("invalid-edit", credentialScreenMessage(path, reason), { path });
  return normalized;
}

/**
 * Reviewer-authored prose that is persisted verbatim. Screened with the label
 * strictness — a note may contain punctuation a machine identity may not, but
 * it must still not be a request URL or carry credential-shaped material.
 */
export function requiredPersistedLabel(value: unknown, path: string): string {
  const normalized = requiredString(value, path);
  const reason = screenPersistedString(normalized, "label");
  if (reason) fail("invalid-edit", credentialScreenMessage(path, reason), { path });
  return normalized;
}

export function requiredDigest(value: unknown, path: string): `sha256:${string}` {
  if (typeof value !== "string" || !EDIT_ID_PATTERN.test(value)) {
    fail("invalid-edit", `${path} must be a lowercase SHA-256 digest.`, { path });
  }
  return value as `sha256:${string}`;
}

export function requiredId(value: unknown, path: string): string {
  return requiredDigest(value, path);
}

export function positiveInteger(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    fail("invalid-edit", `${path} must be a positive safe integer.`, { path });
  }
  return value;
}

export function tightenedPositive(value: unknown, ceiling: number, path: string): number {
  return Math.min(value === undefined ? ceiling : positiveInteger(value, path), ceiling);
}

export function plainRecord(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    fail("invalid-edit", `${path} must be a plain object.`, { path });
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    fail("invalid-edit", `${path} must be a plain object.`, { path });
  }
  if (Object.getOwnPropertySymbols(value).length > 0) {
    fail("invalid-edit", `${path} must not contain symbol properties.`, { path });
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !("value" in descriptor)) {
      fail("invalid-edit", `${path}.${key} must be a data property.`, { path: `${path}.${key}` });
    }
  }
  return value as Record<string, unknown>;
}

export function allowedKeys(record: Record<string, unknown>, allowed: ReadonlySet<string>, path: string): void {
  for (const key of Object.getOwnPropertyNames(record)) {
    if (!allowed.has(key)) fail("invalid-edit", `${path}.${key} is not supported.`, { path: `${path}.${key}` });
    const descriptor = Object.getOwnPropertyDescriptor(record, key);
    if (!descriptor?.enumerable) {
      fail("invalid-edit", `${path}.${key} must be enumerable.`, { path: `${path}.${key}` });
    }
  }
}

export function denseArray(value: unknown, path: string): readonly unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) {
    fail("invalid-edit", `${path} must be a plain array.`, { path });
  }
  if (Object.getOwnPropertySymbols(value).length > 0) {
    fail("invalid-edit", `${path} must not contain symbol properties.`, { path });
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    if (key === "length") continue;
    const index = Number(key);
    if (!Number.isSafeInteger(index) || index < 0 || index >= value.length || String(index) !== key) {
      fail("invalid-edit", `${path} must not contain named properties.`, { path: `${path}.${key}` });
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) {
      fail("invalid-edit", `${path}[${key}] must be an enumerable data property.`, { path: `${path}[${key}]` });
    }
  }
  for (let index = 0; index < value.length; index += 1) {
    if (!Object.hasOwn(value, index)) {
      fail("invalid-edit", `${path} must not contain sparse entries.`, { path: `${path}[${index}]` });
    }
  }
  return value;
}

export function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function copy<T>(value: T): T {
  return deepFreeze(structuredClone(value));
}

export function deepFreeze<T>(value: T): T {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const child of Object.values(value)) deepFreeze(child);
  return value;
}

export function fail(
  code: OfflineEditQueueErrorCode,
  message: string,
  options?: { readonly cause?: unknown; readonly editId?: string; readonly path?: string },
): never {
  throw new HonuaOfflineEditQueueError(code, message, options);
}
