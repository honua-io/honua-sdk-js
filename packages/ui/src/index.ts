/**
 * The elements, their shared `ExplorationContext` and the registry for local rows.
 * @packageDocumentation
 */

export { escapeHtml } from "@honua/sdk";
export { HONUA_THEME_CSS, ensureHonuaTheme } from "./theme.js";
export { HonuaBasemapSwitcherElement } from "./elements/basemap-switcher.js";
export { HonuaSwipeElement } from "./elements/swipe.js";
export type { SwipeCurtainTarget } from "./elements/swipe.js";
export { HonuaTimeSliderElement } from "./elements/time-slider.js";
export { HonuaStoryElement, HonuaStoryStepElement } from "./elements/story.js";
export { HonuaFeatureTableElement } from "./elements/table.js";
export { HonuaChartElement } from "./elements/chart.js";
export { HonuaIndicatorElement } from "./elements/indicator.js";
export { HonuaFeatureInspectionElement } from "./elements/inspection.js";
export {
  HonuaAlertBannerElement,
  HonuaExportElement,
  HonuaFilterBuilderElement,
  HonuaLayerListElement,
  HonuaLegendElement,
  HonuaScaleBarElement,
  HonuaSearchElement,
} from "./elements/controls.js";
export type { HonuaGeocodeResult, HonuaGeocoder, LayerAction, LayerActionsCallback } from "./elements/controls.js";
export { buildPresetFromAttributes, computeAutoBreaks, parseDeclarativeFilter } from "./cartography.js";
export { HonuaMapElement, computeSafePadding, findSafeOverlayRect } from "./elements/map.js";
export type { MapLibreLike, OverlayRect, SafeOverlayPlacement } from "./elements/map.js";
export { HonuaBaseElement } from "./elements/base.js";
export {
  ExplorationContext,
  bboxesIntersect,
  combineFilterExprs,
  createExplorationContext,
  getFeatureId,
} from "./context.js";
export type {
  ExplorationContextOptions,
  RasterBandStats,
  TablePageQuery,
  TablePageRequest,
  TablePageResult,
  WidgetAggregationKind,
  WidgetAggregationProvider,
  WidgetAggregationRequest,
  WidgetAggregationResult,
} from "./context.js";
export {
  ContextRequestEvent,
  HONUA_EXPLORATION_CONTEXT_KEY,
  getRegisteredHonuaSource,
  registerHonuaSource,
  requestExplorationContext,
  unregisterHonuaSource,
} from "./context-protocol.js";
export {
  buildFilterFromRule,
  compileInteractions,
  parseDeclarativeActionString,
  resolveEventExpression,
} from "./interactions.js";
export { BoundedPropertyCache, DEFAULT_CAPTURE_CACHE_CAPACITY } from "./lru.js";
export { DEFAULT_CAPABILITIES, DEFAULT_CATEGORY_PALETTE } from "./types.js";
export { HonuaExplorationElement } from "./elements/exploration.js";
export { HONUA_ELEMENTS, HONUA_ELEMENT_ATTRIBUTES, defineHonuaElements } from "./elements/register.js";

export type {
  AlertMessage,
  AlertSeverity,
  AttachSourceOptions,
  CameraState,
  ChartGroupDatum,
  ExplorationListenerOptions,
  ExplorationSnapshot,
  FilterClause,
  InteractionActionType,
  InteractionEventPayload,
  InteractionRule,
  LayerEntry,
  LegendItem,
  MetricResult,
  MetricStat,
  MutationOptions,
  ReadingStatus,
  RegisteredSourceInput,
  StoryState,
  SwipeState,
  MapView,
  ViewportState,
  VisibleFeaturesOptions,
} from "./types.js";
export type {
  FilterExpr,
  HonuaClient,
  HonuaSource,
  SourceCapabilities,
  SourceField,
  VisualizationPreset,
} from "@honua/sdk";
export type {
  AutoBreaksOptions,
  CompiledInteractions,
  GroupSummary,
  PresetAttributeOptions,
  StoredValue,
} from "@honua/sdk/cartography";
export type { SafeOverlayOptions, SafePaddingOptions } from "@honua/sdk/geometry";
export type { LoadMode, QueryFeature } from "@honua/sdk/query";
export type { ContextCallback } from "./context-protocol.js";
export type { CouplingSlice } from "./elements/base.js";
export type { CustomLayerFn } from "./elements/map.js";
export type {
  HonuaElementAttributeMap,
  HonuaElementAttributeName,
  HonuaElementDescriptor,
  HonuaElementTag,
  HonuaElementTagNameMap,
} from "./elements/register.js";
export type { PartHandler } from "./paint.js";

export const HONUA_UI_VERSION = "1.0.0-alpha.0"; // x-release-please-version

// Auto-define custom elements when imported in a browser / DOM environment
import { defineHonuaElements } from "./elements/register.js";
import { ensureHonuaTheme } from "./theme.js";

if (typeof customElements !== "undefined") {
  ensureHonuaTheme();
  defineHonuaElements();
}
