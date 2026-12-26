import { HonuaValidationError } from "./errors.js";

/** The last moment that a date can hold, in milliseconds. */
const LAST_MOMENT = 8.64e15;
const MAX_CELL_DEPTH = 64;
const isoText = (milliseconds: number): string | null =>
  Math.abs(milliseconds) <= LAST_MOMENT ? new Date(milliseconds).toISOString() : null;

/** An instant in UTC, as GeoJSON replies write it, or null when there is no such moment. */
export const instantText = (milliseconds: number): string | null =>
  isoText(milliseconds)?.replace(".000Z", "Z") ?? null;

export const dayText = (milliseconds: number): string | null => isoText(milliseconds)?.slice(0, -14) ?? null;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype;
}

function normalizeCell(value: unknown, seen: WeakSet<object>, depth: number): unknown {
  if (typeof value === "bigint") return Number.isSafeInteger(Number(value)) ? Number(value) : String(value);
  if (value instanceof Date) return instantText(+value);
  if (typeof value !== "object" || value === null) return value;
  const isArray = Array.isArray(value);
  if (!isArray && !isPlainObject(value)) return value;
  if (depth >= MAX_CELL_DEPTH)
    throw new HonuaValidationError(`Cell value exceeds maximum nesting depth of ${MAX_CELL_DEPTH}`);
  if (seen.has(value)) throw new HonuaValidationError("Cell value contains a cyclic reference");
  seen.add(value);
  try {
    return isArray
      ? value.map((item) => normalizeCell(item, seen, depth + 1))
      : Object.fromEntries(Object.entries(value).map(([name, item]) => [name, normalizeCell(item, seen, depth + 1)]));
  } finally {
    seen.delete(value);
  }
}

/**
 * The form in which every source returns a value: a whole number that JavaScript cannot hold exactly as its digits,
 * an instant as ISO 8601 text in UTC.
 */
export function cellValue(value: unknown): unknown {
  return normalizeCell(value, new WeakSet(), 0);
}

export const cellValues = (row: Record<string, unknown>): Record<string, unknown> =>
  cellValue(row) as Record<string, unknown>;

const LONG_WHOLE_NUMBER = /^-?[1-9]\d{15,}$/;
const DAY_OR_INSTANT = /^(\d{4}-\d\d-\d\d)(?:T(\d\d:\d\d(?::\d\d)?)(?:\.(\d{1,9}))?(Z|[+-]\d\d:?\d\d))?$/;

/** An instant in UTC with every digit of its fraction, or undefined when the text is not a day or an instant. */
function comparableInstant(text: string): string | undefined {
  const [, day, time = "00:00", fraction = "", zone = "Z"] = DAY_OR_INSTANT.exec(text) ?? [];
  if (!day) return undefined;
  const offset = zone === "Z" ? "Z" : zone.replace(/^(.\d\d)(\d\d)$/, "$1:$2");
  const seconds = isoText(Date.parse(`${day}T${time}${offset}`))?.slice(0, -5);
  const validDay =
    zone === "Z" ? seconds?.slice(0, 10) === day : isoText(Date.parse(`${day}T00:00Z`))?.slice(0, 10) === day;
  return validDay && seconds && /^\d/.test(seconds) ? `${seconds}.${fraction.padEnd(9, "0")}Z` : undefined;
}

/** A quick look at whether a text has the form of a day or an instant. It can still name a day that does not exist. */
export const looksLikeInstant = (value: unknown): boolean => typeof value === "string" && DAY_OR_INSTANT.test(value);

/** Whether a text is a whole number with more digits than a number can hold. */
export const isLongWholeNumber = (text: string): boolean =>
  LONG_WHOLE_NUMBER.test(text) && !Number.isSafeInteger(Number(text));

export const isInstantText = (value: unknown): value is string =>
  typeof value === "string" && comparableInstant(value) !== undefined;

/** The same instant in UTC, or the text itself when it does not name one. */
export function utcText(text: string): string {
  const instant = text.includes("T") ? comparableInstant(text) : undefined;
  return instant?.replace(/\.?(?:000)+Z$/, "Z") ?? text;
}

/** One form for equal values, such as the digits of a large whole number and the number itself. */
export function comparableCell(raw: unknown): unknown {
  if (typeof raw === "number") return Number.isInteger(raw) && !Number.isSafeInteger(raw) ? BigInt(raw) : raw;
  if (typeof raw === "string") return isLongWholeNumber(raw) ? BigInt(raw) : (comparableInstant(raw) ?? raw);
  const value = typeof raw === "object" && raw !== null ? cellValue(raw) : raw;
  return typeof value === "string" ? (comparableInstant(value) ?? value) : value;
}

const isNumber = (value: unknown): value is number | bigint => typeof value === "number" || typeof value === "bigint";
const orderOf = <T extends string | number | bigint | boolean>(a: T, b: T): number =>
  a < b ? -1 : a > b ? 1 : a <= b ? 0 : Number.NaN;

/** Some servers write a moment in milliseconds. Next to the text of a day or an instant, such a number is one. */
const asMomentNextTo = (value: unknown, other: unknown): unknown =>
  typeof value === "number" && looksLikeInstant(other) ? (instantText(value) ?? value) : value;

/** Whether two cells hold the same value, whatever form each has. */
export const isSameValue = (a: unknown, b: unknown): boolean =>
  comparableCell(asMomentNextTo(a, b)) === comparableCell(asMomentNextTo(b, a));

/** Negative, zero or positive as `a` comes before, with or after `b`; NaN when they have no order. */
export function compareCells(a: unknown, b: unknown): number {
  const [x, y] = [comparableCell(asMomentNextTo(a, b)), comparableCell(asMomentNextTo(b, a))];
  if (isNumber(x) && isNumber(y)) return orderOf(x, y);
  if (typeof x === "boolean" && typeof y === "boolean") return orderOf(x, y);
  if (typeof x === "string" && typeof y === "string") return orderOf(x, y);
  return typeof a === "string" && typeof b === "string" ? orderOf(a, b) : Number.NaN;
}
