import { cellValue } from "./cell-value.js";
import { HonuaValidationError } from "./errors.js";

const MAX_DECIMAL_SCALE = 1000;
const MAX_BITS_PER_PART = 128;

/** A decimal in the form that every source returns, from the whole number that is stored and its digits after the point. */
export function decimalValue(stored: bigint, scale: number): unknown {
  if (!Number.isInteger(scale) || Math.abs(scale) > MAX_DECIMAL_SCALE) {
    throw new HonuaValidationError(
      `Decimal scale must be an integer within [-${MAX_DECIMAL_SCALE}, ${MAX_DECIMAL_SCALE}]`,
    );
  }
  if (scale <= 0) return cellValue(stored * 10n ** BigInt(-scale));
  const one = 10n ** BigInt(scale);
  return stored % one === 0n ? cellValue(stored / one) : Number(`${stored}e-${scale}`);
}

/** A signed number from its parts, the highest first. */
export function joinParts(parts: ArrayLike<number>, bitsPerPart: number): bigint {
  if (!Number.isInteger(bitsPerPart) || bitsPerPart < 1 || bitsPerPart > MAX_BITS_PER_PART) {
    throw new HonuaValidationError(`bitsPerPart must be an integer between 1 and ${MAX_BITS_PER_PART}`);
  }
  const width = BigInt(bitsPerPart);
  const joined = Array.from(parts).reduce((sum, part) => (sum << width) | BigInt(part), 0n);
  return BigInt.asIntN(parts.length * bitsPerPart, joined);
}
