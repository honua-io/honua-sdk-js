import { cellValue, isInstantText } from "./cell-value.js";
import { HonuaCapabilityNotSupportedError, HonuaValidationError } from "./errors.js";
import { filter } from "./filter.js";
import type { HonuaQuery, QueryFeature, SourceField, SourceProtocol } from "./types.js";

export interface TimedRows {
  readonly id: string;
  readonly protocol: SourceProtocol;
  /** The fields as the file or the caller declares them. */
  readonly fields?: readonly SourceField[];
  /** Every row, to find the fields with dates when none is declared. */
  readonly rows?: readonly QueryFeature[];
}

/** The fields of which every value is a date. */
function fieldsWithDates(rows: readonly QueryFeature[]): string[] {
  const holdsDates = new Map<string, boolean>();
  for (const { properties } of rows) {
    for (const [name, value] of Object.entries(properties ?? {})) {
      if (value != null) holdsDates.set(name, (holdsDates.get(name) ?? true) && isInstantText(value));
    }
  }
  return [...holdsDates].filter(([, isDate]) => isDate).map(([name]) => name);
}

function timeField({ id, protocol, fields, rows = [] }: TimedRows): string {
  const candidates = fields?.filter(({ type }) => type === "date").map(({ name }) => name) ?? fieldsWithDates(rows);
  if (candidates.length === 1) return candidates[0];
  const found = candidates.length
    ? `several fields with dates (${candidates.map((name) => `"${name}"`).join(", ")}), so filter by one of them`
    : "no field with dates";
  throw new HonuaCapabilityNotSupportedError(`time: the rows have ${found}`, protocol, id);
}

/** A bound of a time as text. One without a time zone would mean another moment on every computer. */
export function boundText(bound: string | Date): string {
  const text = cellValue(bound);
  if (isInstantText(text)) return text;
  throw new HonuaValidationError(`Expected a date or an instant with its time zone, not "${bound}"`);
}

/** The same query with its time as a filter on the one field that holds dates. */
export function timeAsFilter(query: HonuaQuery, source: TimedRows): HonuaQuery {
  if (!query.time) return query;
  const [from, to] = query.time.map(boundText);
  if (source.rows?.length === 0) return { ...query, time: undefined };
  const inTime = filter.between(timeField(source), from, to);
  return { ...query, time: undefined, filter: query.filter ? filter.and(query.filter, inTime) : inTime };
}
