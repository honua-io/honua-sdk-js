import { MUTED_BASEMAP_PALETTES } from "../style.js";
import type { FilterExpr, VisualizationPreset } from "../types.js";

/** Whether this is the name of a built-in basemap, and not the address of a style. */
export const isBuiltInBasemap = (basemap: string): boolean =>
  /^(?:none|blank)$/i.test(basemap) || Object.hasOwn(MUTED_BASEMAP_PALETTES, basemap.toLowerCase());

const COLOR =
  /^(?:#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})|(?!inherit|initial|unset|revert)[a-z]+|(?:rgb|hsl)a?\([\d\s.,%/a-z+-]+\))$/i;

/** A browser also knows which names and numbers make a color. */
const isColor = (value: unknown): boolean =>
  typeof value === "string" && COLOR.test(value) && (globalThis.CSS?.supports?.("color", value) ?? true);

const isListOf = (value: unknown, accepts: (item: unknown) => boolean): boolean =>
  Array.isArray(value) && value.length > 0 && value.every(accepts);

const KINDS = /^(?:choropleth|categorical|proportional-symbol|cluster|heatmap|extrusion)$/;
const NUMBERS = /^(?:classes|opacity|maxCategories|radius|maxZoom|intensity|heightScale|m(?:in|ax)(?:Radius|Value))$/;

function acceptsSetting(name: string, value: unknown): boolean {
  if (NUMBERS.test(name)) return Number.isFinite(value);
  if (name === "breaks" || name === "values") return isListOf(value, Number.isFinite);
  if (/color$/i.test(name)) return isColor(value);
  return typeof value === "string" || (name === "palette" && isListOf(value, isColor));
}

const isSafeKey = (key: string): boolean => key !== "__proto__" && key !== "constructor" && key !== "prototype";

/**
 * Read a style that did not come from the application, such as one in a shared link. Settings without a valid value,
 * among them colors that are no colors, are left out. Null when it is not a style.
 */
export function readSharedPreset(shared: unknown): VisualizationPreset | null {
  const { categories, ...settings } = (shared ?? {}) as Readonly<Record<string, unknown>>;
  if (typeof settings.kind !== "string" || !KINDS.test(settings.kind)) return null;
  const accepted = Object.entries(settings).filter(([name, value]) => isSafeKey(name) && acceptsSetting(name, value));
  const colors = Object.entries(
    typeof categories === "object" && categories && !Array.isArray(categories) ? categories : {},
  ).filter(([key, color]) => isSafeKey(key) && isColor(color));
  return Object.fromEntries(
    colors.length ? [...accepted, ["categories", Object.fromEntries(colors)]] : accepted,
  ) as unknown as VisualizationPreset;
}

type Part = Readonly<Record<string, unknown>>;

const isScalar = (value: unknown): boolean =>
  value === null || typeof value === "string" || typeof value === "boolean" || Number.isFinite(value);

function isFilterExpr(shared: unknown): shared is FilterExpr {
  const { op, field, value, values, min, max, per, expr, exprs } = (shared ?? {}) as Part;
  if (op === "and" || op === "or") return Array.isArray(exprs) && exprs.every(isFilterExpr);
  if (op === "not") return isFilterExpr(expr);
  if (typeof field !== "string" || (per !== undefined && typeof per !== "string")) return false;
  if (op === "isNull" || op === "isNotNull") return true;
  if (op === "in") return Array.isArray(values) && values.every(isScalar);
  if (op === "between") return [min, max].every((bound) => typeof bound === "string" || Number.isFinite(bound));
  if (op === "containsText") return typeof value === "string";
  return /^(?:eq|neq|like|[gl]te?)$/.test(String(op)) && isScalar(value);
}

export interface SharedFilter {
  readonly ownerId: string;
  readonly label?: string;
  readonly expr: FilterExpr;
}

/** Read the filters of a shared link, or null when one of them is no filter. A part of them would show other rows. */
export function readSharedFilters(text: string): readonly SharedFilter[] | null {
  try {
    const shared = JSON.parse(text) as unknown;
    if (!Array.isArray(shared)) return null;
    const filters = shared.map(({ ownerId, label, expr }: Part) => ({
      ownerId,
      expr,
      ...(typeof label === "string" && { label }),
    }));
    return filters.every(({ ownerId, expr }) => typeof ownerId === "string" && isSafeKey(ownerId) && isFilterExpr(expr))
      ? (filters as SharedFilter[])
      : null;
  } catch {
    return null;
  }
}
