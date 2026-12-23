import {
  DEFAULT_CATEGORICAL_PALETTE,
  DEFAULT_CHOROPLETH_PALETTE,
  DEFAULT_HEATMAP_PALETTE,
  DEFAULT_NULL_COLOR,
  DEFAULT_NULL_COLOR_DARK,
  DEFAULT_OTHER_COLOR,
  type GroupedCategoryResult,
  HONUA_PALETTES,
  type HonuaPaletteName,
  MAX_QUALITATIVE_CATEGORIES,
  MUTED_BASEMAP_PALETTES,
  buildBlankBasemapStyle,
  buildPresetFromAttributes,
  computeAutoBreaks,
  computeNumericMinMax,
  extractNumericValue,
  groupCategoriesWithOverflow,
  isCategoricalField,
  isDivergingPalette,
  isExtrusionCategorical,
  openRing,
  parseCsvNumbers,
  parseDeclarativeFilter,
  resolveBasemapStyleSpec,
  resolveChoroplethBreaks,
  resolveChoroplethColor,
  resolveMutedBasemapPalette,
  resolveNullColor,
  resolvePalette,
  resolveProportionalRadius,
  resolveThreeStops,
  samplePalette,
} from "@honua/sdk/cartography";
import { bboxFromCenterZoom, clipFeaturesByLng } from "@honua/sdk/geometry";
import type { LoadMode } from "@honua/sdk/query";

export {
  DEFAULT_CHOROPLETH_PALETTE,
  DEFAULT_HEATMAP_PALETTE,
  DEFAULT_NULL_COLOR,
  DEFAULT_NULL_COLOR_DARK,
  DEFAULT_OTHER_COLOR,
  MAX_QUALITATIVE_CATEGORIES,
  bboxFromCenterZoom,
  buildBlankBasemapStyle,
  buildPresetFromAttributes,
  clipFeaturesByLng,
  computeAutoBreaks,
  computeNumericMinMax,
  extractNumericValue,
  groupCategoriesWithOverflow,
  isCategoricalField,
  isDivergingPalette,
  isExtrusionCategorical,
  openRing,
  parseCsvNumbers,
  parseDeclarativeFilter,
  resolveBasemapStyleSpec,
  resolveChoroplethBreaks,
  resolveChoroplethColor,
  resolveNullColor,
  resolveProportionalRadius,
  resolveThreeStops,
};
export type { GroupedCategoryResult };

export const UI_PALETTES = HONUA_PALETTES;
export type UiPaletteName = HonuaPaletteName;
export const DEFAULT_QUALITATIVE_PALETTE: readonly string[] = DEFAULT_CATEGORICAL_PALETTE;
export const BASEMAP_PALETTES = MUTED_BASEMAP_PALETTES;
export const resolveBasemapPalette = resolveMutedBasemapPalette;
export const resolveUiPalette = resolvePalette;
export const sampleUiPalette = samplePalette;

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

const LOAD_MODES: readonly LoadMode[] = ["page", "viewport", "all"];

/** The `load` attribute. Anything else than a known mode leaves the choice to the size of the Layer. */
export const parseLoadMode = (value: string | null): LoadMode | undefined =>
  LOAD_MODES.find((mode) => mode === value?.trim());

export function isTruthyAttr(el: Element, name: string): boolean {
  if (!el.hasAttribute(name)) return false;
  const val = el.getAttribute(name);
  return val !== "false" && val !== "0";
}
