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

const decodedVector = (index: number) => {
  const vector = vectors[index]!;
  return {
    vector,
    publicKey: decodeBase64(vector.publicKeyBase64),
    signature: decodeBase64(vector.signatureBase64),
    message: encoder.encode(vector.messageUtf8),
  };
};

describe("FIPS 204 pure ML-DSA-65 valid vectors", () => {
  it.each(vectors)("verifies deterministic vector $id", (vector) => {
    const publicKey = decodeBase64(vector.publicKeyBase64);
    const signature = decodeBase64(vector.signatureBase64);
    const message = encoder.encode(vector.messageUtf8);

    expect(publicKey.length).toBe(PUBLIC_KEY_BYTES);
    expect(signature.length).toBe(SIGNATURE_BYTES);
    expect(vector.publicKeyLength).toBe(PUBLIC_KEY_BYTES);
    expect(vector.signatureLength).toBe(SIGNATURE_BYTES);
    expect(ml_dsa65.verify(signature, message, publicKey)).toBe(true);
  });
});

describe("FIPS 204 pure ML-DSA-65 tamper and length rejections", () => {
  it("rejects a tampered message", () => {
    const { vector, publicKey, signature } = decodedVector(0);
    expect(ml_dsa65.verify(signature, encoder.encode(`${vector.messageUtf8}!`), publicKey)).toBe(false);
  });

  it("rejects a tampered signature", () => {
    const { publicKey, signature, message } = decodedVector(0);
    expect(ml_dsa65.verify(flipBit(signature, 0), message, publicKey)).toBe(false);
  });

  it("rejects a tampered public key", () => {
    const { publicKey, signature, message } = decodedVector(0);
    expect(ml_dsa65.verify(signature, message, flipBit(publicKey, 0))).toBe(false);
  });

  it("rejects a signature swapped across distinct vectors", () => {
    const { publicKey, message } = decodedVector(0);
    const { signature: otherSignature } = decodedVector(2);
    expect(ml_dsa65.verify(otherSignature, message, publicKey)).toBe(false);
  });

  it("rejects truncated public keys and signatures", () => {
    const { publicKey, signature, message } = decodedVector(0);
    expect(ml_dsa65.verify(signature.subarray(0, SIGNATURE_BYTES - 1), message, publicKey)).toBe(false);
    expect(() => ml_dsa65.verify(signature, message, publicKey.subarray(0, PUBLIC_KEY_BYTES - 1))).toThrow(RangeError);
  });
});
