/**
 * React hooks for the shared state, and JSX types for the elements.
 * @packageDocumentation
 */

import type { FilterExpr, VisualizationPreset } from "@honua/sdk";
import type { LoadMode, QueryFeature } from "@honua/sdk/query";
import { createContext, createElement, useCallback, useContext, useMemo, useSyncExternalStore } from "react";
import type { DetailedHTMLProps, HTMLAttributes, ReactNode } from "react";
import type { ExplorationContext } from "../context.js";
import type { HonuaEditorElement } from "../editor.js";
import type { HonuaBasemapSwitcherElement } from "../elements/basemap-switcher.js";
import type { HonuaChartElement } from "../elements/chart.js";
import type {
  HonuaAlertBannerElement,
  HonuaExportElement,
  HonuaFilterBuilderElement,
  HonuaLayerListElement,
  HonuaLegendElement,
  HonuaScaleBarElement,
  HonuaSearchElement,
} from "../elements/controls.js";
import type { HonuaExplorationElement } from "../elements/exploration.js";
import type { HonuaIndicatorElement } from "../elements/indicator.js";
import type { HonuaFeatureInspectionElement } from "../elements/inspection.js";
import type { HonuaMapElement } from "../elements/map.js";
import type { HonuaStoryElement, HonuaStoryStepElement } from "../elements/story.js";
import type { HonuaSwipeElement } from "../elements/swipe.js";
import type { HonuaFeatureTableElement } from "../elements/table.js";
import type { HonuaTimeSliderElement } from "../elements/time-slider.js";
import type {
  ExplorationSnapshot,
  FilterClause,
  MetricResult,
  MetricStat,
  MutationOptions,
  RegisteredSourceInput,
} from "../types.js";

const ExplorationReactContext = createContext<ExplorationContext | null>(null);

export interface ExplorationProviderProps {
  readonly context: ExplorationContext;
  readonly children?: ReactNode;
}

/**
 * Provides ONE `ExplorationContext` to React descendants — zero duplicate selection or filter stores.
 */
export function ExplorationProvider(props: ExplorationProviderProps) {
  return createElement(ExplorationReactContext.Provider, { value: props.context }, props.children);
}

function resolveContext(explicit?: ExplorationContext): ExplorationContext {
  const fromReact = useContext(ExplorationReactContext);
  const resolved = explicit ?? fromReact;
  if (!resolved) {
    throw new Error(
      "No ExplorationContext found. Wrap your tree in <ExplorationProvider context={ctx}> or pass ctx directly.",
    );
  }
  return resolved;
}

/**
 * Subscribe to the shared `ExplorationContext` snapshot via `useSyncExternalStore`.
 */
export function useExploration(explicit?: ExplorationContext): readonly [ExplorationSnapshot, ExplorationContext] {
  const ctx = resolveContext(explicit);
  const snapshot = useSyncExternalStore(ctx.subscribe, ctx.getSnapshot, ctx.getSnapshot);
  return [snapshot, ctx] as const;
}

export interface UseSelectionResult {
  readonly feature: QueryFeature | null;
  readonly featureId: string | null;
  readonly hoveredFeature: QueryFeature | null;
  readonly drawerOpen: boolean;
  readonly select: (
    feature: QueryFeature | null,
    options?: MutationOptions & { readonly openDrawer?: boolean },
  ) => void;
  readonly clear: () => void;
  readonly openDrawer: (feature?: QueryFeature | null) => void;
  readonly closeDrawer: () => void;
}

export function useSelection(explicit?: ExplorationContext): UseSelectionResult {
  const [snapshot, ctx] = useExploration(explicit);

  const select = useCallback(
    (feature: QueryFeature | null, options?: MutationOptions & { readonly openDrawer?: boolean }) => {
      ctx.selectFeature(feature, options);
    },
    [ctx],
  );

  const clear = useCallback(() => {
    ctx.selectFeature(null, { openDrawer: false });
  }, [ctx]);

  const openDrawer = useCallback(
    (feature?: QueryFeature | null) => {
      ctx.openDrawer(feature);
    },
    [ctx],
  );

  const closeDrawer = useCallback(() => {
    ctx.closeDrawer();
  }, [ctx]);

  return useMemo(
    () => ({
      feature: snapshot.selectedFeature,
      featureId: snapshot.selectedFeatureId,
      hoveredFeature: snapshot.hoveredFeature,
      drawerOpen: snapshot.drawerOpen,
      select,
      clear,
      openDrawer,
      closeDrawer,
    }),
    [
      snapshot.selectedFeature,
      snapshot.selectedFeatureId,
      snapshot.hoveredFeature,
      snapshot.drawerOpen,
      select,
      clear,
      openDrawer,
      closeDrawer,
    ],
  );
}

export interface UseFiltersResult {
  readonly clauses: Readonly<Record<string, FilterClause>>;
  readonly combinedFilter: FilterExpr | null;
  readonly searchText: string;
  readonly setFilter: (ownerId: string, expr: FilterExpr | null, options?: MutationOptions) => void;
  readonly clearFilter: (ownerId: string, options?: MutationOptions) => void;
  readonly clearFilters: (options?: { readonly keepBase?: boolean }) => void;
  readonly setSearch: (text: string) => void;
}

