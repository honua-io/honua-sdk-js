import { filter } from "../filter.js";
import type { FilterExpr, QueryFeature } from "../types.js";
import { extractNumericValue } from "./color.js";
import { formatTick } from "./format.js";

export interface NumericBinModelItem {
  readonly lo: number;
  readonly hi: number;
  readonly mid: number;
  readonly count: number;
  readonly pct: number;
  readonly lbl: string;
  readonly filterLabel: string;
  readonly expr: FilterExpr;
  readonly active: boolean;
}

export interface NumericBinsModel {
  readonly count: number;
  readonly min: number;
  readonly max: number;
  readonly span: number;
  readonly curLo: number;
  readonly curHi: number;
  readonly loPct: number;
  readonly hiPct: number;
  readonly items: readonly NumericBinModelItem[];
}

/** The range that a filter leaves of a field. An end without a condition is infinite. */
export function parseRangeFilterExpr(expr: FilterExpr | undefined, field: string): readonly [number, number] | null {
  if (!expr || expr.op !== "and") return null;
  let lo: number | null = null;
  let hi: number | null = null;
  for (const e of expr.exprs) {
    if ((e.op === "gte" || e.op === "gt") && e.field === field && typeof e.value === "number") lo = e.value;
    if ((e.op === "lte" || e.op === "lt") && e.field === field && typeof e.value === "number") hi = e.value;
  }
  return lo === null && hi === null ? null : [lo ?? Number.NEGATIVE_INFINITY, hi ?? Number.POSITIVE_INFINITY];
}

export interface NumericBinsOptions {
  readonly binCount: number;
  readonly activeClause?: { readonly expr: FilterExpr; readonly label?: string };
  readonly fieldLabel: string;
}

function buildBinItems(
  counts: readonly number[],
  domain: { readonly field: string; readonly min: number; readonly max: number; readonly step: number },
  options: NumericBinsOptions,
): NumericBinModelItem[] {
  const maxC = Math.max(...counts);
  const lastIdx = counts.length - 1;
  return counts.map((count, i) => {
    const lo = domain.min + domain.step * i;
    const hi = i === lastIdx ? domain.max : domain.min + domain.step * (i + 1);
    const lbl = `${formatTick(lo)}–${formatTick(hi)}`;
    const filterLabel = `${options.fieldLabel}: ${lbl}`;
    const expr =
      i === lastIdx
        ? filter.and(filter.gte(domain.field, lo), filter.lte(domain.field, hi))
        : filter.and(filter.gte(domain.field, lo), filter.lt(domain.field, hi));
    return {
      lo,
      hi,
      mid: domain.min + (i + 0.5) * domain.step,
      count,
      pct: maxC > 0 ? Math.max(count > 0 ? 10 : 0, Math.round((count / maxC) * 100)) : 0,
      lbl,
      filterLabel,
      expr,
      active: options.activeClause?.label === filterLabel,
    };
  });
}

export function buildNumericBinsModel(
  features: readonly QueryFeature[],
  field: string,
  options: NumericBinsOptions,
): NumericBinsModel | null {
  if (!Number.isInteger(options.binCount) || options.binCount < 1) return null;
  const vals = features.map((f) => extractNumericValue(f, field)).filter((n): n is number => n !== null);
  if (!vals.length) return null;
  let [min, max] = [vals[0], vals[0]];
  for (const v of vals) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const span = max > min ? max - min : 1;
  const step = span / options.binCount;
  const counts = new Array<number>(options.binCount).fill(0);
  for (const v of vals) counts[Math.min(options.binCount - 1, Math.max(0, Math.floor((v - min) / step)))] += 1;
  const parsed = parseRangeFilterExpr(options.activeClause?.expr, field);
  const curLo = parsed ? Math.max(min, Math.min(max, parsed[0])) : min;
  const curHi = parsed ? Math.max(curLo, Math.min(max, parsed[1])) : max;
  const items = buildBinItems(counts, { field, min, max, step }, options);
  return {
    count: vals.length,
    min,
    max,
    span,
    curLo,
    curHi,
    loPct: ((curLo - min) / span) * 100,
    hiPct: max > min ? ((curHi - min) / span) * 100 : 100,
    items,
  };
}

export interface ScatterPointItem {
  readonly feature: QueryFeature;
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly cx: string;
  readonly cy: string;
  readonly color: string;
}

export interface ScatterModel {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly points: readonly ScatterPointItem[];
}

export interface ScatterModelOptions {
  readonly colorField?: string | null;
  readonly categoryColors: Readonly<Record<string, string>>;
  readonly getId: (feature: QueryFeature, index: number) => string;
}

export function buildScatterModel(
  features: readonly QueryFeature[],
  fields: readonly [string, string],
  options: ScatterModelOptions,
): ScatterModel | null {
  const [xField, yField] = fields;
  const raw: Array<{ feature: QueryFeature; id: string; x: number; y: number; color: string }> = [];
  let [minX, maxX, minY, maxY] = [
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
  ];
  for (let i = 0; i < features.length; i += 1) {
    const f = features[i];
    const [x, y] = [extractNumericValue(f, xField), extractNumericValue(f, yField)];
    if (x === null || y === null) continue;
    [minX, maxX, minY, maxY] = [Math.min(minX, x), Math.max(maxX, x), Math.min(minY, y), Math.max(maxY, y)];
    const cat = options.colorField
      ? String((f.properties as Record<string, unknown> | null)?.[options.colorField] ?? "")
      : "";
    raw.push({
      feature: f,
      id: options.getId(f, i),
      x,
      y,
      color: Object.hasOwn(options.categoryColors, cat) ? options.categoryColors[cat] : "var(--honua-accent)",
    });
  }
  if (!raw.length) return null;
  const [sx, sy] = [maxX > minX ? maxX - minX : 1, maxY > minY ? maxY - minY : 1];
  const points = raw.map((p) => ({
    ...p,
    cx: (36 + ((p.x - minX) / sx) * 194).toFixed(1),
    cy: (8 + (1 - (p.y - minY) / sy) * 96).toFixed(1),
  }));
  return { minX, maxX, minY, maxY, points };
}
