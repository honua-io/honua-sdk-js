import { HonuaBasemapSwitcherElement } from "./basemap-switcher.js";
import { HonuaChartElement } from "./chart.js";
import {
  HonuaAlertBannerElement,
  HonuaExportElement,
  HonuaFilterBuilderElement,
  HonuaLayerListElement,
  HonuaLegendElement,
  HonuaSearchElement,
} from "./controls.js";
import { HonuaExplorationElement } from "./exploration.js";
import { HonuaIndicatorElement } from "./indicator.js";
import { HonuaFeatureInspectionElement } from "./inspection.js";
import { HonuaMapElement } from "./map.js";
import { HonuaStoryElement, HonuaStoryStepElement } from "./story.js";
import { HonuaSwipeElement } from "./swipe.js";
import { HonuaFeatureTableElement } from "./table.js";
import { HonuaTimeSliderElement } from "./time-slider.js";

export interface HonuaElementDescriptor {
  readonly tag: string;
  readonly ctor: CustomElementConstructor;
  readonly observedAttributes: readonly string[];
}

const ELEMENT_PAIRS: readonly (readonly [string, { readonly observedAttributes: readonly string[] }])[] = [
  ["honua-exploration", HonuaExplorationElement],
  ["honua-map", HonuaMapElement],
  ["honua-indicator", HonuaIndicatorElement],
  ["honua-chart", HonuaChartElement],
  ["honua-feature-table", HonuaFeatureTableElement],
  ["honua-feature-inspection", HonuaFeatureInspectionElement],
  ["honua-filter-builder", HonuaFilterBuilderElement],
  ["honua-layer-list", HonuaLayerListElement],
  ["honua-legend", HonuaLegendElement],
  ["honua-search", HonuaSearchElement],
  ["honua-export", HonuaExportElement],
  ["honua-alert-banner", HonuaAlertBannerElement],
  ["honua-time-slider", HonuaTimeSliderElement],
  ["honua-swipe", HonuaSwipeElement],
  ["honua-basemap-switcher", HonuaBasemapSwitcherElement],
  ["honua-story", HonuaStoryElement],
  ["honua-story-step", HonuaStoryStepElement],
];

export const HONUA_ELEMENTS: readonly HonuaElementDescriptor[] = ELEMENT_PAIRS.map(([tag, ctor]) => ({
  tag,
  ctor: ctor as unknown as CustomElementConstructor,
  observedAttributes: ctor.observedAttributes,
}));

export const HONUA_ELEMENT_ATTRIBUTES: Readonly<Record<string, readonly string[]>> = Object.fromEntries(
  HONUA_ELEMENTS.map((entry) => [entry.tag, entry.observedAttributes]),
);

/**
 * Idempotently registers all `@honua/ui` custom elements.
 */
export function defineHonuaElements(): readonly string[] {
  const registered: string[] = [];
  if (typeof customElements === "undefined") return registered;
  for (const { tag, ctor } of HONUA_ELEMENTS) {
    if (!customElements.get(tag)) {
      customElements.define(tag, ctor);
      registered.push(tag);
    }
  }
  return registered;
}
