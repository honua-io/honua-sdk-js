import { HonuaBasemapSwitcherElement } from "./basemap-switcher.js";
import { HonuaChartElement } from "./chart.js";
import {
  HonuaAlertBannerElement,
  HonuaExportElement,
  HonuaFilterBuilderElement,
  HonuaLayerListElement,
  HonuaLegendElement,
  HonuaScaleBarElement,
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
  ["exploration", HonuaExplorationElement],
  ["map", HonuaMapElement],
  ["indicator", HonuaIndicatorElement],
  ["chart", HonuaChartElement],
  ["feature-table", HonuaFeatureTableElement],
  ["feature-inspection", HonuaFeatureInspectionElement],
  ["filter-builder", HonuaFilterBuilderElement],
  ["layer-list", HonuaLayerListElement],
  ["legend", HonuaLegendElement],
  ["search", HonuaSearchElement],
  ["export", HonuaExportElement],
  ["alert-banner", HonuaAlertBannerElement],
  ["time-slider", HonuaTimeSliderElement],
  ["swipe", HonuaSwipeElement],
  ["basemap-switcher", HonuaBasemapSwitcherElement],
  ["story", HonuaStoryElement],
  ["story-step", HonuaStoryStepElement],
  ["scale-bar", HonuaScaleBarElement],
];

export const HONUA_ELEMENTS: readonly HonuaElementDescriptor[] = ELEMENT_PAIRS.map(([t, ctor]) => ({
  tag: `honua-${t}`,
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
