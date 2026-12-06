import { readFileSync } from "node:fs";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { describe, expect, it } from "vitest";

interface Fips204MlDsa65Vector {
  readonly id: string;
  readonly messageUtf8: string;
  readonly publicKeyBase64: string;
  readonly signatureBase64: string;
  readonly publicKeyLength: number;
  readonly signatureLength: number;
}

const PUBLIC_KEY_BYTES = 1952;
const SIGNATURE_BYTES = 3309;
const encoder = new TextEncoder();

const vectors: readonly Fips204MlDsa65Vector[] = JSON.parse(
  readFileSync(new URL("./fixtures/studio-agent/fips204-mldsa65-vectors.v1.json", import.meta.url), "utf8"),
);

const decodeBase64 = (value: string): Uint8Array => new Uint8Array(Buffer.from(value, "base64"));

const flipBit = (bytes: Uint8Array, index: number): Uint8Array => {
  const copy = new Uint8Array(bytes);
  copy[index] = copy[index]! ^ 1;
  return copy;
};

describe("FIPS 204 pure ML-DSA-65 cross-implementation vectors", () => {
  it.each(vectors)("verifies valid deterministic vector $id", (vector) => {
    const publicKey = decodeBase64(vector.publicKeyBase64);
    const signature = decodeBase64(vector.signatureBase64);
    const message = encoder.encode(vector.messageUtf8);

    expect(publicKey.length).toBe(PUBLIC_KEY_BYTES);
    expect(signature.length).toBe(SIGNATURE_BYTES);
    expect(vector.publicKeyLength).toBe(PUBLIC_KEY_BYTES);
    expect(vector.signatureLength).toBe(SIGNATURE_BYTES);
    expect(ml_dsa65.verify(signature, message, publicKey)).toBe(true);
  });

  it("rejects a tampered message", () => {
    const vector = vectors[0]!;
    const publicKey = decodeBase64(vector.publicKeyBase64);
    const signature = decodeBase64(vector.signatureBase64);
    const tampered = encoder.encode(`${vector.messageUtf8}!`);

    expect(ml_dsa65.verify(signature, tampered, publicKey)).toBe(false);
  });

  it("rejects a tampered signature", () => {
    const vector = vectors[0]!;
    const publicKey = decodeBase64(vector.publicKeyBase64);
    const signature = flipBit(decodeBase64(vector.signatureBase64), 0);
    const message = encoder.encode(vector.messageUtf8);

    expect(ml_dsa65.verify(signature, message, publicKey)).toBe(false);
  });

  it("rejects a tampered public key", () => {
    const vector = vectors[0]!;
    const publicKey = flipBit(decodeBase64(vector.publicKeyBase64), 0);
    const signature = decodeBase64(vector.signatureBase64);
    const message = encoder.encode(vector.messageUtf8);

    expect(ml_dsa65.verify(signature, message, publicKey)).toBe(false);
  });

  it("rejects a signature swapped across distinct vectors", () => {
    const first = vectors[0]!;
    const second = vectors[2]!;
    const publicKey = decodeBase64(first.publicKeyBase64);
    const otherSignature = decodeBase64(second.signatureBase64);
    const message = encoder.encode(first.messageUtf8);

    expect(ml_dsa65.verify(otherSignature, message, publicKey)).toBe(false);
  });

  it("rejects truncated public keys and signatures", () => {
    const vector = vectors[0]!;
    const publicKey = decodeBase64(vector.publicKeyBase64);
    const signature = decodeBase64(vector.signatureBase64);
    const message = encoder.encode(vector.messageUtf8);

    expect(ml_dsa65.verify(signature.subarray(0, SIGNATURE_BYTES - 1), message, publicKey)).toBe(false);
    expect(() => ml_dsa65.verify(signature, message, publicKey.subarray(0, PUBLIC_KEY_BYTES - 1))).toThrow(RangeError);
  });
});
