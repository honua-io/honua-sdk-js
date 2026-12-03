/**
 * The two bindings every map-bound control shares through its map: the web
 * component controller's selection and viewport kept in step with an
 * exploration context, and the context's filters applied to named map layers.
 *
 * @module
 */

import { type HonuaBbox, bboxFromExtent, extentFromBbox } from "../core/extent-bbox.js";
import { isSourceQualifiedSelectionTarget, sourceFeatureSelectionTarget } from "../exploration/selection.js";
import type { LinkedViewQueryProjection } from "../exploration/selectors.js";
import type { ExplorationViewController, FeatureSelectionTarget } from "../exploration/types.js";
import {
  type FilterClause,
  compileRuntimeStyleFilter,
  describeRuntimeStyleFilterGaps,
} from "../filter-registry/index.js";
import { type MapLayerFilterTarget, syncMapLayerFilterToExploration } from "../interactions/exploration-bindings.js";
import { explorationClauseToFilterClause } from "./feature-table-engine.js";
import type { HonuaSelectionState, HonuaSelectionTarget, HonuaWebComponentController } from "./types.js";

/** Listen for one custom event's detail; returns the removal. */
export function listenForDetail<D>(target: EventTarget, type: string, handler: (detail: D) => void): () => void {
  const listener = (event: Event): void => handler((event as CustomEvent<D>).detail);
  target.addEventListener(type, listener);
  return () => target.removeEventListener(type, listener);
}

function selectionTargetKey(target: HonuaSelectionTarget): string {
  return [target.sourceId ?? "", target.sourceLayer ?? "", String(target.featureId)].join("\u0000");
}

function selectionTargetsOf(selection: HonuaSelectionState | undefined): readonly HonuaSelectionTarget[] {
  if (selection?.targets && selection.targets.length > 0) return selection.targets;
  if (selection?.featureId === undefined) return [];
  return [
    {
      ...(selection.sourceId !== undefined ? { sourceId: selection.sourceId } : {}),
      ...(selection.sourceLayer !== undefined ? { sourceLayer: selection.sourceLayer } : {}),
      featureId: selection.featureId,
    },
  ];
}

function selectionKey(selection: HonuaSelectionState | undefined): string {
  const targets = selectionTargetsOf(selection);
  if (targets.length === 0) return "";
  return targets.map(selectionTargetKey).join("\u0001");
}

function bboxKey(bbox: HonuaBbox | undefined): string {
  return bbox ? bbox.join(",") : "";
}

function toExplorationTarget(target: HonuaSelectionTarget): FeatureSelectionTarget {
  if (target.sourceId === undefined) return target.featureId;
  const layer = target.sourceLayer ? { sourceLayer: target.sourceLayer } : {};
  return sourceFeatureSelectionTarget(target.sourceId, target.featureId, layer);
}

function publishSelection(view: ExplorationViewController, selection: HonuaSelectionState | undefined): void {
  const targets = selectionTargetsOf(selection);
  if (targets.length === 0) view.deselect();
  else view.select(targets.map(toExplorationTarget), { replace: true });
}

function fromExplorationTarget(target: FeatureSelectionTarget): HonuaSelectionTarget {
  if (isSourceQualifiedSelectionTarget(target)) {
    return {
      sourceId: target.sourceId,
      featureId: target.id,
      ...(target.sourceLayer ? { sourceLayer: target.sourceLayer } : {}),
    };
  }
  return { featureId: target };
}

function applySelection(controller: HonuaWebComponentController, targets: ReadonlyArray<FeatureSelectionTarget>): void {
  if (targets.length === 0) {
    controller.clearSelection();
    return;
  }
  const normalized = targets.map(fromExplorationTarget);
  const first = normalized[0];
  controller.selectFeature({
    ...(first.sourceId !== undefined ? { sourceId: first.sourceId } : {}),
    ...(first.sourceLayer !== undefined ? { sourceLayer: first.sourceLayer } : {}),
    featureId: first.featureId,
    targets: normalized,
  });
}

/** Bring a controller joining a populated context up to its selection and extent. */
function applyContextState(controller: HonuaWebComponentController, view: ExplorationViewController): void {
  const { selection, extent } = view.state;
  if (selection.length > 0) applySelection(controller, selection);
  if (extent) controller.setViewport({ bbox: bboxFromExtent(extent) });
}

/**
 * Keep a controller's selection and viewport in step with an exploration view
 * in both directions. Every control sharing the controller follows along. A
 * controller joining a context that already has a selection or extent takes it.
 */
