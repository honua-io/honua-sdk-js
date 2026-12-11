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
import { HonuaFeatureTableElement } from "./table.js";

export interface HonuaElementDescriptor {
  readonly tag: string;
  readonly ctor: CustomElementConstructor;
  readonly observedAttributes: readonly string[];
}

export const HONUA_ELEMENTS: readonly HonuaElementDescriptor[] = [
  {
    tag: "honua-exploration",
    ctor: HonuaExplorationElement as unknown as CustomElementConstructor,
    observedAttributes: HonuaExplorationElement.observedAttributes,
  },
  {
    tag: "honua-map",
    ctor: HonuaMapElement as unknown as CustomElementConstructor,
    observedAttributes: HonuaMapElement.observedAttributes,
  },
  {
    tag: "honua-indicator",
    ctor: HonuaIndicatorElement as unknown as CustomElementConstructor,
    observedAttributes: HonuaIndicatorElement.observedAttributes,
  },
  {
    tag: "honua-chart",
    ctor: HonuaChartElement as unknown as CustomElementConstructor,
    observedAttributes: HonuaChartElement.observedAttributes,
  },
  {
    tag: "honua-feature-table",
    ctor: HonuaFeatureTableElement as unknown as CustomElementConstructor,
    observedAttributes: HonuaFeatureTableElement.observedAttributes,
  },
  {
    tag: "honua-feature-inspection",
    ctor: HonuaFeatureInspectionElement as unknown as CustomElementConstructor,
    observedAttributes: HonuaFeatureInspectionElement.observedAttributes,
  },
  {
    tag: "honua-filter-builder",
    ctor: HonuaFilterBuilderElement as unknown as CustomElementConstructor,
    observedAttributes: HonuaFilterBuilderElement.observedAttributes,
  },
  {
    tag: "honua-layer-list",
    ctor: HonuaLayerListElement as unknown as CustomElementConstructor,
    observedAttributes: HonuaLayerListElement.observedAttributes,
  },
  {
    tag: "honua-legend",
    ctor: HonuaLegendElement as unknown as CustomElementConstructor,
    observedAttributes: HonuaLegendElement.observedAttributes,
  },
  {
    tag: "honua-search",
    ctor: HonuaSearchElement as unknown as CustomElementConstructor,
    observedAttributes: HonuaSearchElement.observedAttributes,
  },
  {
    tag: "honua-export",
    ctor: HonuaExportElement as unknown as CustomElementConstructor,
    observedAttributes: HonuaExportElement.observedAttributes,
  },
  {
    tag: "honua-alert-banner",
    ctor: HonuaAlertBannerElement as unknown as CustomElementConstructor,
    observedAttributes: HonuaAlertBannerElement.observedAttributes,
  },
];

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
