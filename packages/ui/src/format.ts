import { escapeHtml } from "@honua/sdk";
import type { Feature, Geometry } from "geojson";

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
    options?.decimals !== undefined && options?.decimals !== null && Number.isFinite(options.decimals)
      ? Math.max(0, Math.min(6, Math.floor(options.decimals)))
      : null;
  let core: string;
  if (!Number.isFinite(value)) {
    core = "—";
  } else if (fmt === "currency") {
    core = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      notation: Math.abs(value) >= 1_000_000 ? "compact" : "standard",
      maximumFractionDigits: dec ?? (Math.abs(value) >= 1_000_000 ? 1 : 0),
    }).format(value);
  } else if (fmt === "compact") {
    core = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: dec ?? 1 }).format(value);
  } else if (fmt === "percent") {
    core = `${value.toFixed(dec ?? 1)}%`;
  } else if (fmt === "decimal") {
    core = new Intl.NumberFormat("en-US", {
      minimumFractionDigits: dec ?? 0,
      maximumFractionDigits: dec ?? 2,
    }).format(value);
  } else {
    core = new Intl.NumberFormat("en-US", {
      minimumFractionDigits: dec ?? 0,
      maximumFractionDigits: dec ?? (Number.isInteger(value) ? 0 : 1),
    }).format(value);
  }
  return `${options?.prefix ?? ""}${core}${options?.suffix ?? ""}`;
}

export function formatCellValue(value: unknown, fieldName?: string): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") {
    const lower = (fieldName ?? "").toLowerCase();
    if (lower.includes("year")) {
      return String(Math.round(value));
    }
    if (lower.includes("heading")) {
      return `${Math.round(value)}°`;
    }
    if (lower.includes("pct") || lower.includes("percent")) {
      return `${Math.round(value)}%`;
    }
    if (lower.includes("value") || lower.includes("price") || lower.includes("tax") || lower.includes("cost")) {
      return new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: "USD",
        maximumFractionDigits: 0,
      }).format(value);
    }
    return new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(value);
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

export function computeGeometryCentroid(geometry: Geometry | null | undefined): [number, number] | null {
  if (!geometry) return null;
  if (geometry.type === "Point") {
    return [geometry.coordinates[0], geometry.coordinates[1]];
  }
  const coords: number[][] = [];
  const collect = (node: unknown): void => {
    if (!Array.isArray(node) || node.length === 0) return;
    if (typeof node[0] === "number" && typeof node[1] === "number") {
      coords.push(node as number[]);
      return;
    }
    for (const child of node) collect(child);
  };
  if ("coordinates" in geometry) {
    collect(geometry.coordinates);
  }
  if (coords.length === 0) return null;
  let sx = 0;
  let sy = 0;
  for (const pt of coords) {
    sx += pt[0];
    sy += pt[1];
  }
  return [sx / coords.length, sy / coords.length];
}

export function parseCsvList(attr: string | null): string[] {
  if (!attr) return [];
  return attr
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export const ICONS = {
  search: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="7" cy="7" r="4.8"/><path d="M10.8 10.8L14 14"/></svg>`,
  close: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>`,
  download: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2.5v7.5M5 7.5l3 3 3-3M2.5 12.5h11"/></svg>`,
  filter: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2 3.5h12L9.5 8.5v4l-3 1.2V8.5L2 3.5z"/></svg>`,
  layers: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2L14 5.5 8 9 2 5.5 8 2z"/><path d="M2 8.5L8 12l6-3.5"/><path d="M2 11.5L8 15l6-3.5"/></svg>`,
  alert: `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2.2L14.2 13H1.8L8 2.2z"/><path d="M8 6.2v3.2"/><circle cx="8" cy="11.2" r="0.6" fill="currentColor"/></svg>`,
  check: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3.2 8.4l3.1 3.1 6.5-6.8"/></svg>`,
  plus: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M8 3.5v9M3.5 8h9"/></svg>`,
  minus: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M3.5 8h9"/></svg>`,
  fit: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 5.5V2.5h3M13.5 5.5V2.5h-3M2.5 10.5v3h3M13.5 10.5v3h-3"/></svg>`,
  pin: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 14s4.5-3.8 4.5-7.5a4.5 4.5 0 1 0-9 0C3.5 10.2 8 14 8 14z"/><circle cx="8" cy="6.5" r="1.5"/></svg>`,
} as const;
