// @honua/ui — ONE Unified Composable Web Component Kit + ONE ExplorationContext (<45 KB gz)

export { buildPresetFromAttributes, computeAutoBreaks, parseDeclarativeFilter } from "./carto.js";
export {
  ExplorationContext,
  bboxesIntersect,
  combineFilterExprs,
  createExplorationContext,
  getFeatureId,
} from "./context.js";
export {
  ContextRequestEvent,
  HONUA_EXPLORATION_CONTEXT_KEY,
  getRegisteredHonuaSource,
  registerHonuaSource,
  requestExplorationContext,
  unregisterHonuaSource,
} from "./context-protocol.js";
export { HonuaBaseElement } from "./elements/base.js";
export { HonuaBasemapSwitcherElement } from "./elements/basemap-switcher.js";
export { HonuaChartElement } from "./elements/chart.js";
export {
  HonuaAlertBannerElement,
  HonuaExportElement,
  HonuaFilterBuilderElement,
  HonuaLayerListElement,
  HonuaLegendElement,
  HonuaScaleBarElement,
  HonuaSearchElement,
} from "./elements/controls.js";
export { HonuaExplorationElement } from "./elements/exploration.js";
export { HonuaIndicatorElement } from "./elements/indicator.js";
export { HonuaFeatureInspectionElement } from "./elements/inspection.js";
export { HonuaMapElement } from "./elements/map.js";
export { HONUA_ELEMENTS, HONUA_ELEMENT_ATTRIBUTES, defineHonuaElements } from "./elements/register.js";
export { HonuaStoryElement, HonuaStoryStepElement } from "./elements/story.js";
export { HonuaSwipeElement } from "./elements/swipe.js";
export { HonuaFeatureTableElement } from "./elements/table.js";
export { HonuaTimeSliderElement } from "./elements/time-slider.js";
export {
  buildFilterFromRule,
  compileInteractions,
  parseDeclarativeActionString,
  resolveEventExpression,
} from "./interactions.js";
export { BoundedPropertyCache, DEFAULT_CAPTURE_CACHE_CAPACITY } from "./lru.js";
export { HONUA_THEME_CSS, ensureHonuaTheme } from "./theme.js";
export { DEFAULT_CAPABILITIES, DEFAULT_CATEGORY_PALETTE } from "./types.js";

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
  RegisteredSourceInput,
  StoryState,
  SwipeState,
  ViewportState,
  VisibleFeaturesOptions,
} from "./types.js";

export const HONUA_UI_VERSION = "1.0.0-alpha.0";

// Auto-define custom elements when imported in a browser / DOM environment
import { defineHonuaElements } from "./elements/register.js";
import { ensureHonuaTheme } from "./theme.js";

if (typeof customElements !== "undefined") {
  ensureHonuaTheme();
  defineHonuaElements();
}
