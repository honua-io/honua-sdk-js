import { filter } from "./filter.js";
import type { FilterExpr, SourceField } from "./types.js";

const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
export const isUuid = (text: string): boolean => UUID.test(text);
const NUMBER = /^-?\d{1,15}(?:\.\d{1,9})?$/;
const YEAR_MONTH_OR_DAY = /^([12]\d{3})(?:-(0[1-9]|1[0-2])(?:-(0[1-9]|[12]\d|3[01]))?)?$/;

/** The rows whose date is in the year, the month or the day that a text names. */
function inPeriod(field: string, text: string): FilterExpr | null {
  const [, year, month, day] = YEAR_MONTH_OR_DAY.exec(text)?.map(Number) ?? [];
  if (!year) return null;
  const start = Date.UTC(year, (month || 1) - 1, day || 1);
  if (day && new Date(start).getUTCDate() !== day) return null;
  const dayAfter = day ? Date.UTC(year, month - 1, day + 1) : month ? Date.UTC(year, month) : Date.UTC(year + 1, 0);
  return filter.and(
    filter.gte(field, new Date(start).toISOString()),
    filter.lt(field, new Date(dayAfter).toISOString()),
  );
}

function matchField({ name, type }: SourceField, text: string): FilterExpr | null {
  if (type === "string") return filter.containsText(name, text);
  if (type === "number") return NUMBER.test(text) ? filter.eq(name, Number(text)) : null;
  if (type === "boolean") return /^(?:true|false)$/i.test(text) ? filter.eq(name, /^t/i.test(text)) : null;
  if (type === "guid") return isUuid(text) ? filter.in(name, [text.toLowerCase(), text.toUpperCase()]) : null;
  return type === "date" ? inPeriod(name, text) : null;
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
  const known = fields.filter(({ type }) => type !== "unknown");
  const searched = known.length ? known : fields.map(({ name }) => ({ name, type: "string" }) as const);
  const conditions = searched.map((field) => matchField(field, text)).filter((condition) => condition !== null);
  return conditions.length === 1 ? conditions[0] : filter.or(...conditions);
}
