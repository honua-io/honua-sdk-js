import type { Feature } from "geojson";
import { escapeHtml } from "../redaction.js";
import type { SourceField } from "../types.js";

const ACRONYMS = new Set(["tmk", "id", "crs", "utc", "gps", "ais", "pct"]);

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

export function formatMetricValue(value: number, options?: MetricFormatOptions): string {
  const fmt = options?.format ?? "number";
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
  } else {
    core = formatNumber(value, {
      minimumFractionDigits: dec ?? 0,
      maximumFractionDigits: dec ?? (fmt === "decimal" ? 2 : Number.isInteger(value) ? 0 : 1),
    });
  }
  return `${options?.prefix ?? ""}${core}${options?.suffix ?? ""}`;
}

export function formatCellValue(value: unknown, fieldName?: string): string {
  if (value == null || value === "") return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") {
    const lower = (fieldName ?? "").toLowerCase();
    if (lower.includes("year")) return String(Math.round(value));
    if (lower.includes("heading")) return `${Math.round(value)}°`;
    if (/pct|percent/.test(lower)) return `${Math.round(value)}%`;
    if (/value|price|tax|cost/.test(lower)) {
      return formatNumber(value, { style: "currency", currency: "USD", maximumFractionDigits: 0 });
    }
    return formatNumber(value, { maximumFractionDigits: 2 });
  }
  return String(value);
}

export function interpolateFeatureTemplate(template: string, feature: Feature): string {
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

export function renderScopePill(extentActive: boolean, shown: number, total: number): string {
  return extentActive
    ? `<span class="honua-scope-pill" data-scope-badge="in-view">${shown !== total ? `${shown} of ${total} in view` : "In view"}</span>`
    : "";
}

export function renderPanelHtml(
  titleHtml: string,
  bodyHtml: string,
  options?: { readonly rightHtml?: string; readonly bodyCls?: string; readonly headCls?: string },
): string {
  const body = options?.bodyCls ? `<div class="${options.bodyCls}">${bodyHtml}</div>` : bodyHtml;
  const head = options?.headCls ? ` ${options.headCls}` : "";
  return `<section class="honua-panel"><div class="honua-panel-header${head}"><h3 class="honua-panel-title">${titleHtml}</h3>${options?.rightHtml ?? ""}</div>${body}</section>`;
}

export function btnHtml(cls: string, attrs: string, body: string): string {
  return `<button type="button" class="honua-btn${cls ? ` ${cls}` : ""}" ${attrs}>${body}</button>`;
}

export const metaHtml = (text: string): string => `<span class="honua-panel-meta">${text}</span>`;
export const emptyHtml = (text: string): string => `<div class="honua-empty">${text}</div>`;
export const swatchHtml = (color: string, cls = ""): string =>
  `<span class="honua-swatch${cls ? ` ${cls}` : ""}" style="background:${escapeHtml(color)}"></span>`;

const svg = (body: string, sw = 1.6, sz = 14) =>
  `<svg width="${sz}" height="${sz}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

const EYE_P = `<path d="M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8s-2.5 4.5-6.5 4.5S1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2"/>`;

export const ICONS = {
  search: svg(`<circle cx="7" cy="7" r="4.8"/><path d="M10.8 10.8L14 14"/>`),
  close: svg(`<path d="M4 4l8 8M12 4l-8 8"/>`),
  download: svg(`<path d="M8 2.5v7.5M5 7.5l3 3 3-3M2.5 12.5h11"/>`),
  filter: svg(`<path d="M2 3.5h12L9.5 8.5v4l-3 1.2V8.5z"/>`, 1.5),
  layers: svg(`<path d="M8 2l6 3.5L8 9 2 5.5zM2 8.5L8 12l6-3.5M2 11.5L8 15l6-3.5"/>`, 1.5),
  alert: svg(`<path d="M8 2.2L14.2 13H1.8zM8 6.2v3.2"/><circle cx="8" cy="11.2" r=".6" fill="currentColor"/>`, 1.6, 15),
  plus: svg(`<path d="M8 3.5v9M3.5 8h9"/>`, 1.7),
  minus: svg(`<path d="M3.5 8h9"/>`, 1.7),
  fit: svg(`<path d="M2.5 5.5v-3h3m8 3v-3h-3m-8 8v3h3m8-3v3h-3"/>`, 1.5),
  menu: svg(`<path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11"/>`),
  eye: svg(EYE_P),
  eyeOff: svg(`${EYE_P}<path d="M2.5 13.5l11-11"/>`),
  chev: svg(`<path d="M6 4l4 4-4 4"/>`, 1.7, 12),
  share: svg(
    `<circle cx="12" cy="3.5" r="2"/><circle cx="4" cy="8" r="2"/><circle cx="12" cy="12.5" r="2"/><path d="M5.8 7l4.4-2.5M5.8 9l4.4 2.5"/>`,
  ),
} as const;

export function inferFields(features: readonly Feature[]): SourceField[] {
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
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function exportFeaturesCsv(features: readonly Feature[], columns: readonly string[]): string {
  return [
    columns.map(csvCell).join(","),
    ...features.map((feature) =>
      columns.map((column) => csvCell((feature.properties as Record<string, unknown> | null)?.[column])).join(","),
    ),
  ].join("\n");
}

export function filterFeaturesBySearch(
  features: readonly Feature[],
  searchText: string,
  getFeatureId: (feature: Feature) => string,
): Feature[] {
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

export function aggregateMetric(
  features: readonly Feature[],
  stat: "count" | "sum" | "avg" | "min" | "max",
  field?: string,
): number {
  if (stat === "count") return features.length;
  if (!field || !features.length) return 0;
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
  if (!count) return 0;
  return stat === "sum" ? sum : stat === "avg" ? sum / count : stat === "min" ? min : max;
}
