import type { FilterExpr } from "@honua/sdk";
import type { Feature } from "geojson";
import { createContext, createElement, useCallback, useContext, useMemo, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import type { ExplorationContext } from "../context.js";
import type { ExplorationSnapshot, FilterClause, MetricResult, MetricStat, MutationOptions } from "../types.js";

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
  readonly feature: Feature | null;
  readonly featureId: string | null;
  readonly hoveredFeature: Feature | null;
  readonly drawerOpen: boolean;
  readonly select: (feature: Feature | null, options?: MutationOptions & { readonly openDrawer?: boolean }) => void;
  readonly clear: () => void;
  readonly openDrawer: (feature?: Feature | null) => void;
  readonly closeDrawer: () => void;
}

export function useSelection(explicit?: ExplorationContext): UseSelectionResult {
  const [snapshot, ctx] = useExploration(explicit);

  const select = useCallback(
    (feature: Feature | null, options?: MutationOptions & { readonly openDrawer?: boolean }) => {
      ctx.selectFeature(feature, options);
    },
    [ctx],
  );

  const clear = useCallback(() => {
    ctx.selectFeature(null, { openDrawer: false });
  }, [ctx]);

  const openDrawer = useCallback(
    (feature?: Feature | null) => {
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
      clearFilters,
      setSearch,
    }),
    [snapshot.filterClauses, snapshot.combinedFilter, snapshot.searchText, setFilter, clearFilters, setSearch],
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