export function useFilters(explicit?: ExplorationContext): UseFiltersResult {
  const [snapshot, ctx] = useExploration(explicit);

  const setFilter = useCallback(
    (ownerId: string, expr: FilterExpr | null, options?: MutationOptions) => {
      ctx.setFilter(ownerId, expr, options);
    },
    [ctx],
  );

  const clearFilter = useCallback(
    (ownerId: string, options?: MutationOptions) => {
      ctx.clearFilter(ownerId, options);
    },
    [ctx],
  );

  const clearFilters = useCallback(
    (options?: { readonly keepBase?: boolean }) => {
      ctx.clearFilters(options);
    },
    [ctx],
  );

  const setSearch = useCallback(
    (text: string) => {
      ctx.setSearch(text);
    },
    [ctx],
  );

  return useMemo(
    () => ({
      clauses: snapshot.filterClauses,
      combinedFilter: snapshot.combinedFilter,
      searchText: snapshot.searchText,
      setFilter,
      clearFilter,
      clearFilters,
      setSearch,
    }),
    [
      snapshot.filterClauses,
      snapshot.combinedFilter,
      snapshot.searchText,
      setFilter,
      clearFilter,
      clearFilters,
      setSearch,
    ],
  );
}

export function useMetric(
  stat: MetricStat,
  field?: string,
  explicit?: ExplorationContext,
  options?: { readonly followExtent?: boolean },
): MetricResult {
  const [snapshot, ctx] = useExploration(explicit);
  const followExtent = options?.followExtent;
  return useMemo(() => {
    void snapshot.version;
    return ctx.computeMetric(stat, field, { followExtent });
  }, [ctx, stat, field, followExtent, snapshot.version]);
}

type BoolAttr = boolean | string;
type NumAttr = number | string;

type HonuaElementBaseProps<T extends HTMLElement, P = object> = DetailedHTMLProps<HTMLAttributes<T>, T> & {
  class?: string;
  slot?: string;
} & P;

interface HonuaCouplingProps {
  follow?: string;
  publish?: string;
  isolated?: BoolAttr;
  source?: string;
  for?: string;
  exploration?: string;
  map?: string;
  context?: ExplorationContext | null;
  "visibility-toggle"?: BoolAttr;
  menu?: BoolAttr;
}

