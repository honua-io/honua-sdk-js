import { MUTED_BASEMAP_PALETTES } from "../style.js";
import type { VisualizationPreset } from "../types.js";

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

/**
 * Read a style that did not come from the application, such as one in a shared link. Settings without a valid value,
 * among them colors that are no colors, are left out. Null when it is not a style.
 */
export function readSharedPreset(shared: unknown): VisualizationPreset | null {
  const { categories, ...settings } = (shared ?? {}) as Readonly<Record<string, unknown>>;
  if (typeof settings.kind !== "string" || !KINDS.test(settings.kind)) return null;
  const accepted = Object.entries(settings).filter(([name, value]) => acceptsSetting(name, value));
  const colors = Object.entries(categories ?? {}).filter(([, color]) => isColor(color));
  return Object.fromEntries(
    colors.length ? [...accepted, ["categories", Object.fromEntries(colors)]] : accepted,
  ) as unknown as VisualizationPreset;
}
