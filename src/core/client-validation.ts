/** Shared input-validation helpers for Honua core protocol clients. */

export interface GridTileCoordinates {
  readonly z: number;
  readonly x: number;
  readonly y: number;
}

export function requireNonEmptyString(value: string, fieldName: string): string {
  const trimmed = value.trim();
  if (!trimmed) throw new RangeError(`${fieldName} must be a non-empty string.`);
  return trimmed;
}

export function positiveFiniteLimit(value: number, fieldName: string): number {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${fieldName} must be a positive finite number.`);
  return Math.floor(value);
}

export function nonNegativeFiniteLimit(value: number, fieldName: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${fieldName} must be a non-negative finite number.`);
  }
  return Math.floor(value);
}

export function positiveIntegerValue(value: number, fieldName: string): number {
  if (!Number.isInteger(value) || value <= 0) throw new RangeError(`${fieldName} must be a positive integer.`);
  return value;
}

export function validateTileCoordinates(coords: GridTileCoordinates): GridTileCoordinates {
  const { z, x, y } = coords;
  if (!Number.isInteger(z) || z < 0) throw new RangeError("z must be a non-negative integer.");
  if (!Number.isInteger(x) || x < 0) throw new RangeError("x must be a non-negative integer.");
  if (!Number.isInteger(y) || y < 0) throw new RangeError("y must be a non-negative integer.");
  return { z, x, y };
}
