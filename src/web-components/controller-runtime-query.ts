import { type QueryFilterExpression, queryFilter } from "../contract/query-filter.js";
import type { Query } from "../contract/types.js";
import type { DescribedField } from "../core/field-value-format.js";
import type { HonuaFilterState, HonuaQueryFeaturesOptions } from "./types.js";

/** Text field types a case-insensitive `like` can search. */
const TEXT_FIELD_TYPES = new Set(["string", "esrifieldtypestring", "esrifieldtypeguid", "esrifieldtypeglobalid"]);

/** The names of the text fields in a runtime result's field list. */
export function textFieldNames(fields: readonly DescribedField[] = []): string[] {
  return fields.filter((field) => TEXT_FIELD_TYPES.has((field.type ?? "").toLowerCase())).map((field) => field.name);
}

/** Any text field containing the search text, case-insensitively; undefined when there is nothing to search. */
export function textSearchFilter(
  text: string | undefined,
  fields: readonly string[],
): QueryFilterExpression | undefined {
  const needle = text?.trim();
  if (!needle || fields.length === 0) return undefined;
  const clauses = fields.map((field) => queryFilter.like(field, `%${needle}%`, { caseSensitive: false }));
  return clauses.length === 1 ? clauses[0] : queryFilter.or(...clauses);
}

/** The runtime source query for a table page: the shared filter expression, the text search, fields and page. */
export function runtimeFeatureQuery<T>(
  filter: HonuaFilterState | undefined,
  options: HonuaQueryFeaturesOptions,
  textFields: readonly string[],
): Query<T> {
  const search = textSearchFilter(filter?.text, textFields);
  return {
    ...(filter?.expression ? { where: filter.expression } : {}),
    ...(search ? { filter: search } : {}),
    ...(options.fields ? { fields: options.fields } : {}),
    ...(options.pagination ? { pagination: options.pagination } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
  };
}