export function linkControllerToExploration(
  controller: HonuaWebComponentController,
  view: ExplorationViewController,
): () => void {
  let applying = true;
  applyContextState(controller, view);
  let lastSelection = selectionKey(controller.getState().selection);
  let lastBbox = bboxKey(controller.getState().viewport.bbox);
  applying = false;
  const subscription = controller.subscribe((state) => {
    if (applying) return;
    const selection = selectionKey(state.selection);
    if (selection !== lastSelection) publishSelection(view, state.selection);
    const bbox = state.viewport.bbox;
    if (bboxKey(bbox) !== lastBbox) view.setExtent(bbox ? extentFromBbox(bbox) : undefined);
    lastSelection = selection;
    lastBbox = bboxKey(bbox);
  });
  const unsubscribe = view.subscribe(["selection", "extent"], (event) => {
    applying = true;
    try {
      if (event.changedSlices.has("selection")) applySelection(controller, event.state.selection);
      const bbox = event.state.extent ? bboxFromExtent(event.state.extent) : undefined;
      if (event.changedSlices.has("extent") && bbox && bboxKey(bbox) !== lastBbox) controller.setViewport({ bbox });
      lastSelection = selectionKey(controller.getState().selection);
      lastBbox = bboxKey(controller.getState().viewport.bbox);
    } finally {
      applying = false;
    }
  });
  return () => {
    subscription.remove();
    unsubscribe();
  };
}

/** Name of the event `<honua-map>` dispatches each time it applies the shared filters to a layer. */
export const HONUA_MAP_FILTER_GAPS_EVENT = "honua-map-filter-gaps";

/** Detail of `honua-map-filter-gaps`: one sentence per shared filter the layer's style cannot apply. */
export interface HonuaMapFilterGapsDetail {
  readonly layerId: string;
  readonly gaps: readonly string[];
}

function layerClauses(projection: LinkedViewQueryProjection): readonly FilterClause[] {
  return Object.entries(projection.filters).map(([id, clause]) => explorationClauseToFilterClause(id, clause));
}

/** The MapLibre filter expression for the shared filters, or `null` to clear the layer's filter. */
export function explorationLayerFilter(projection: LinkedViewQueryProjection): unknown {
  return compileRuntimeStyleFilter(layerClauses(projection)) ?? null;
}

/** Translate the shared filters for one layer and say, on the element, which of them the style leaves out. */
function announcingLayerFilter(element: HTMLElement, layerId: string) {
  return (projection: LinkedViewQueryProjection): unknown => {
    const gaps = describeRuntimeStyleFilterGaps(layerClauses(projection));
    const detail: HonuaMapFilterGapsDetail = { layerId, gaps };
    element.dispatchEvent(new CustomEvent(HONUA_MAP_FILTER_GAPS_EVENT, { detail, bubbles: true, composed: true }));
    return explorationLayerFilter(projection);
  };
}

type LayerFilterMap = MapLayerFilterTarget & { getLayer?(id: string): { source?: unknown } | undefined };

/** The layer ids a `<honua-map>` names in its `exploration-layers` attribute. */
export function explorationLayerIds(element: Element): readonly string[] {
  return (element.getAttribute("exploration-layers") ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
}

/**
 * Apply the shared filters to each layer a `<honua-map>` names in
 * `exploration-layers`, once its MapLibre map exists. A clause scoped with
 * `appliesTo` reaches only layers drawing one of those sources.
 */
export function bindMapLayerFilters(
  element: HTMLElement,
  view: ExplorationViewController,
  onAttached: () => void,
): () => void {
  const layerIds = explorationLayerIds(element);
  if (layerIds.length === 0) return () => undefined;
  let attached: LayerFilterMap | undefined;
  let handles: { remove(): void }[] = [];
  const attach = (): void => {
    const map = (element as HTMLElement & { map?: LayerFilterMap }).map;
    if (!map || map === attached) return;
    for (const handle of handles) handle.remove();
    attached = map;
    handles = layerIds.map((layerId) => {
      const source = map.getLayer?.(layerId)?.source;
      const sourceId = typeof source === "string" ? source : undefined;
      const translate = announcingLayerFilter(element, layerId);
      return syncMapLayerFilterToExploration(map, view, { layerId, sourceId, translate });
    });
    onAttached();
  };
  attach();
  const stopListening = listenForDetail(element, "honua-map-ready", attach);
  return () => {
    stopListening();
    for (const handle of handles) handle.remove();
  };
}
