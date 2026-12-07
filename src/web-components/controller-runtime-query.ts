import { type QueryFilterExpression, queryFilter } from "../contract/query-filter.js";
import type { Query } from "../contract/types.js";
import type { DescribedField } from "../core/field-value-format.js";
import type { HonuaFilterState, HonuaQueryFeaturesOptions } from "./types.js";

/** Text field types a case-insensitive `like` can search. */
const TEXT_FIELD_TYPES = new Set(["string", "esrifieldtypestring", "esrifieldtypeguid", "esrifieldtypeglobalid"]);

/** Identifier field types a numeric equality check can match. */
const OID_FIELD_TYPES = new Set(["oid", "esrifieldtypeoid"]);

/** Common numeric identifier names when a source omits explicit OID field typing. */
const NUMERIC_ID_FIELD_NAMES = new Set(["objectid", "id"]);

/** Runtime source fields eligible for server-side text and identifier search. */
export interface RuntimeSearchFields {
  readonly textFields: readonly string[];
  readonly idFields: readonly string[];
}

export const EMPTY_RUNTIME_SEARCH_FIELDS: RuntimeSearchFields = {
  textFields: [],
  idFields: [],
};

/** Classifies a runtime result's fields into searchable text and numeric ID columns. */
export function runtimeSearchFields(fields: readonly DescribedField[] = []): RuntimeSearchFields {
  const textFields: string[] = [];
  const idFields: string[] = [];
  for (const field of fields) {
    const type = (field.type ?? "").toLowerCase();
    if (TEXT_FIELD_TYPES.has(type)) {
      textFields.push(field.name);
      continue;
    }
    if (OID_FIELD_TYPES.has(type) || NUMERIC_ID_FIELD_NAMES.has(field.name.toLowerCase())) {
      idFields.push(field.name);
    }
  }
  return { textFields, idFields };
}

/** True when search text contains SQL LIKE wildcards that need local literal filtering. */
export function hasLikeMetacharacters(text: string | undefined): boolean {
  const needle = text?.trim();
  return Boolean(needle && /[%_]/.test(needle));
}

function parseSafeInteger(text: string): number | undefined {
  if (!/^-?\d+$/.test(text)) return undefined;
  const parsed = Number(text);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}

/** Text and numeric-ID search filter for a runtime source; undefined when nothing is searchable. */
export function textSearchFilter(
  text: string | undefined,
  fields: RuntimeSearchFields,
): QueryFilterExpression | undefined {
  const needle = text?.trim();
  if (!needle) return undefined;
  const clauses: QueryFilterExpression[] = fields.textFields.map((field) =>
    queryFilter.like(field, `%${needle}%`, { caseSensitive: false }),
  );
  const numericId = parseSafeInteger(needle);
  if (numericId !== undefined) {
    for (const idField of fields.idFields) {
      clauses.push(queryFilter.eq(idField, numericId));
    }
  }
  if (clauses.length === 0) return undefined;
  return clauses.length === 1 ? clauses[0] : queryFilter.or(...clauses);
}

/** The runtime source query for a table page: the shared filter expression, the text search, fields and page. */
export function runtimeFeatureQuery<T>(
  filter: HonuaFilterState | undefined,
  options: HonuaQueryFeaturesOptions,
  searchFields: RuntimeSearchFields,
): Query<T> {
  const search = textSearchFilter(filter?.text, searchFields);
  return {
    ...(filter?.expression ? { where: filter.expression } : {}),
    ...(search ? { filter: search } : {}),
    ...(options.fields ? { fields: options.fields } : {}),
    ...(options.pagination ? { pagination: options.pagination } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
  };
}
