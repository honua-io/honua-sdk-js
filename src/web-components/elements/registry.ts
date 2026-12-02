import { HonuaAddDataElement } from "../add-data.js";
import { HonuaCoordinateConversionElement } from "../coordinate-conversion.js";
import { HonuaExplorationElement } from "../exploration-element.js";
import { HonuaFeatureEditorElement } from "../feature-editor.js";
import { HonuaFeatureInspectionElement } from "../feature-inspection.js";
import { HonuaFeatureTableRecordsElement } from "../feature-table-records-element.js";
import { HonuaIndicatorElement } from "../indicator.js";
import {
  HonuaAttributionElement,
  HonuaCompassElement,
  HonuaFullscreenElement,
  HonuaHomeElement,
  HonuaScaleBarElement,
  HonuaZoomElement,
} from "../map-chrome.js";
import { HonuaMeasurementElement } from "../measurement.js";
import { HonuaNearbyElement } from "../nearby.js";
import { HonuaSceneBookmarksElement } from "../scene-bookmarks.js";
import { HonuaSceneMeasurementElement } from "../scene-measurement.js";
import { HonuaSunStudyElement } from "../sun-study.js";
import { HonuaTimeSliderElement } from "../time-slider.js";
import {
  HonuaAttachmentsElement,
  HonuaDirectionsElement,
  HonuaFeaturePagerElement,
  HonuaScaleRangeElement,
} from "../widget-shell.js";
import { HonuaActionPanelElement } from "./action-panel.js";
import { globalDom } from "./base.js";
import { HonuaBasemapControlElement } from "./basemap-control.js";
import { HonuaBookmarksElement } from "./bookmarks.js";
import { HonuaBoxSelectElement } from "./box-select.js";
import { HonuaChartElement } from "./chart.js";
import { HonuaEditorElement } from "./editor.js";
import { HonuaFeatureTableElement } from "./feature-table.js";
import { HonuaLayerListElement } from "./layer-list.js";
import { HonuaLegendElement } from "./legend.js";
import { HonuaLocateControlElement } from "./locate-control.js";
import { HonuaMapStatusElement } from "./map-status.js";
import { HonuaMapElement } from "./map.js";
import { HonuaMeasureControlElement } from "./measure-control.js";
import { HonuaOverviewMapElement } from "./overview-map.js";
import { HonuaPrintExportElement } from "./print-export.js";
import { HonuaSearchElement } from "./search.js";
import { HonuaSketchControlElement } from "./sketch-control.js";
import { HonuaSplitMapElement } from "./split-map.js";
import { HonuaZoomSliderElement } from "./zoom-slider.js";

/**
 * Every tag this kit owns, keyed for both the blanket
 * {@link defineHonuaWebComponents} registration and per-tag
 * {@link defineHonuaWebComponent} lookups (and, transitively, the catalog id
 * → constructor resolution `../../controls/registry.js` uses for cross-kit
 * registration). Order here is the kit's auto-registration order.
 */
