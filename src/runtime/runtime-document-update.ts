import type { Dataset } from "../contract/index.js";
import type { HonuaMap } from "../map/honua-map.js";
import type { HonuaStyleSpecification } from "../style/specification.js";
import { type MapDocumentDiff, diffMapDocuments } from "./diff.js";
import { HonuaMapDocumentError } from "./errors.js";
import type { HonuaMapDocument } from "./map-package.js";
import { type ActivePopupBinding, collectInvalidatedPopupLayers } from "./runtime-interactions.js";
import {
  canPatchLayerWithMap,
  patchRuntimeLayer,
  patchableLayerShapeEqual,
  sameJson,
  shallowPaintLayoutEqual,
} from "./runtime-sources-layers.js";
import type { HonuaMapRuntimeReload, HonuaRuntimeEvent, MaplibreMap, SetViewStateInput } from "./runtime.js";

export function applyRuntimeViewState(
  map: MaplibreMap,
  currentPackage: HonuaMapDocument,
  view: SetViewStateInput,
): void {
  const reducedMotion = prefersReducedMotion(map);
  const bbox = view.bbox ?? currentPackage.initialView?.bbox;
  if (view.bbox && map.fitBounds) {
    fitMapToBbox(map, view.bbox, {
      animate: reducedMotion ? false : (view.animate ?? false),
      ...(view.padding !== undefined ? { padding: view.padding } : {}),
    });
    return;
  }
  if (view.center) {
    map.jumpTo?.({
      center: view.center as [number, number],
      ...(view.zoom !== undefined ? { zoom: view.zoom } : {}),
      ...(view.bearing !== undefined ? { bearing: view.bearing } : {}),
      ...(view.pitch !== undefined ? { pitch: view.pitch } : {}),
    });
    return;
  }
  if (bbox && map.fitBounds) fitMapToBbox(map, bbox, { animate: false });
}

function fitMapToBbox(
  map: MaplibreMap,
  bbox: NonNullable<SetViewStateInput["bbox"]>,
  options: Parameters<NonNullable<MaplibreMap["fitBounds"]>>[1],
): void {
  const [west, south, east, north] = bbox;
  map.fitBounds?.(
    [
      [west, south],
      [east, north],
    ],
    options,
  );
}

export interface RuntimeDocumentUpdateOutcome {
  readonly honuaMap: HonuaMap;
  readonly dataset: Dataset;
  readonly composedStyle: HonuaStyleSpecification;
}

export interface RuntimeDocumentUpdateContext {
  readonly map: MaplibreMap;
  readonly honuaMap: HonuaMap;
  readonly composedStyle: HonuaStyleSpecification;
  readonly packageRef: { current: HonuaMapDocument };
  readonly popupBindings: Map<string, ActivePopupBinding>;
  readonly reload: (next: HonuaMapDocument) => Promise<HonuaMapRuntimeReload>;
  readonly commitState: (outcome: RuntimeDocumentUpdateOutcome) => void;
  readonly emit: (event: HonuaRuntimeEvent) => void;
}

export async function executeRuntimeDocumentUpdate(
  ctx: RuntimeDocumentUpdateContext,
  next: HonuaMapDocument,
): Promise<void> {
  assertCompatibleDocumentFormat(ctx.packageRef.current, next);
  let diff = diffMapDocuments(ctx.packageRef.current, next);
  const reload = await ctx.reload(next);
  const composedStructuralReason = diff.incremental
    ? detectUnpatchableLayerChange(ctx.map, ctx.composedStyle, reload.composed)
    : undefined;
  if (composedStructuralReason) {
    diff = { ...diff, incremental: false, structuralReason: composedStructuralReason };
  }

  if (!diff.incremental) {
    ctx.map.setStyle(reload.composed);
    ctx.honuaMap.clear();
  } else {
    applyIncrementalStyleUpdate(ctx, reload.composed, diff);
  }

  ctx.commitState({ honuaMap: reload.honuaMap, dataset: reload.dataset, composedStyle: reload.composed });
  ctx.packageRef.current = next;
  for (const layerId of collectInvalidatedPopupLayers(ctx.popupBindings, reload.composed, next)) {
    ctx.popupBindings.delete(layerId);
  }
  ctx.emit({ type: "package-updated", packageId: next.mapPackageId, diff });
  emitReloadFailures(ctx.emit, reload.failedSources);
}

