import { filter } from "../filter.js";
import { HONUA_PALETTES, type HonuaPaletteName } from "../style.js";
import type { FilterExpr, VisualizationPreset } from "../types.js";
import { parseCsvNumbers } from "./color.js";

const FILTER_CLAUSE = /^([a-z_][\w.-]*)\s*(>=|<=|!=|<>|[=><~])(.*)$/is;

function stripOuterQuotes(value: string): string {
  const s = value.trim();
  if (s.length >= 2 && ((s[0] === '"' && s[s.length - 1] === '"') || (s[0] === "'" && s[s.length - 1] === "'"))) {
    return s.slice(1, -1);
  }
  return s;
}

function coerceFilterScalar(token: string): string | number | boolean {
  const s = stripOuterQuotes(token);
  if (s === "true" || s === "false") return s === "true";
  const n = Number(s);
  return s !== "" && Number.isFinite(n) ? n : s;
}

function parseFilterClauseParts(clause: string): { field: string; op: string; rawVal: string } | null {
  const [, field, op, value] = FILTER_CLAUSE.exec(clause.trim()) ?? [];
  const rawVal = stripOuterQuotes(value ?? "");
  return rawVal ? { field, op, rawVal } : null;
}

const CLAUSE_BUILDERS: Record<string, (field: string, value: any, raw: string) => FilterExpr> = {
  ">=": (f, v) => filter.gte(f, v),
  "<=": (f, v) => filter.lte(f, v),
  ">": (f, v) => filter.gt(f, v),
  "<": (f, v) => filter.lt(f, v),
  "!=": (f, v) => filter.neq(f, v),
  "<>": (f, v) => filter.neq(f, v),
  "~": (f, _v, r) => filter.like(f, `%${r}%`),
  "=": (f, v) => filter.eq(f, v),
};

function buildClauseExpr(parts: { field: string; op: string; rawVal: string }): FilterExpr {
  const { field, op, rawVal } = parts;
  if ((op === "=" || op === "!=" || op === "<>") && rawVal.includes("|")) {
    const vals = rawVal
      .split("|")
      .map((s) => s.trim())
      .filter(Boolean)
      .map(coerceFilterScalar);
    if (vals.length) {
      const expr = filter.in(field, vals);
      return op === "=" ? expr : filter.not(expr);
    }
  }
  const coerced = coerceFilterScalar(rawVal);
  const val = typeof coerced === "boolean" && op !== "=" && op !== "!=" && op !== "<>" ? rawVal : coerced;
  return CLAUSE_BUILDERS[op](field, val, rawVal);
}

export function parseDeclarativeFilter(raw: string | null | undefined): FilterExpr | null {
  const trimmed = raw?.trim();
  if (!trimmed || /^(?:none|clear)$/i.test(trimmed)) return null;
  const exprs: FilterExpr[] = [];
  for (const part of trimmed.split(";")) {
    const parsed = parseFilterClauseParts(part);
    if (parsed) exprs.push(buildClauseExpr(parsed));
  }
  return !exprs.length ? null : exprs.length === 1 ? exprs[0] : filter.and(...exprs);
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
