import { cellValue } from "./cell-value.js";

/** A decimal in the form that every source returns, from the whole number that is stored and its digits after the point. */
export function decimalValue(stored: bigint, scale: number): unknown {
  if (scale <= 0) return cellValue(stored * 10n ** BigInt(-scale));
  const one = 10n ** BigInt(scale);
  return stored % one === 0n ? cellValue(stored / one) : Number(`${stored}e-${scale}`);
}

/** A signed number from its parts, the highest first. */
export function joinParts(parts: ArrayLike<number>, bitsPerPart: number): bigint {
  const width = BigInt(bitsPerPart);
  const joined = Array.from(parts).reduce((sum, part) => (sum << width) | BigInt(part), 0n);
  return BigInt.asIntN(parts.length * bitsPerPart, joined);
}
