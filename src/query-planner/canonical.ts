import type { JsonValue } from "./types.js";

/** Deterministic JSON serialization with sorted object keys and strict values. */
export function canonicalStringify(value: JsonValue): string {
  return JSON.stringify(sortJson(value));
}

export function toJsonValue(value: unknown, path = "$"): JsonValue {
  return convertJson(value, path, new WeakSet<object>());
}

function convertJson(value: unknown, path: string, ancestors: WeakSet<object>): JsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError(`${path} must contain only finite numbers`);
    return Object.is(value, -0) ? 0 : value;
  }
  if (Array.isArray(value)) {
    if (ancestors.has(value)) throw new TypeError(`${path} must not contain cycles`);
    ancestors.add(value);
    const converted = value.map((entry, index) => {
      if (entry === undefined) throw new TypeError(`${path}[${index}] must not be undefined`);
      return convertJson(entry, `${path}[${index}]`, ancestors);
    });
    ancestors.delete(value);
    return converted;
  }
  if (typeof value === "object") {
    if (ancestors.has(value)) throw new TypeError(`${path} must not contain cycles`);
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError(`${path} must contain only plain JSON objects`);
    }
    ancestors.add(value);
    const entries: [string, JsonValue][] = [];
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const entry = (value as Record<string, unknown>)[key];
      if (entry !== undefined) {
        entries.push([key, convertJson(entry, `${path}.${key}`, ancestors)]);
      }
    }
    ancestors.delete(value);
    // Native data-property creation keeps special keys inert without allocating
    // a property descriptor for every member of every detached object.
    return Object.fromEntries(entries);
  }
  throw new TypeError(`${path} contains unsupported ${typeof value}`);
}

function sortJson(value: JsonValue): JsonValue {
  if (Array.isArray(value)) return value.map(sortJson);
  if (value !== null && typeof value === "object") {
    const object = value as { readonly [key: string]: JsonValue };
    const entries: [string, JsonValue][] = [];
    for (const key of Object.keys(object).sort()) {
      entries.push([key, sortJson(object[key] as JsonValue)]);
    }
    return Object.fromEntries(entries);
  }
  return value;
}

/** Portable synchronous SHA-256 over UTF-8 input (browser, worker, and Node). */
export function sha256(value: string): `sha256:${string}` {
  return `sha256:${sha256Hex(new TextEncoder().encode(value))}`;
}

const SHA256_INITIAL_STATE: readonly number[] = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
];

/** Portable synchronous lowercase-hex SHA-256 over arbitrary bytes (browser, worker, and Node). */
export function sha256Hex(bytes: Uint8Array): string {
  let state: readonly number[] = SHA256_INITIAL_STATE;
  const fullEnd = bytes.byteLength - (bytes.byteLength % 64);
  const bodyView = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let offset = 0; offset < fullEnd; offset += 64) {
    state = compressSha256Block(state, { view: bodyView, offset });
  }
  const remainder = bytes.byteLength - fullEnd;
  const tailLength = remainder + 9 <= 64 ? 64 : 128;
  const tail = new Uint8Array(tailLength);
  tail.set(bytes.subarray(fullEnd));
  tail[remainder] = 0x80;
  const bitLength = bytes.byteLength * 8;
  const tailView = new DataView(tail.buffer);
  tailView.setUint32(tailLength - 8, Math.floor(bitLength / 0x1_0000_0000), false);
  tailView.setUint32(tailLength - 4, bitLength >>> 0, false);
  for (let offset = 0; offset < tailLength; offset += 64) {
    state = compressSha256Block(state, { view: tailView, offset });
  }
  return state.map((word) => word.toString(16).padStart(8, "0")).join("");
}

function expandSha256Words(block: { readonly view: DataView; readonly offset: number }): Uint32Array {
  const { view, offset } = block;
  const words = new Uint32Array(64);
  for (let index = 0; index < 16; index++) words[index] = view.getUint32(offset + index * 4, false);
  for (let index = 16; index < 64; index++) {
    const before15 = words[index - 15] ?? 0;
    const before2 = words[index - 2] ?? 0;
    const s0 = rotateRight(before15, 7) ^ rotateRight(before15, 18) ^ (before15 >>> 3);
    const s1 = rotateRight(before2, 17) ^ rotateRight(before2, 19) ^ (before2 >>> 10);
    words[index] = ((words[index - 16] ?? 0) + s0 + (words[index - 7] ?? 0) + s1) >>> 0;
  }
  return words;
}

function compressSha256Block(
  state: readonly number[],
  block: { readonly view: DataView; readonly offset: number },
): readonly number[] {
  const words = expandSha256Words(block);
  let [a, b, c, d, e, f, g, h] = state as [number, number, number, number, number, number, number, number];
  for (let index = 0; index < 64; index++) {
    const upper1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25);
    const choose = (e & f) ^ (~e & g);
    const temp1 = (h + upper1 + choose + (SHA256_CONSTANTS[index] ?? 0) + (words[index] ?? 0)) >>> 0;
    const upper0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22);
    const majority = (a & b) ^ (a & c) ^ (b & c);
    const temp2 = (upper0 + majority) >>> 0;
    [h, g, f, e, d, c, b, a] = [g, f, e, (d + temp1) >>> 0, c, b, a, (temp1 + temp2) >>> 0];
  }
  return [
    ((state[0] ?? 0) + a) >>> 0,
    ((state[1] ?? 0) + b) >>> 0,
    ((state[2] ?? 0) + c) >>> 0,
    ((state[3] ?? 0) + d) >>> 0,
    ((state[4] ?? 0) + e) >>> 0,
    ((state[5] ?? 0) + f) >>> 0,
    ((state[6] ?? 0) + g) >>> 0,
    ((state[7] ?? 0) + h) >>> 0,
  ];
}

function rotateRight(value: number, amount: number): number {
  return (value >>> amount) | (value << (32 - amount));
}

const SHA256_CONSTANTS = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98,
  0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8,
  0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819,
  0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
  0xc67178f2,
]);
