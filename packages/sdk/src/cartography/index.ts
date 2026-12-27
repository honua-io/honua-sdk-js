/**
 * Palettes, class breaks, basemaps, and legend and chart models.
 * @packageDocumentation
 */

export {
  DEFAULT_TERRAIN_DEM_URL,
  buildSkySpec,
  buildTerrainDemSource,
  buildTerrainHillshadeLayer,
  resolveBasemapStyle,
} from "../style-basemap.js";
export type { ResolveBasemapOptions } from "../style-basemap.js";
export { buildVisualizationPreset } from "../style-presets.js";
export {
  DEFAULT_CATEGORICAL_PALETTE,
  DEFAULT_CHOROPLETH_PALETTE,
  DEFAULT_HEATMAP_PALETTE,
  DEFAULT_NULL_COLOR,
  DEFAULT_NULL_COLOR_DARK,
  DEFAULT_OTHER_COLOR,
  HONUA_PALETTES,
  MAX_QUALITATIVE_CATEGORIES,
  MUTED_BASEMAP_PALETTES,
  classifyBreaks,
  computeAreaScaledRadius,
  resolveMutedBasemapPalette,
  resolvePalette,
  resolveThreeStops,
  samplePalette,
  clusterSourceOptions,
  unusedColors,
} from "../style.js";
export type { HonuaPaletteName, MutedBasemapPalette } from "../style.js";
export { DRAWN_ID, drawnIdOf } from "../drawn-feature.js";
export { workerAddress } from "../map-worker.js";
export {
  buildBlankBasemapStyle,
  computeAutoBreaks,
  computeNumericMinMax,
  extractNumericValue,
  fitPresetToRows,
  groupCategoriesWithOverflow,
  isCategoricalField,
  isDivergingPalette,
  isExtrusionCategorical,
  openRing,
  parseCsvNumbers,
  resolveBasemapStyleSpec,
  resolveChoroplethBreaks,
  resolveChoroplethColor,
  resolveFeatureCategoryMap,
  resolveFeatureFillColor,
  resolveFeatureSymbolRadius,
  resolveNullColor,
  resolveProportionalRadius,
} from "./color.js";
export type {
  AutoBreaksOptions,
  CategoryCount,
  MapTheme,
  FeatureFillColorOptions,
  GroupCategoriesOptions,
  GroupedCategoryResult,
} from "./color.js";
export { buildPresetFromAttributes, parseDeclarativeFilter } from "./filter-preset.js";
export type { PresetAttributeOptions } from "./filter-preset.js";
export { type SharedFilter, isBuiltInBasemap, readSharedFilters, readSharedPreset } from "./shared-link.js";
export { buildPrimaryLayerSpecs, findFirstLabelLayerId } from "./layers.js";
export { buildLegendModel, legendCategoryField } from "./legend-model.js";
export type { LegendInteractiveItem, LegendModel, LegendModelInput, LegendModelOptions } from "./legend-model.js";
export {
  choosesStoredValues,
  groupByStoredValue,
  isUnknownGroup,
  largestFirst,
  storedValueFilter,
  summarizeGroups,
} from "./stored-values.js";
export type { GroupSummary, GroupSummaryRequest, StoredValue, StoredValueGroup } from "./stored-values.js";
export { buildNumericBinsModel, buildScatterModel, parseRangeFilterExpr } from "./chart-models.js";
export type {
  NumericBinModelItem,
  NumericBinsModel,
  NumericBinsOptions,
  ScatterModel,
  ScatterModelOptions,
  ScatterPointItem,
} from "./chart-models.js";
export {
  aggregateMetric,
  exportFeaturesCsv,
  filterFeaturesBySearch,
  formatCellValue,
  formatLabel,
  formatMetricValue,
  formatTick,
  interpolateFeatureTemplate,
  parseCsvList,
} from "./format.js";
export { inferFields } from "../infer-fields.js";
export { fieldsOnServer, searchFilter, typedNumber } from "../text-search.js";
export type { MetricFormatOptions } from "./format.js";
export {
  buildTocSections,
  clampLayerOpacity,
  computeLayerFeaturesBBox,
  renderTocBodyHtml,
  reorderLayerList,
} from "./toc.js";
export type {
  TocGroupSection,
  TocIcons,
  TocLayerInput,
  TocLayerItem,
  TocLegendItem,
  TocRenderOptions,
} from "./toc.js";
export {
  applyMapCameraState,
  applyPrimaryLayerOpacity,
  buildOverlayLayerSpecs,
  geometryForPreset,
  resolveOverlayPaintOpacity,
  syncOverlayAndPrimaryOrder,
} from "./layer-sync.js";
export type {
  MapCameraInput,
  MapCameraPadding,
  MapCameraTarget,
  MapLayerOrderTarget,
  MapLayerPaintTarget,
} from "./layer-sync.js";
export {
  buildFilterFromRule,
  compileInteractions,
  filterOfRule,
  parseDeclarativeActionString,
  resolveEventExpression,
} from "./interactions.js";
export type {
  AlertSeverity,
  CompiledInteractions,
  InteractionActionType,
  InteractionEventPayload,
  InteractionRule,
} from "./interactions.js";
export { BoundedPropertyCache, DEFAULT_CAPTURE_CACHE_CAPACITY } from "./lru.js";
export { buildMapServiceRasterSource, buildWmtsRasterSource } from "./raster-source.js";
export type {
  MapLibreRasterSourceSpec,
  MapServiceRasterOptions,
  RasterLayerSpec,
  WmtsRasterOptions,
} from "./raster-source.js";
