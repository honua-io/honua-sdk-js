import type { Feature } from "geojson";
import { filter } from "../filter.js";
import { HONUA_PALETTES, type HonuaPaletteName } from "../style.js";
import type { FilterExpr, VisualizationPreset } from "../types.js";
import { computeAutoBreaks, computeNumericMinMax, parseCsvNumbers } from "./color.js";

const FILTER_OPERATORS = [">=", "<=", "!=", "<>", "=", ">", "<", "~"] as const;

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
  const trimmed = clause.trim();
  if (!trimmed) return null;
  let end = 0;
  while (end < trimmed.length) {
    const ch = trimmed.charCodeAt(end);
    const alpha = (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122) || ch === 95;
    const valid = alpha || (end > 0 && ((ch >= 48 && ch <= 57) || ch === 46 || ch === 45));
    if (!valid) break;
    end += 1;
  }
  if (end === 0) return null;
  const field = trimmed.slice(0, end);
  const rest = trimmed.slice(end).trimStart();
  const op = FILTER_OPERATORS.find((candidate) => rest.startsWith(candidate));
  if (!op) return null;
  const rawVal = stripOuterQuotes(rest.slice(op.length).trim());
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
  readonly categoryColors?: Readonly<Record<string, string>>;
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

function buildChoroplethPreset(
  features: readonly Feature[],
  opts: PresetAttributeOptions,
  palette: readonly string[] | undefined,
): VisualizationPreset {
  const field = opts.field ?? "value";
  const normalizeBy = opts.normalizeByAttr?.trim() || undefined;
  const unit = opts.unitAttr?.trim() || undefined;
  const explicitBreaks = parseCsvNumbers(opts.breaksAttr ?? null);
  const method = (["equal-interval", "jenks", "manual", "quantile"] as const).includes(opts.classificationAttr as never)
    ? (opts.classificationAttr as "equal-interval" | "jenks" | "manual" | "quantile")
    : "quantile";
  return {
    kind: "choropleth",
    field,
    breaks: explicitBreaks.length
      ? explicitBreaks
      : computeAutoBreaks(features, field, { buckets: palette?.length ?? 5, method, normalizeBy, palette }),
    classification: explicitBreaks.length ? "manual" : method,
    ...(normalizeBy ? { normalizeBy } : {}),
    ...(palette ? { palette } : {}),
    ...(unit ? { unit } : {}),
  };
}

function buildProportionalPreset(
  features: readonly Feature[],
  options: PresetAttributeOptions,
  palette: readonly string[] | undefined,
): VisualizationPreset {
  const field = options.field ?? "value";
  const normalizeBy = options.normalizeByAttr?.trim() || undefined;
  const unit = options.unitAttr?.trim() || undefined;
  const [minValue, maxValue] = computeNumericMinMax(features, field, normalizeBy);
  return {
    kind: "proportional-symbol",
    field,
    minValue,
    maxValue,
    ...(normalizeBy ? { normalizeBy } : {}),
    ...(palette?.length === 1 ? { color: palette[0] } : palette ? { palette } : {}),
    ...(unit ? { unit } : {}),
  };
}

export function buildPresetFromAttributes(
  presetKind: string | null,
  features: readonly Feature[],
  options: PresetAttributeOptions = {},
): VisualizationPreset | null {
  if (!presetKind) return null;
  const kind = presetKind.trim().toLowerCase();
  const palette = parsePaletteAttr(options.paletteAttr);
  const unit = options.unitAttr?.trim() || undefined;
  const common = { ...(palette ? { palette } : {}), ...(unit ? { unit } : {}) };
  if (kind === "choropleth") return buildChoroplethPreset(features, options, palette);
  if (kind === "proportional-symbol") return buildProportionalPreset(features, options, palette);
  if (kind === "categorical") {
    return {
      kind,
      field: options.field ?? "category",
      ...(options.categoryColors ? { categories: options.categoryColors } : {}),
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
