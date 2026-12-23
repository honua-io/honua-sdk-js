/** An instant in UTC, as GeoJSON replies write it. */
export const instantText = (milliseconds: number): string => new Date(milliseconds).toISOString().replace(".000Z", "Z");

export const dayText = (milliseconds: number): string => new Date(milliseconds).toISOString().slice(0, 10);

/**
 * The form in which every source returns a value: a whole number that JavaScript cannot hold exactly as its digits,
 * an instant as ISO 8601 text in UTC.
 */
export function cellValue(value: unknown): unknown {
  if (typeof value === "bigint") return Number.isSafeInteger(Number(value)) ? Number(value) : String(value);
  if (value instanceof Date) return Number.isNaN(+value) ? null : instantText(+value);
  if (Array.isArray(value)) return value.map(cellValue);
  return value?.constructor === Object ? cellValues(value as Record<string, unknown>) : value;
}

export const cellValues = (row: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(row).map(([name, value]) => [name, cellValue(value)]));

const LONG_WHOLE_NUMBER = /^-?[1-9]\d{15,}$/;
const DATE_OR_INSTANT = /^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d))?$/;

/** One form for equal values, such as the digits of a large whole number and the number itself. */
export function comparableCell(raw: unknown): unknown {
  const value = cellValue(raw);
  if (typeof value === "number") return Number.isInteger(value) && !Number.isSafeInteger(value) ? BigInt(value) : value;
  if (typeof value !== "string") return value;
  if (LONG_WHOLE_NUMBER.test(value) && !Number.isSafeInteger(Number(value))) return BigInt(value);
  const instant = DATE_OR_INSTANT.test(value) ? Date.parse(value) : Number.NaN;
  return Number.isNaN(instant) ? value : new Date(instant).toISOString();
}

const isOrdered = (value: unknown): value is string | number | bigint =>
  /string|number|bigint|boolean/.test(typeof value);

/** Negative, zero or positive as `a` comes before, with or after `b`; NaN when they have no order. */
export function compareCells(a: unknown, b: unknown): number {
  let [x, y] = [comparableCell(a), comparableCell(b)];
  if (typeof x !== typeof y && typeof a === "string" && typeof b === "string") [x, y] = [a, b];
  if (!isOrdered(x) || !isOrdered(y) || (typeof x === "boolean") !== (typeof y === "boolean")) return Number.NaN;
  return x < y ? -1 : x > y ? 1 : x <= y ? 0 : Number.NaN;
}