function assertCompatibleDocumentFormat(current: HonuaMapDocument, next: HonuaMapDocument): void {
  if (next.format === current.format) return;
  throw new HonuaMapDocumentError(
    `updateMapDocument: format "${next.format}" is incompatible with "${current.format}"`,
    {
      packageId: next.mapPackageId,
      stage: "update",
      detail: { expected: current.format, received: next.format },
    },
  );
}

export function detectUnpatchableLayerChange(
  map: MaplibreMap,
  previous: HonuaStyleSpecification,
  next: HonuaStyleSpecification,
): string | undefined {
  const structureReason = detectStyleTopologyMismatch(previous, next);
  if (structureReason) return structureReason;

  const previousLayers = new Map(previous.layers.map((layer) => [layer.id, layer]));
  for (const nextLayer of next.layers) {
    const previousLayer = previousLayers.get(nextLayer.id);
    if (!previousLayer) continue;
    if (!patchableLayerShapeEqual(previousLayer, nextLayer)) {
      return `layer "${nextLayer.id}" changed outside paint/layout/filter`;
    }
    if (!canPatchLayerWithMap(map, previousLayer, nextLayer)) {
      return `layer "${nextLayer.id}" requires unsupported incremental patch APIs`;
    }
  }
  return undefined;
}

function detectStyleTopologyMismatch(
  previous: HonuaStyleSpecification,
  next: HonuaStyleSpecification,
): string | undefined {
  const previousLayerIds = previous.layers.map((layer) => layer.id);
  const nextLayerIds = next.layers.map((layer) => layer.id);
  if (previousLayerIds.length !== nextLayerIds.length) {
    return "composed layer set changed (tolerant source failure or recovery)";
  }
  if (previousLayerIds.some((id, idx) => id !== nextLayerIds[idx])) {
    return "composed layer set or order changed (tolerant source failure or recovery)";
  }
  const previousSourceIds = Object.keys(previous.sources).sort();
  const nextSourceIds = Object.keys(next.sources).sort();
  if (
    previousSourceIds.length !== nextSourceIds.length ||
    previousSourceIds.some((id, idx) => id !== nextSourceIds[idx])
  ) {
    return "composed source set changed (tolerant source failure or recovery)";
  }
  for (const sourceId of previousSourceIds) {
    if (!sameJson(previous.sources[sourceId], next.sources[sourceId])) {
      return `composed source "${sourceId}" changed`;
    }
  }
  return undefined;
}

function applyIncrementalStyleUpdate(
  ctx: Pick<RuntimeDocumentUpdateContext, "map" | "honuaMap" | "composedStyle">,
  composed: HonuaStyleSpecification,
  diff: MapDocumentDiff,
): void {
  for (const layerId of diff.removedLayerIds) {
    ctx.honuaMap.removeLayer(layerId);
    ctx.map.removeLayer?.(layerId);
  }

  const prevLayers = new Map(ctx.composedStyle.layers.map((l) => [l.id, l]));
  const nextLayers = new Map(composed.layers.map((l) => [l.id, l]));

  for (const layerId of diff.changedLayerIds) {
    const nextLayer = nextLayers.get(layerId);
    const prevLayer = prevLayers.get(layerId);
    if (!nextLayer || !prevLayer) continue;
    patchRuntimeLayer(ctx.map, layerId, { prev: prevLayer, next: nextLayer });
  }

  for (const layerId of prevLayers.keys()) {
    if (diff.removedLayerIds.includes(layerId) || diff.changedLayerIds.includes(layerId)) continue;
    const nextLayer = nextLayers.get(layerId);
    const prevLayer = prevLayers.get(layerId);
    if (!nextLayer || !prevLayer) continue;
    if (!shallowPaintLayoutEqual(prevLayer, nextLayer)) {
      patchRuntimeLayer(ctx.map, layerId, { prev: prevLayer, next: nextLayer });
    }
  }
}

function emitReloadFailures(
  emit: (event: HonuaRuntimeEvent) => void,
  failures: ReadonlyArray<{ sourceId: string; error: unknown }> | undefined,
): void {
  if (!failures || failures.length === 0) return;
  for (const failure of failures) {
    emit({ type: "source-error", sourceId: failure.sourceId, error: failure.error });
  }
}

function prefersReducedMotion(map: MaplibreMap): boolean {
  const view = map.getContainer?.().ownerDocument.defaultView;
  return view?.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}
