import { HonuaValidationError } from "../errors.js";
import { filter } from "../filter.js";
import { HONUA_PALETTES, type HonuaPaletteName } from "../style.js";
import { searchFilter, typedNumber } from "../text-search.js";
import type { FilterExpr, SourceField, VisualizationPreset } from "../types.js";
import { parseCsvNumbers } from "./color.js";

const FILTER_CLAUSE = /^([a-z_][\w.-]*)\s*(>=|<=|!=|<>|[=><~])(.*)$/is;
/** The parts between semicolons. A quoted value can hold one. */
const FILTER_PARTS = /(?:[=><~|]\s*(?:"[^"]*"|'[^']*')|[^;])+/g;
/** The values between bars. A quoted one can hold a bar. */
const FILTER_VALUES = /("[^"]*"|'[^']*')\s*(?=\||$)|[^|]+/g;
const QUOTED = /^(["'])(.*)\1$/s;
/** A number as people write one. Codes such as 007 or 1E5 are text. */
const PLAIN_NUMBER = /^-?(?:0|[1-9]\d*)?(?:\.\d+)?$/;

const withoutQuotes = (text: string): string => QUOTED.exec(text)?.[2] ?? text;

function isPlainNumber(text: string): boolean {
  const isExact = !Number.isInteger(Number(text)) || Number.isSafeInteger(Number(text));
  return /\d/.test(text) && PLAIN_NUMBER.test(text) && isExact;
}

/** The value that a condition names, in the type of its field when that is known. Quotes make it a text. */
function readFilterValue(text: string, type: SourceField["type"] | undefined): string | number | boolean {
  const value = withoutQuotes(text);
  const number = type === "number" ? typedNumber(value.trim()) : null;
  if (number !== null) return number;
  if (type === "string" || value !== text) return value;
  if (value === "true" || value === "false") return value === "true";
  return isPlainNumber(value) ? Number(value) : value;
}

const CLAUSE_BUILDERS: Record<string, (field: string, value: any) => FilterExpr> = {
  ">=": filter.gte,
  "<=": filter.lte,
  ">": filter.gt,
  "<": filter.lt,
  "!=": filter.neq,
  "<>": filter.neq,
  "=": filter.eq,
};

function parseFilterClause(clause: string, fields: readonly SourceField[]): FilterExpr {
  const [, field, op, rest] = FILTER_CLAUSE.exec(clause) ?? [];
  const text = rest?.trim() ?? "";
  const values = (text.match(FILTER_VALUES) ?? []).map((one) => one.trim()).filter(Boolean);
  if (!values.length || /^[=<>~]/.test(text)) {
    const example = "Write a field, a comparison and a value, such as zone=R-1";
    throw new HonuaValidationError(`The filter condition "${clause}" cannot be read. ${example}`);
  }
  const known = fields.find(({ name }) => name === field);
  const type = known?.type;
  if (op === "~") {
    const part = withoutQuotes(text);
    const isText = !type || type === "string" || type === "unknown";
    return (isText ? null : searchFilter(part, [known])) ?? filter.like(field, `%${part}%`);
  }
  const isEquality = op === "=" || op === "!=" || op === "<>";
  if (values.length > 1 && isEquality) {
    const listed = filter.in(
      field,
      values.map((one) => readFilterValue(one, type)),
    );
    return op === "=" ? listed : filter.not(listed);
  }
  const value = readFilterValue(isEquality ? values[0] : text, type);
  return CLAUSE_BUILDERS[op](field, typeof value === "boolean" && !isEquality ? text : value);
}

/**
 * Read a filter such as `zone=R-1; area>=500; status=open|closed`. A value in quotes is a text, and so is a code such as
 * `00123`. With the fields of the Layer, a value gets the type of its field. Throws `HonuaValidationError` for a
 * condition that cannot be read.
 */
export function parseDeclarativeFilter(
  raw: string | null | undefined,
  fields: readonly SourceField[] = [],
): FilterExpr | null {
  const trimmed = raw?.trim();
  if (!trimmed || /^(?:none|clear)$/i.test(trimmed)) return null;
  const clauses = (trimmed.match(FILTER_PARTS) ?? []).map((part) => part.trim()).filter(Boolean);
  const exprs = clauses.map((clause) => parseFilterClause(clause, fields));
  return exprs.length > 1 ? filter.and(...exprs) : (exprs[0] ?? null);
}

export interface PresetAttributeOptions {
  readonly field?: string | null;
  readonly breaksAttr?: string | null;
  readonly paletteAttr?: string | null;
  readonly classificationAttr?: string | null;
  readonly unitAttr?: string | null;
  readonly normalizeByAttr?: string | null;
  readonly colorFieldAttr?: string | null;
}

function parsePaletteAttr(paletteAttr?: string | null): readonly string[] | undefined {
  const tp = paletteAttr?.trim();
  if (!tp) return undefined;
  const lower = tp.toLowerCase();
  if (Object.hasOwn(HONUA_PALETTES, lower)) return HONUA_PALETTES[lower as HonuaPaletteName];
  return tp
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

const CLASSIFICATIONS = ["equal-interval", "jenks", "manual", "quantile"] as const;

function buildChoroplethPreset(opts: PresetAttributeOptions): VisualizationPreset {
  const breaks = parseCsvNumbers(opts.breaksAttr ?? null);
  const classification = CLASSIFICATIONS.find((method) => method === opts.classificationAttr) ?? "quantile";
  return {
    kind: "choropleth",
    field: opts.field ?? "value",
    ...(breaks.length ? { breaks, classification: "manual" } : { classification }),
  };
}

/** Describe a style. The classes and sizes that no attribute gives follow from the rows, whenever those change. */
export function buildPresetFromAttributes(
  presetKind: string | null,
  options: PresetAttributeOptions = {},
): VisualizationPreset | null {
  if (!presetKind) return null;
  const kind = presetKind.trim().toLowerCase();
  const palette = parsePaletteAttr(options.paletteAttr);
  const unit = options.unitAttr?.trim() || undefined;
  const common = { ...(palette ? { palette } : {}), ...(unit ? { unit } : {}) };
  const normalizeBy = options.normalizeByAttr?.trim();
  const normalized = { ...common, ...(normalizeBy ? { normalizeBy } : {}) };
  if (kind === "choropleth") return { ...buildChoroplethPreset(options), ...normalized } as VisualizationPreset;
  if (kind === "proportional-symbol") {
    const symbol = { kind, field: options.field ?? "value", ...normalized } as const;
    return palette?.length === 1 ? { ...symbol, palette: undefined, color: palette[0] } : symbol;
  }
  if (kind === "categorical") {
    return {
      kind,
      field: options.field ?? "category",
      ...common,
    };
  }
  if (kind === "extrusion") {
    const explicitBreaks = parseCsvNumbers(options.breaksAttr ?? null);
    const cf = options.colorFieldAttr?.trim() || undefined;
    return {
      kind,
      heightField: options.field ?? "height",
      ...(cf ? { colorField: cf } : {}),
      ...(explicitBreaks.length ? { breaks: explicitBreaks } : {}),
      ...common,
    };
  }
  if (kind === "heatmap") return { kind, ...(options.field ? { weightField: options.field } : {}), ...common };
  if (kind === "cluster") return { kind, ...(palette?.[0] ? { color: palette[0] } : {}), ...common };
  return null;
}
