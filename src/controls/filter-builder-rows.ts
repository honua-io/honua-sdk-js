import { queryFilter } from "../contract/query-filter.js";
import type { QueryFilterExpression, QueryFilterScalar } from "../contract/query-filter.js";

export type HonuaFilterBuilderFieldType = "string" | "number" | "boolean" | "datetime";

export type HonuaFilterBuilderOperator =
  | "eq"
  | "ne"
  | "lt"
  | "lte"
  | "gt"
  | "gte"
  | "between"
  | "in"
  | "like"
  | "is-null"
  | "is-not-null";

/** One value a picklist offers; `label` defaults to the value. */
export interface HonuaFilterBuilderChoice {
  readonly value: string;
  readonly label?: string;
}

export interface HonuaFilterBuilderField {
  readonly name: string;
  readonly label?: string;
  readonly type: HonuaFilterBuilderFieldType;
  /** Narrows the operators offered for this field; operators its type cannot use are ignored. */
  readonly operators?: readonly HonuaFilterBuilderOperator[];
  /** Coded values offered as a picklist instead of free text. */
  readonly domain?: readonly HonuaFilterBuilderChoice[];
}

export interface HonuaFilterBuilderRow {
  readonly field: string;
  readonly operator: HonuaFilterBuilderOperator;
  readonly value?: string;
  /** `between` takes `[lower, upper]`; `in` takes one entry per listed value. */
  readonly values?: readonly string[];
}

export const FILTER_BUILDER_MAX_LIST_VALUES = 64;
const ISO_DATE_LENGTH = "YYYY-MM-DD".length;

const COMPARISONS = ["eq", "ne", "lt", "lte", "gt", "gte"] as const;
const NULL_CHECKS = ["is-null", "is-not-null"] as const;

/** CQL2 `BETWEEN` is numeric, and `IN` lists only text and numbers, so each type offers what it can express. */
const OPERATORS_BY_TYPE: Readonly<Record<HonuaFilterBuilderFieldType, readonly HonuaFilterBuilderOperator[]>> = {
  string: [...COMPARISONS, "in", "like", ...NULL_CHECKS],
  number: [...COMPARISONS, "between", "in", ...NULL_CHECKS],
  boolean: ["eq", "ne", ...NULL_CHECKS],
  datetime: [...COMPARISONS, ...NULL_CHECKS],
};

/** Operators a field offers: its type's operators, narrowed by the field's own list when it has one. */
export function filterBuilderOperatorsFor(field: HonuaFilterBuilderField): readonly HonuaFilterBuilderOperator[] {
  const supported = OPERATORS_BY_TYPE[field.type] ?? [];
  return field.operators ? supported.filter((operator) => field.operators?.includes(operator)) : supported;
}

export function findFilterBuilderField(
  name: string,
  fields: readonly HonuaFilterBuilderField[],
): HonuaFilterBuilderField {
  const field = fields.find((candidate) => candidate.name === name);
  if (!field || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error("Choose a field from the selected source.");
  return field;
}

export interface CompiledFilterBuilderRow {
  readonly node: QueryFilterExpression;
  readonly value?: QueryFilterScalar | readonly QueryFilterScalar[];
}

export function compileFilterBuilderRow(
  row: HonuaFilterBuilderRow,
  fields: readonly HonuaFilterBuilderField[],
): CompiledFilterBuilderRow {
  const field = findFilterBuilderField(row.field, fields);
  if (!filterBuilderOperatorsFor(field).includes(row.operator))
    throw new Error("Choose an operator offered for this field.");
  switch (row.operator) {
    case "is-null":
      return { node: queryFilter.isNull(field.name) };
    case "is-not-null":
      return { node: queryFilter.isNotNull(field.name) };
    case "like": {
      const pattern = parseFilterBuilderValue(field, row.value) as string;
      return { node: queryFilter.like(field.name, pattern), value: pattern };
    }
    case "between":
      return compileBetween(field, row.values);
    case "in":
      return compileList(field, row.values);
    default: {
      const value = parseFilterBuilderValue(field, row.value);
      return { node: queryFilter[row.operator](field.name, value), value };
    }
  }
}

function compileBetween(
  field: HonuaFilterBuilderField,
  values: readonly string[] | undefined,
): CompiledFilterBuilderRow {
  if (values?.length !== 2) throw new Error("Enter a lower and an upper bound.");
  const [lower, upper] = values.map((value) => parseFilterBuilderValue(field, value)) as [number, number];
  if (lower > upper) throw new Error("The lower bound must not exceed the upper bound.");
  return { node: queryFilter.between(field.name, lower, upper), value: [lower, upper] };
}

function compileList(field: HonuaFilterBuilderField, values: readonly string[] | undefined): CompiledFilterBuilderRow {
  if (!values?.length || values.length > FILTER_BUILDER_MAX_LIST_VALUES)
    throw new Error(`Choose between 1 and ${FILTER_BUILDER_MAX_LIST_VALUES} values.`);
  const parsed = [...new Set(values.map((value) => parseFilterBuilderValue(field, value)))];
  return { node: queryFilter.isIn(field.name, parsed), value: parsed };
}

function parseFilterBuilderValue(field: HonuaFilterBuilderField, value: string | undefined): QueryFilterScalar {
  if (value === undefined) throw new Error("Enter a value.");
  if (field.type === "number") {
    const number = Number(value);
    if (!value.trim() || !Number.isFinite(number)) throw new Error("Enter a finite number.");
    return number;
  }
  if (field.type === "boolean") {
    if (value !== "true" && value !== "false") throw new Error("Choose true or false.");
    return value === "true";
  }
  if (field.type === "datetime") assertFilterBuilderInstant(value);
  return value;
}

export function assertFilterBuilderInstant(value: string): void {
  if (
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    !isCalendarDate(value)
  )
    throw new Error("Enter a timestamp with a timezone.");
}

function isCalendarDate(value: string): boolean {
  // Check the local calendar separately: Date.parse silently normalizes February 30.
  const calendarDate = value.slice(0, ISO_DATE_LENGTH);
  const [year, month, day] = calendarDate.split("-").map(Number);
  const date = new Date(`${calendarDate}T00:00:00Z`);
  return date.getUTCFullYear() === year && date.getUTCMonth() + 1 === month && date.getUTCDate() === day;
}
