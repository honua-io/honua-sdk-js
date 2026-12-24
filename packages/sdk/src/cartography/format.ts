import { cellValue } from "../cell-value.js";
import { escapeHtml } from "../redaction.js";
import type { QueryFeature, SourceField } from "../types.js";

const ACRONYMS = new Set(["id", "crs", "utc", "gps", "ais", "pct"]);

export interface MetricFormatOptions {
  readonly format?: string | null;
  readonly prefix?: string | null;
  readonly suffix?: string | null;
  readonly decimals?: number | null;
}

export function formatLabel(key: string): string {
  return key
    .replace(/[_-]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .split(" ")
    .map((word) => {
      const lower = word.toLowerCase();
      return lower === "pct"
        ? "%"
        : ACRONYMS.has(lower)
          ? lower.toUpperCase()
          : word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(" ");
}

function formatNumber(value: number, options: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat("en-US", options).format(value);
}

/** Format a number the way its options say, and without options with every digit that it has. */
export function formatMetricValue(value: number, options?: MetricFormatOptions): string {
  const fmt = options?.format;
  const dec =
    options?.decimals != null && Number.isFinite(options.decimals)
      ? Math.max(0, Math.min(6, Math.floor(options.decimals)))
      : null;
  let core: string;
  if (!Number.isFinite(value)) core = "—";
  else if (fmt === "currency") {
    core = formatNumber(value, {
      style: "currency",
      currency: "USD",
      notation: Math.abs(value) >= 1e6 ? "compact" : "standard",
      maximumFractionDigits: dec ?? (Math.abs(value) >= 1e6 ? 1 : 0),
    });
  } else if (fmt === "compact") {
    core = formatNumber(value, { notation: "compact", maximumFractionDigits: dec ?? 1 });
  } else if (fmt === "percent") {
    core = `${value.toFixed(dec ?? 1)}%`;
  } else if (!fmt && dec === null) core = String(value);
  else {
    core = formatNumber(value, {
      minimumFractionDigits: dec ?? 0,
      maximumFractionDigits: dec ?? (fmt === "decimal" ? 2 : Number.isInteger(value) ? 0 : 1),
    });
  }
  return `${options?.prefix ?? ""}${core}${options?.suffix ?? ""}`;
}

/** A short number for an axis or a class. A small one, such as a year, keeps its digits. */
export const formatTick = (value: number): string =>
  Math.abs(value) < 1e4
    ? formatNumber(value, { maximumSignificantDigits: 4, useGrouping: false })
    : formatMetricValue(value, { format: "compact" });

export function formatCellValue(value: unknown, field?: Pick<SourceField, "format">): string {
  if (value == null || value === "") return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return typeof value === "number" ? formatMetricValue(value, field) : String(value);
}

export function interpolateFeatureTemplate(template: string, feature: QueryFeature): string {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  return template.replace(/\{([A-Za-z0-9_.-]+)\}/g, (_match, key: string) =>
    escapeHtml(key === "id" && !Object.hasOwn(props, "id") ? feature.id : (props[key] ?? "")),
  );
}

export function parseCsvList(attr: string | null): string[] {
  return attr
    ? attr
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean)
    : [];
}

export function inferFields(features: readonly QueryFeature[]): SourceField[] {
  const fieldsByName = new Map<string, SourceField["type"]>();
  for (const feature of features.slice(0, 64)) {
    for (const [key, value] of Object.entries(feature.properties ?? {})) {
      if (fieldsByName.has(key) || value === null || value === undefined) continue;
      const valueType = typeof value;
      fieldsByName.set(
        key,
        valueType === "number" || valueType === "boolean" || valueType === "string" ? valueType : "json",
      );
    }
  }
  return [...fieldsByName.entries()].map(([name, type]) => ({ name, type }));
}

function csvCell(value: unknown): string {
  const cell = cellValue(value) ?? "";
  const text = typeof cell === "object" ? JSON.stringify(cell) : String(cell);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Write the values as they are stored. A spreadsheet may take a cell that begins with `=`, `+`, `-` or `@` for a formula. */
export function exportFeaturesCsv(features: readonly QueryFeature[], columns: readonly string[]): string {
  return [
    columns.map(csvCell).join(","),
    ...features.map((feature) =>
      columns.map((column) => csvCell((feature.properties as Record<string, unknown> | null)?.[column])).join(","),
    ),
  ].join("\n");
}

export function filterFeaturesBySearch<F extends QueryFeature>(
  features: readonly F[],
  searchText: string,
  getFeatureId: (feature: F) => string,
): F[] {
  const query = searchText.trim().toLowerCase();
  if (!query) return [...features];
  return features.filter(
    (feature) =>
      getFeatureId(feature).toLowerCase().includes(query) ||
      Object.values(feature.properties ?? {}).some(
        (value) => value != null && String(value).toLowerCase().includes(query),
      ),
  );
}

export type Statistic = "count" | "sum" | "avg" | "min" | "max";

/** What a statistic is when no row has a value: there is no smallest, largest or average one. */
export const statisticOfNothing = (stat: string): number | null => (stat === "count" || stat === "sum" ? 0 : null);

/** Compute a statistic of a field, or null when no row has a value for it. */
export function aggregateMetric(features: readonly QueryFeature[], stat: Statistic, field?: string): number | null {
  if (stat === "count") return features.length;
  if (!field) return statisticOfNothing(stat);
  let sum = 0;
  let count = 0;
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const feature of features) {
    const raw = (feature.properties as Record<string, unknown> | null)?.[field];
    if (raw === null || raw === undefined || raw === "") continue;
    const numeric = typeof raw === "number" ? raw : Number(raw);
    if (!Number.isFinite(numeric)) continue;
    sum += numeric;
    count += 1;
    if (numeric < min) min = numeric;
    if (numeric > max) max = numeric;
  }
  if (!count) return statisticOfNothing(stat);
  return stat === "sum" ? sum : stat === "avg" ? sum / count : stat === "min" ? min : max;
}
