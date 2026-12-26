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

const ELEMENT_REGISTRY = {
  exploration: HonuaExplorationElement,
  map: HonuaMapElement,
  indicator: HonuaIndicatorElement,
  chart: HonuaChartElement,
  "feature-table": HonuaFeatureTableElement,
  "feature-inspection": HonuaFeatureInspectionElement,
  "filter-builder": HonuaFilterBuilderElement,
  "layer-list": HonuaLayerListElement,
  legend: HonuaLegendElement,
  search: HonuaSearchElement,
  export: HonuaExportElement,
  "alert-banner": HonuaAlertBannerElement,
  "time-slider": HonuaTimeSliderElement,
  swipe: HonuaSwipeElement,
  "basemap-switcher": HonuaBasemapSwitcherElement,
  story: HonuaStoryElement,
  "story-step": HonuaStoryStepElement,
  "scale-bar": HonuaScaleBarElement,
} as const;

type ElementRegistry = typeof ELEMENT_REGISTRY;

export type HonuaElementTagNameMap = {
  [K in keyof ElementRegistry as `honua-${K}`]: InstanceType<ElementRegistry[K]>;
};

export type HonuaElementTag = keyof HonuaElementTagNameMap;

export type HonuaElementAttributeMap = {
  [K in keyof ElementRegistry as `honua-${K}`]: ElementRegistry[K]["observedAttributes"];
};

export type HonuaElementAttributeName<K extends HonuaElementTag> = HonuaElementAttributeMap[K][number];

export const HONUA_ELEMENTS: readonly HonuaElementDescriptor[] = Object.entries(ELEMENT_REGISTRY).map(
  ([name, ctor]) => ({
    tag: `honua-${name}`,
    ctor: ctor as unknown as CustomElementConstructor,
    observedAttributes: ctor.observedAttributes,
  }),
);

export const HONUA_ELEMENT_ATTRIBUTES = Object.fromEntries(
  HONUA_ELEMENTS.map((entry) => [entry.tag, entry.observedAttributes]),
) as unknown as HonuaElementAttributeMap;

declare global {
  interface HTMLElementTagNameMap extends HonuaElementTagNameMap {}
}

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