const WEB_COMPONENT_ELEMENTS: ReadonlyMap<string, CustomElementConstructor> = new Map<string, CustomElementConstructor>(
  [
    ["honua-map", HonuaMapElement],
    ["honua-layer-list", HonuaLayerListElement],
    ["honua-legend", HonuaLegendElement],
    ["honua-feature-table", HonuaFeatureTableElement],
    ["honua-feature-inspection", HonuaFeatureInspectionElement],
    ["honua-search", HonuaSearchElement],
    ["honua-editor", HonuaEditorElement],
    ["honua-feature-editor", HonuaFeatureEditorElement],
    ["honua-chart", HonuaChartElement],
    ["honua-basemap-control", HonuaBasemapControlElement],
    ["honua-bookmarks", HonuaBookmarksElement],
    ["honua-locate-control", HonuaLocateControlElement],
    ["honua-measure-control", HonuaMeasureControlElement],
    ["honua-measurement", HonuaMeasurementElement],
    ["honua-time-slider", HonuaTimeSliderElement],
    ["honua-sketch-control", HonuaSketchControlElement],
    ["honua-print-export", HonuaPrintExportElement],
    ["honua-map-status", HonuaMapStatusElement],
    ["honua-action-panel", HonuaActionPanelElement],
    ["honua-zoom", HonuaZoomElement],
    ["honua-home", HonuaHomeElement],
    ["honua-scale-bar", HonuaScaleBarElement],
    ["honua-compass", HonuaCompassElement],
    ["honua-fullscreen", HonuaFullscreenElement],
    ["honua-attribution", HonuaAttributionElement],
    ["honua-feature-pager", HonuaFeaturePagerElement],
    ["honua-attachments", HonuaAttachmentsElement],
    ["honua-scale-range", HonuaScaleRangeElement],
    ["honua-directions", HonuaDirectionsElement],
    ["honua-indicator", HonuaIndicatorElement],
    ["honua-nearby", HonuaNearbyElement],
    ["honua-coordinate-conversion", HonuaCoordinateConversionElement],
    ["honua-feature-table-records", HonuaFeatureTableRecordsElement],
    ["honua-add-data", HonuaAddDataElement],
    ["honua-sun-study", HonuaSunStudyElement],
    ["honua-scene-measurement", HonuaSceneMeasurementElement],
    ["honua-scene-bookmarks", HonuaSceneBookmarksElement],
    ["honua-exploration", HonuaExplorationElement],
    ["honua-overview-map", HonuaOverviewMapElement],
    ["honua-zoom-slider", HonuaZoomSliderElement],
    ["honua-box-select", HonuaBoxSelectElement],
    ["honua-split-map", HonuaSplitMapElement],
  ],
);

/** Options for {@link registerHonuaWebComponents}. */
export interface RegisterHonuaWebComponentsOptions {
  readonly registry?: CustomElementRegistry;
  readonly tags?: readonly string[];
}

/**
 * Registers every custom element this kit owns. Skips tags already defined.
 * Called automatically on import of `../index.js` (`@honua/app-platform/web-components`)
 * — NOT on import of this module, which stays side-effect-free.
 */
export function defineHonuaWebComponents(registry = globalDom.customElements): void {
  if (!registry) return;
  for (const [tagName, ctor] of WEB_COMPONENT_ELEMENTS) {
    defineIfMissing(registry, tagName, ctor);
  }
}

/**
 * Registers a single web-components tag by name (e.g. `"honua-feature-table"`).
 * Unknown tags are a no-op. Skips the registration when the tag is already
 * defined. This is the primitive the catalog-driven `registerComponent` /
 * `registerComponents` APIs in `../../controls/registry.js` call for
 * `web-components`-sourced catalog entries, so a consumer can register one
 * tag from this kit without the blanket {@link defineHonuaWebComponents} call.
 */
export function defineHonuaWebComponent(tagName: string, registry = globalDom.customElements): void {
  if (!registry) return;
  const ctor = WEB_COMPONENT_ELEMENTS.get(tagName);
  if (ctor) defineIfMissing(registry, tagName, ctor);
}

/**
 * Explicit opt-in registration helper for Honua web components. Accepts either
 * a target `CustomElementRegistry` or an options object with optional
 * `registry` and `tags` subset. Safe to call in SSR/Node environments when no
 * global `customElements` registry exists.
 */
export function registerHonuaWebComponents(options?: CustomElementRegistry | RegisterHonuaWebComponentsOptions): void {
  if (isCustomElementRegistry(options)) {
    defineHonuaWebComponents(options);
    return;
  }
  const registry = options?.registry ?? globalDom.customElements;
  if (!registry) return;
  if (!options?.tags) {
    defineHonuaWebComponents(registry);
    return;
  }
  for (const tagName of options.tags) {
    defineHonuaWebComponent(tagName, registry);
  }
}

function isCustomElementRegistry(value: unknown): value is CustomElementRegistry {
  return (
    typeof value === "object" &&
    value !== null &&
    "define" in value &&
    typeof value.define === "function" &&
    "get" in value &&
    typeof value.get === "function"
  );
}

function defineIfMissing(registry: CustomElementRegistry, tagName: string, ctor: CustomElementConstructor): void {
  if (!registry.get(tagName)) registry.define(tagName, ctor);
}
