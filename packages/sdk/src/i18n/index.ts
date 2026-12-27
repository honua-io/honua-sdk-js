/**
 * Typed message catalogs, locale-aware number/date formatting, and RTL direction helpers.
 * @packageDocumentation
 */

export type HonuaMessageId =
  | "loading"
  | "empty"
  | "error"
  | "metrics.unreadable"
  | "partial.viewport"
  | "partial.first"
  | "alert.none"
  | "alert.more"
  | "alert.morePlural"
  | "alert.ack"
  | "alert.dismiss"
  | "editor.save"
  | "editor.saving"
  | "editor.discard"
  | "editor.conflict"
  | "export.csv"
  | "export.geojson"
  | "search.placeholder"
  | "legend.title"
  | "table.showing";

export type HonuaMessageCatalog = Readonly<Record<HonuaMessageId, string>>;
export type HonuaMessageOverrides = Partial<Record<HonuaMessageId, string>>;
export type HonuaTextDirection = "ltr" | "rtl";
export type HonuaMessageVars = Readonly<Record<string, string | number>>;

export const EN_MESSAGES: HonuaMessageCatalog = {
  loading: "Loading…",
  empty: "No features",
  error: "Something went wrong.",
  "metrics.unreadable": "These numbers could not be read from the server.",
  "partial.viewport": "Partial: {loaded} of {total} rows in the visible area",
  "partial.first": "Partial: first {loaded} of {total} rows",
  "alert.none": "No alerts",
  "alert.more": "{count} more alert",
  "alert.morePlural": "{count} more alerts",
  "alert.ack": "Acknowledge",
  "alert.dismiss": "Dismiss",
  "editor.save": "Save",
  "editor.saving": "Saving…",
  "editor.discard": "Discard",
  "editor.conflict": "Another user modified this feature.",
  "export.csv": "Export CSV",
  "export.geojson": "Export GeoJSON",
  "search.placeholder": "Search features…",
  "legend.title": "Legend",
  "table.showing": "Showing {shown} of {total}",
};

export const ES_MESSAGES: HonuaMessageCatalog = {
  loading: "Cargando…",
  empty: "Sin entidades",
  error: "Algo salió mal.",
  "metrics.unreadable": "No se pudieron leer estos números del servidor.",
  "partial.viewport": "Parcial: {loaded} de {total} filas en el área visible",
  "partial.first": "Parcial: primeras {loaded} de {total} filas",
  "alert.none": "Sin alertas",
  "alert.more": "{count} alerta más",
  "alert.morePlural": "{count} alertas más",
  "alert.ack": "Confirmar",
  "alert.dismiss": "Descartar",
  "editor.save": "Guardar",
  "editor.saving": "Guardando…",
  "editor.discard": "Descartar",
  "editor.conflict": "Otro usuario modificó esta entidad.",
  "export.csv": "Exportar CSV",
  "export.geojson": "Exportar GeoJSON",
  "search.placeholder": "Buscar entidades…",
  "legend.title": "Leyenda",
  "table.showing": "Mostrando {shown} de {total}",
};

const RTL_LANGS = new Set(["ar", "ckb", "dv", "fa", "he", "ku", "ps", "sd", "ug", "ur", "yi"]);
const PLACEHOLDER_RE = /\{([^{}]+)\}/g;

const localeRegistry = new Map<string, HonuaMessageOverrides>([
  ["en", EN_MESSAGES],
  ["es", ES_MESSAGES],
]);

function normalizeLocale(locale: string): string {
  return locale.trim().toLowerCase().replaceAll("_", "-");
}

function primaryLanguage(locale: string): string {
  return normalizeLocale(locale).split("-")[0] ?? "en";
}

/** Whether the locale writes right-to-left (for example Arabic, Hebrew, Persian, or Urdu). */
export function isRtlLocale(locale: string): boolean {
  return RTL_LANGS.has(primaryLanguage(locale));
}

/** Register or override a message catalog for a locale on demand. */
export function registerLocale(locale: string, messages: HonuaMessageOverrides): void {
  const key = normalizeLocale(locale);
  if (!key) return;
  const existing = localeRegistry.get(key);
  localeRegistry.set(key, existing ? { ...existing, ...messages } : { ...messages });
}

function interpolate(template: string, vars?: HonuaMessageVars): string {
  if (!vars) return template;
  return template.replace(PLACEHOLDER_RE, (token, name: string) => {
    const trimmed = name.trim();
    return Object.hasOwn(vars, trimmed) ? String(vars[trimmed]) : token;
  });
}

function resolveCatalog(locale: string, overrides?: HonuaMessageOverrides): HonuaMessageCatalog {
  const exact = localeRegistry.get(normalizeLocale(locale));
  const base = localeRegistry.get(primaryLanguage(locale));
  return { ...EN_MESSAGES, ...base, ...exact, ...overrides };
}

export interface HonuaTranslator {
  readonly locale: string;
  readonly dir: HonuaTextDirection;
  t(id: HonuaMessageId, vars?: HonuaMessageVars): string;
  formatNumber(value: number, options?: Intl.NumberFormatOptions): string;
  formatDate(value: Date | number | string, options?: Intl.DateTimeFormatOptions): string;
}

/** Create a translator and `Intl`-backed formatter bound to a BCP 47 locale tag. */
export function createTranslator(locale = "en", overrides?: HonuaMessageOverrides): HonuaTranslator {
  const cleanLocale = locale.trim() || "en";
  const intlLocale = cleanLocale.replaceAll("_", "-");
  const catalog = resolveCatalog(cleanLocale, overrides);
  const dir: HonuaTextDirection = isRtlLocale(cleanLocale) ? "rtl" : "ltr";
  return {
    locale: cleanLocale,
    dir,
    t: (id, vars) => interpolate(catalog[id] ?? EN_MESSAGES[id], vars),
    formatNumber: (value, options) => new Intl.NumberFormat(intlLocale, options).format(value),
    formatDate: (value, options) => new Intl.DateTimeFormat(intlLocale, options).format(new Date(value)),
  };
}