export interface HonuaIntrinsicElements {
  "honua-exploration": HonuaElementBaseProps<
    HonuaExplorationElement,
    {
      endpoint?: string;
      source?: string | RegisteredSourceInput | null;
      layout?: "grid" | "split" | "stack" | "canvas" | "workbench" | string;
      surface?: "solid" | "glass" | "editorial" | string;
      presentation?: BoolAttr;
      theme?: "light" | "dark" | string;
      "color-field"?: string;
      load?: LoadMode;
      "sync-url"?: BoolAttr;
      "drawer-toggle"?: BoolAttr;
      "visibility-toggle"?: BoolAttr;
      "share-toggle"?: BoolAttr;
      "widget-controls"?: BoolAttr | string;
    }
  >;
  "honua-map": HonuaElementBaseProps<
    HonuaMapElement,
    HonuaCouplingProps & {
      center?: string;
      zoom?: NumAttr;
      pitch?: NumAttr;
      bearing?: NumAttr;
      basemap?: string;
      load?: LoadMode;
      projection?: "mercator" | "globe" | string;
      terrain?: BoolAttr;
      "terrain-exaggeration"?: NumAttr;
      sky?: BoolAttr;
      "basemap-switcher"?: BoolAttr;
      preset?: string;
      field?: string;
      "normalize-by"?: string;
      breaks?: string;
      classification?: string;
      unit?: string;
      palette?: string;
      "scale-unit"?: "metric" | "imperial" | "nautical" | string;
      "draw-mode"?: "off" | "polygon" | "line" | "both" | BoolAttr;
      "filter-mode"?: "dim" | "hide" | string;
      "popup-fields"?: string;
      "popup-title"?: string;
      tooltip?: string;
      "color-field"?: string;
      "on-select"?: string;
      visualization?: VisualizationPreset | null;
    }
  >;
  "honua-indicator": HonuaElementBaseProps<
    HonuaIndicatorElement,
    HonuaCouplingProps & {
      stat?: MetricStat | string;
      field?: string;
      where?: string;
      label?: string;
      format?: string;
      decimals?: NumAttr;
      unit?: string;
      prefix?: string;
      suffix?: string;
      "delta-label"?: string;
      "follow-extent"?: BoolAttr;
      "source-mode"?: "vector" | "raster" | string;
    }
  >;
  "honua-chart": HonuaElementBaseProps<
    HonuaChartElement,
    HonuaCouplingProps & {
      type?: "bar" | "histogram" | "scatter" | "range" | "timeseries" | string;
      bins?: NumAttr;
      "x-field"?: string;
      "y-field"?: string;
      "group-by"?: string;
      stat?: MetricStat | string;
      metric?: MetricStat | string;
      "value-field"?: string;
      field?: string;
      label?: string;
      "cross-filter"?: BoolAttr;
      "follow-extent"?: BoolAttr;
      "source-mode"?: "vector" | "raster" | string;
      format?: string;
      "on-select"?: string;
    }
  >;
  "honua-feature-table": HonuaElementBaseProps<
    HonuaFeatureTableElement,
    HonuaCouplingProps & {
      fields?: string;
      sortable?: BoolAttr;
      "sort-by"?: string;
      "sort-dir"?: "asc" | "desc" | string;
      filterable?: BoolAttr;
      "follow-extent"?: BoolAttr;
      "zoom-on-select"?: BoolAttr;
      "page-size"?: NumAttr;
      virtual?: BoolAttr;
      "row-height"?: NumAttr;
      label?: string;
    }
  >;
  "honua-feature-inspection": HonuaElementBaseProps<
    HonuaFeatureInspectionElement,
    HonuaCouplingProps & {
      title?: string;
      fields?: string;
      "empty-label"?: string;
    }
  >;
  "honua-filter-builder": HonuaElementBaseProps<
    HonuaFilterBuilderElement,
    HonuaCouplingProps & {
      fields?: string;
      label?: string;
    }
  >;
  "honua-layer-list": HonuaElementBaseProps<
    HonuaLayerListElement,
    HonuaCouplingProps & {
      label?: string;
      "allow-reorder"?: BoolAttr;
      "show-opacity"?: BoolAttr;
      searchable?: BoolAttr;
    }
  >;
  "honua-legend": HonuaElementBaseProps<
    HonuaLegendElement,
    HonuaCouplingProps & {
      title?: string;
      field?: string;
      unit?: string;
      interactive?: BoolAttr;
      "follow-extent"?: BoolAttr;
    }
  >;
  "honua-search": HonuaElementBaseProps<
    HonuaSearchElement,
    HonuaCouplingProps & {
      fields?: string;
      placeholder?: string;
    }
  >;
  "honua-export": HonuaElementBaseProps<
    HonuaExportElement,
    HonuaCouplingProps & {
      format?: "csv" | "geojson" | "png" | "style" | string;
      formats?: string;
      fields?: string;
      label?: string;
      title?: string;
      filename?: string;
      "follow-extent"?: BoolAttr;
    }
  >;
  "honua-alert-banner": HonuaElementBaseProps<
    HonuaAlertBannerElement,
    HonuaCouplingProps & {
      "max-items"?: NumAttr;
      "show-nominal"?: BoolAttr;
      "nominal-label"?: string;
      "allow-acknowledge"?: BoolAttr;
    }
  >;
  "honua-time-slider": HonuaElementBaseProps<
    HonuaTimeSliderElement,
    HonuaCouplingProps & {
      field?: string;
      step?: NumAttr;
      min?: NumAttr;
      max?: NumAttr;
      mode?: string;
      interval?: NumAttr;
      speeds?: string;
      autoplay?: BoolAttr;
      label?: string;
    }
  >;
  "honua-swipe": HonuaElementBaseProps<
    HonuaSwipeElement,
    HonuaCouplingProps & {
      before?: string;
      after?: string;
      "left-layer"?: string;
      "right-layer"?: string;
      "before-label"?: string;
      "after-label"?: string;
      position?: NumAttr;
      active?: BoolAttr;
      label?: string;
    }
  >;
  "honua-basemap-switcher": HonuaElementBaseProps<
    HonuaBasemapSwitcherElement,
    HonuaCouplingProps & {
      presets?: string;
      value?: string;
      label?: string;
      position?: string;
      compact?: BoolAttr;
      variant?: string;
    }
  >;
  "honua-story": HonuaElementBaseProps<
    HonuaStoryElement,
    HonuaCouplingProps & {
      active?: NumAttr;
      mode?: string;
      label?: string;
    }
  >;
  "honua-story-step": HonuaElementBaseProps<
    HonuaStoryStepElement,
    {
      title?: string;
      subtitle?: string;
      center?: string;
      zoom?: NumAttr;
      pitch?: NumAttr;
      bearing?: NumAttr;
      bounds?: string;
      preset?: string;
      field?: string;
      breaks?: string;
      palette?: string;
      filter?: string;
      layers?: string;
      highlight?: string;
      basemap?: string;
      "swipe-before"?: string;
      "swipe-after"?: string;
      active?: BoolAttr;
    }
  >;
  "honua-scale-bar": HonuaElementBaseProps<
    HonuaScaleBarElement,
    {
      unit?: "metric" | "imperial" | "nautical" | string;
      position?: string;
      "max-width"?: NumAttr;
    }
  >;
  "honua-editor": HonuaElementBaseProps<
    HonuaEditorElement,
    HonuaCouplingProps & {
      label?: string;
      "read-only"?: BoolAttr;
    }
  >;
}

declare module "react" {
  namespace JSX {
    interface IntrinsicElements extends HonuaIntrinsicElements {}
  }
}
