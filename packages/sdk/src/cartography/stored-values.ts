import { cellValue, comparableCell } from "../cell-value.js";
import { evaluateFilter, filter } from "../filter.js";
import type { FilterExpr, QueryFeature } from "../types.js";
import { aggregateMetric, statisticOfNothing } from "./format.js";

/** A value as the source keeps it. Null stands for a row that has none. */
export type StoredValue = string | number | boolean | null;

/** The rows of one category: how it is called, and the stored values that its rows have. */
export interface StoredValueGroup {
  readonly category: string;
  readonly storedValues: readonly StoredValue[];
}

export interface GroupSummary extends StoredValueGroup {
  /** Null when no row of the group has a value to compute the statistic from. */
  readonly value: number | null;
  readonly count: number;
}

export interface GroupSummaryRequest {
  readonly field: string;
  readonly stat: Parameters<typeof aggregateMetric>[1];
  readonly valueField?: string;
}

const isMissing = (value: StoredValue): boolean => value === null || value === "";

/** Whether these are the rows without a value. */
export const isUnknownGroup = ({ storedValues }: Pick<StoredValueGroup, "storedValues">): boolean =>
  storedValues.length > 0 && storedValues.every(isMissing);

/** Put together what a filter finds together. A number and its text differ; no value and an empty text do not. */
export function groupByStoredValue<Item>(
  items: readonly Item[],
  read: (item: Item) => unknown,
): (StoredValueGroup & { readonly items: Item[] })[] {
  const groups = new Map<unknown, { category: string; storedValues: StoredValue[]; items: Item[] }>();
  for (const item of items) {
    const raw = cellValue(read(item)) ?? null;
    const stored = typeof raw === "object" && raw ? String(raw) : (raw as StoredValue);
    const key = isMissing(stored) ? null : comparableCell(stored);
    const group = groups.get(key) ?? { category: key === null ? "Unknown" : `${stored}`, storedValues: [], items: [] };
    groups.set(key, group);
    if (!group.storedValues.includes(stored)) group.storedValues.push(stored);
    group.items.push(item);
  }
  return [...groups.values()];
}

/** What a server answers for the rows with one stored value. */
export interface StoredValueAnswer {
  readonly stored: unknown;
  readonly value: number | null;
  readonly count: number;
  /** How many of the rows have a value to compute the statistic from, when that is known. */
  readonly valueCount?: number;
}

function mergeStatistic(answers: readonly StoredValueAnswer[], stat: GroupSummaryRequest["stat"]): number | null {
  const parts = answers.flatMap(({ value, count, valueCount = count }) =>
    value === null ? [] : { value, valueCount },
  );
  if (!parts.length) return statisticOfNothing(stat);
  const values = parts.map(({ value }) => value);
  if (stat === "min" || stat === "max") return Math[stat](...values);
  const add = (left: number, right: number) => left + right;
  if (stat !== "avg") return values.reduce(add);
  const total = parts.map(({ value, valueCount }) => value * valueCount).reduce(add);
  return total / parts.map(({ valueCount }) => valueCount).reduce(add);
}

/** The groups that a server answers. It lists the rows without a value and those with an empty text apart. */
export const mergeAnswers = (
  answers: readonly StoredValueAnswer[],
  stat: GroupSummaryRequest["stat"],
): GroupSummary[] =>
  groupByStoredValue(answers, ({ stored }) => stored)
    .map(({ category, storedValues, items }) => ({
      category,
      storedValues,
      count: items.reduce((sum, { count }) => sum + count, 0),
      value: items.length === 1 ? items[0].value : mergeStatistic(items, stat),
    }))
    .sort(largestFirst);

const rankOf = ({ value }: GroupSummary): number => value ?? Number.NEGATIVE_INFINITY;

export const largestFirst = (left: GroupSummary, right: GroupSummary): number =>
  Number(rankOf(right) > rankOf(left)) - Number(rankOf(right) < rankOf(left)) ||
  left.category.localeCompare(right.category);

/** Count the rows of each stored value of a field and compute a statistic of each group, the largest first. */
export const summarizeGroups = (
  rows: readonly QueryFeature[],
  { field, stat, valueField }: GroupSummaryRequest,
): GroupSummary[] =>
  groupByStoredValue(rows, (row) => row.properties?.[field])
    .map(({ category, storedValues, items }) => ({
      category,
      storedValues,
      count: items.length,
      value: aggregateMetric(items, stat, valueField),
    }))
    .sort(largestFirst);

/** The rows that have one of these stored values. */
export function storedValueFilter(field: string, storedValues: readonly StoredValue[]): FilterExpr {
  const present = storedValues.filter((value) => value !== null);
  const hasValue = present.length === 1 ? filter.eq(field, present[0]) : filter.in(field, present);
  if (present.length === storedValues.length) return hasValue;
  return present.length ? filter.or(filter.isNull(field), hasValue) : filter.isNull(field);
}

/** Whether a filter chooses these values. Rows of a group come and go, so its values need not be those of the filter. */
export function choosesStoredValues(
  expr: FilterExpr | null | undefined,
  field: string,
  storedValues: readonly StoredValue[],
): boolean {
  if (!expr) return false;
  const isAboutField = !evaluateFilter({}, expr);
  return storedValues.some((value) => (isAboutField || isMissing(value)) && evaluateFilter({ [field]: value }, expr));
}
