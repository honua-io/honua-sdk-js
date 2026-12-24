import { dayText } from "./cell-value.js";
import { filter, isFilterName } from "./filter.js";
import type { FilterExpr, SourceField } from "./types.js";

const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
export const isUuid = (text: string): boolean => UUID.test(text);
const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const YEAR_MONTH_OR_DAY = /^([12]\d{3})(?:-(0[1-9]|1[0-2])(?:-(0[1-9]|[12]\d|3[01]))?)?$/;

/** The value that a typed number has in a filter, or null when it is none. The digits of a long whole number stay text. */
export function typedNumber(text: string): number | string | null {
  const value = Number(text);
  if (!NUMBER.test(text) || !Number.isFinite(value)) return null;
  return /^[+-]?\d+$/.test(text) && !Number.isSafeInteger(value) ? text.replace("+", "") : value;
}

/** The rows whose date is in the year, the month or the day that a text names. */
function inPeriod(field: string, text: string): FilterExpr | null {
  const [, year, month, day] = YEAR_MONTH_OR_DAY.exec(text)?.map(Number) ?? [];
  if (!year) return null;
  const start = Date.UTC(year, (month || 1) - 1, day || 1);
  if (day && new Date(start).getUTCDate() !== day) return null;
  const dayAfter = day ? Date.UTC(year, month - 1, day + 1) : month ? Date.UTC(year, month) : Date.UTC(year + 1, 0);
  // A field with days only takes no time, and one with a time takes a day for its start.
  return filter.and(filter.gte(field, dayText(start)!), filter.lt(field, dayText(dayAfter)!));
}

function matchField({ name, type }: SourceField, text: string): FilterExpr | null {
  if (type === "string") return filter.containsText(name, text);
  if (type === "number") {
    const value = /e/i.test(text) ? null : typedNumber(text);
    // GeoServices REST takes a text after OR and an equals sign for an attack.
    return typeof value === "string" ? filter.in(name, [value]) : value === null ? null : filter.eq(name, value);
  }
  if (type === "boolean") return /^(?:true|false)$/i.test(text) ? filter.eq(name, /^t/i.test(text)) : null;
  if (type === "guid") {
    const id = text.replace(/^\{(.*)\}$/, "$1");
    const spellings = [id.toLowerCase(), id.toUpperCase()].flatMap((one) => [one, `{${one}}`]);
    return isUuid(id) ? filter.in(name, spellings) : null;
  }
  return type === "date" ? inPeriod(name, text) : null;
}

/**
 * The fields among which a server can search. A name such as `Shape.STArea()` belongs to a number that the database
 * computes, and no filter can hold it.
 */
export function fieldsOnServer(fields: readonly SourceField[]): readonly SourceField[] {
  const named = fields.filter(({ name, type }) => type === "string" || isFilterName(name));
  return named.length ? named : fields;
}

/**
 * The condition for a text that a user typed to find rows, or null for an empty one. Text fields contain it in upper
 * or lower case, number and id fields equal it, and date fields lie in the year, month or day that it names. A field of
 * an unknown type counts as text when there is no other. Lists and objects are not searched, because a server cannot
 * compare them with a text. Every server can apply the condition, so it selects the same
 * rows there and in the browser.
 */
export function searchFilter(typed: string, fields: readonly SourceField[]): FilterExpr | null {
  const text = typed.trim();
  if (!text) return null;
  const known = fields.filter(({ type }) => !/^(?:unknown|json|geometry)$/.test(type));
  const unknown = fields.filter(({ type }) => type === "unknown");
  const searched = known.length ? known : unknown.map(({ name }) => ({ name, type: "string" }) as const);
  const conditions = searched.map((field) => matchField(field, text)).filter((condition) => condition !== null);
  return conditions.length === 1 ? conditions[0] : filter.or(...conditions);
}
