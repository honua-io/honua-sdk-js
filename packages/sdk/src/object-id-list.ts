import type { FilterExpr, FilterValue, HonuaQuery } from "./types.js";

/** Servers limit the length of a where clause, and take object ids in a parameter of their own. */
const LONG_LIST = 100;
const isObjectId = (value: FilterValue): value is string | number => /^\d+$/.test(String(value));

type InList = Extract<FilterExpr, { readonly op: "in" }>;
const isLongIdList = (term: FilterExpr): term is InList =>
  term.op === "in" && term.values.length > LONG_LIST && term.values.every(isObjectId);

/** Take a long list of object ids out of the filter. `readField` is asked only when there is a candidate. */
export async function splitObjectIds(
  query: HonuaQuery,
  readField: () => Promise<string | undefined>,
): Promise<{ readonly query: HonuaQuery; readonly objectIds: readonly string[] }> {
  const { filter } = query;
  const terms = filter?.op === "and" ? filter.exprs : filter ? [filter] : [];
  const candidates = terms.filter(isLongIdList);
  const field = candidates.length ? (await readField())?.toLowerCase() : undefined;
  const list = candidates.find((term) => term.field.toLowerCase() === field);
  if (!list) return { query, objectIds: [] };
  const exprs = terms.filter((term) => term !== list);
  return {
    query: { ...query, filter: exprs.length ? { op: "and", exprs } : undefined },
    objectIds: list.values.map(String),
  };
}
