/**
 * The two bindings every map-bound control shares through its map: the web
 * component controller's selection and viewport kept in step with an
 * exploration context, and the context's filters applied to named map layers.
 *
 * @module
 */

import type { HonuaExtent } from "../core/types.js";
import { isSourceQualifiedSelectionTarget } from "../exploration/selection.js";
import type { LinkedViewQueryProjection } from "../exploration/selectors.js";
import type { ExplorationViewController, FeatureSelectionTarget } from "../exploration/types.js";
import { compileRuntimeStyleFilter } from "../filter-registry/index.js";
import { type MapLayerFilterTarget, syncMapLayerFilterToExploration } from "../interactions/exploration-bindings.js";
import { explorationClauseToFilterClause } from "./feature-table-engine.js";
import type { HonuaSelectionState, HonuaWebComponentController } from "./types.js";

/** Listen for one custom event's detail; returns the removal. */
export function listenForDetail<D>(target: EventTarget, type: string, handler: (detail: D) => void): () => void {
  const listener = (event: Event): void => handler((event as CustomEvent<D>).detail);
  target.addEventListener(type, listener);
  return () => target.removeEventListener(type, listener);
}

type Bbox = readonly [number, number, number, number];

function selectionKey(selection: HonuaSelectionState | undefined): string {
  return selection?.featureId === undefined ? "" : `${selection.sourceId ?? ""}\u0000${String(selection.featureId)}`;
}

function bboxKey(bbox: Bbox | undefined): string {
  return bbox ? bbox.join(",") : "";
}

function extentFromBbox(bbox: Bbox | undefined): HonuaExtent | undefined {
  return bbox ? { xmin: bbox[0], ymin: bbox[1], xmax: bbox[2], ymax: bbox[3] } : undefined;
}

function bboxFromExtent(extent: HonuaExtent | undefined): Bbox | undefined {
  return extent ? [extent.xmin, extent.ymin, extent.xmax, extent.ymax] : undefined;
}

function publishSelection(view: ExplorationViewController, selection: HonuaSelectionState | undefined): void {
  if (selection?.featureId === undefined) view.deselect();
  else if (selection.sourceId === undefined) view.select([selection.featureId], { replace: true });
  else view.select([{ sourceId: selection.sourceId, id: selection.featureId }], { replace: true });
}

function applySelection(controller: HonuaWebComponentController, targets: ReadonlyArray<FeatureSelectionTarget>): void {
  const first = targets[0];
  if (first === undefined) controller.clearSelection();
  else if (isSourceQualifiedSelectionTarget(first))
    controller.selectFeature({
      sourceId: first.sourceId,
      featureId: first.id,
      ...(first.sourceLayer ? { sourceLayer: first.sourceLayer } : {}),
    });
  else controller.selectFeature({ featureId: first });
}

/**
 * Keep a controller's selection and viewport in step with an exploration view
 * in both directions. Every control sharing the controller follows along.
 */
export function linkControllerToExploration(
  controller: HonuaWebComponentController,
  view: ExplorationViewController,
): () => void {
  let applying = false;
  let lastSelection = selectionKey(controller.getState().selection);
  let lastBbox = bboxKey(controller.getState().viewport.bbox);
  const subscription = controller.subscribe((state) => {
    if (applying) return;
    const selection = selectionKey(state.selection);
    if (selection !== lastSelection) publishSelection(view, state.selection);
    if (bboxKey(state.viewport.bbox) !== lastBbox) view.setExtent(extentFromBbox(state.viewport.bbox));
    lastSelection = selection;
    lastBbox = bboxKey(state.viewport.bbox);
  });
  const unsubscribe = view.subscribe(["selection", "extent"], (event) => {
    applying = true;
    try {
      if (event.changedSlices.has("selection")) applySelection(controller, event.state.selection);
      const bbox = bboxFromExtent(event.state.extent);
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

/** The MapLibre filter expression for the shared filters, or `null` to clear the layer's filter. */
export function explorationLayerFilter(projection: LinkedViewQueryProjection): unknown {
  const clauses = Object.entries(projection.filters).map(([id, clause]) => explorationClauseToFilterClause(id, clause));
  return compileRuntimeStyleFilter(clauses) ?? null;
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
  let handles: { remove(): void }[] = [];
  const attach = (): void => {
    const map = (element as HTMLElement & { map?: LayerFilterMap }).map;
    if (!map || handles.length > 0) return;
    handles = layerIds.map((layerId) => {
      const source = map.getLayer?.(layerId)?.source;
      const sourceId = typeof source === "string" ? source : undefined;
      return syncMapLayerFilterToExploration(map, view, { layerId, sourceId, translate: explorationLayerFilter });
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
