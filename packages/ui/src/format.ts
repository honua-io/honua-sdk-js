import { escapeHtml } from "@honua/sdk";
import { computeGeometryCentroid } from "@honua/sdk/geometry";
import type { Feature } from "geojson";

export { computeGeometryCentroid };

const ACRONYMS = new Set(["tmk", "id", "crs", "utc", "gps", "ais", "pct"]);

export function formatLabel(key: string): string {
  return key
    .replace(/[_-]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .split(" ")
    .map((word) => {
      const lower = word.toLowerCase();
      if (lower === "pct") return "%";
      if (ACRONYMS.has(lower)) return lower.toUpperCase();
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(" ");
}

const nf = (n: number, o: Intl.NumberFormatOptions) => new Intl.NumberFormat("en-US", o).format(n);

export function formatMetricValue(
  value: number,
  options?: {
    readonly format?: string | null;
    readonly prefix?: string | null;
    readonly suffix?: string | null;
    readonly decimals?: number | null;
  },
): string {
  const fmt = options?.format ?? "number";
  const dec =
    options?.decimals != null && Number.isFinite(options.decimals)
      ? Math.max(0, Math.min(6, Math.floor(options.decimals)))
      : null;
  const core = !Number.isFinite(value)
    ? "—"
    : fmt === "currency"
      ? nf(value, {
          style: "currency",
          currency: "USD",
          notation: Math.abs(value) >= 1e6 ? "compact" : "standard",
          maximumFractionDigits: dec ?? (Math.abs(value) >= 1e6 ? 1 : 0),
        })
      : fmt === "compact"
        ? nf(value, { notation: "compact", maximumFractionDigits: dec ?? 1 })
        : fmt === "percent"
          ? `${value.toFixed(dec ?? 1)}%`
          : nf(value, {
              minimumFractionDigits: dec ?? 0,
              maximumFractionDigits: dec ?? (fmt === "decimal" ? 2 : Number.isInteger(value) ? 0 : 1),
            });
  return `${options?.prefix ?? ""}${core}${options?.suffix ?? ""}`;
}

export function formatCellValue(value: unknown, fieldName?: string): string {
  if (value == null || value === "") return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") {
    const l = (fieldName ?? "").toLowerCase();
    if (l.includes("year")) return String(Math.round(value));
    if (l.includes("heading")) return `${Math.round(value)}°`;
    if (/pct|percent/.test(l)) return `${Math.round(value)}%`;
    if (/value|price|tax|cost/.test(l))
      return nf(value, { style: "currency", currency: "USD", maximumFractionDigits: 0 });
    return nf(value, { maximumFractionDigits: 2 });
  }
  return String(value);
}

export function interpolateFeatureTemplate(template: string, feature: Feature): string {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  return template.replace(/\{([A-Za-z0-9_.-]+)\}/g, (_m, key: string) => {
    const raw = key === "id" && !Object.hasOwn(props, "id") ? feature.id : props[key];
    return escapeHtml(raw ?? "");
  });
}

export function parseCsvList(attr: string | null): string[] {
  if (!attr) return [];
  return attr
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export function renderScopePill(extentActive: boolean, shown: number, total: number): string {
  if (!extentActive) return "";
  return `<span class="honua-scope-pill" data-scope-badge="in-view">${shown !== total ? `${shown} of ${total} in view` : "In view"}</span>`;
}

export function panelHtml(titleHtml: string, bodyHtml: string, rightHtml = "", bodyCls = "", headCls = ""): string {
  const b = bodyCls ? `<div class="${bodyCls}">${bodyHtml}</div>` : bodyHtml;
  return `<section class="honua-panel"><div class="honua-panel-header${headCls ? ` ${headCls}` : ""}"><h3 class="honua-panel-title">${titleHtml}</h3>${rightHtml}</div>${b}</section>`;
}

export function btnHtml(cls: string, attrs: string, body: string): string {
  return `<button type="button" class="honua-btn${cls ? ` ${cls}` : ""}" ${attrs}>${body}</button>`;
}

const svg = (body: string, sw = 1.6, sz = 14) =>
  `<svg width="${sz}" height="${sz}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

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
} as const;
