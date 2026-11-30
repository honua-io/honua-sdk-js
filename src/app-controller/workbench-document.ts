/**
 * Building and checking the {@link HonuaWorkbenchDocument} a workbench saves
 * and reopens.
 *
 * @module
 */
import type { RuntimeLayerSpecification } from "../runtime/index.js";
import { type HonuaController, HonuaControllerError, type HonuaControllerSnapshot } from "./controller.js";
import {
  HONUA_WORKBENCH_DOCUMENT_FORMAT_V1,
  type HonuaWorkbenchComment,
  type HonuaWorkbenchDocument,
  type HonuaWorkbenchElement,
} from "./workbench-types.js";

export const ELEMENT_OVERLAY_PREFIX = "honua-workbench-element:";
export const COMMENT_ANNOTATION_PREFIX = "honua-workbench-comment:";

/** The controller snapshot without the overlays and notes the workbench draws for its own elements and comments. */
function snapshotWithoutWorkbenchDrawings(snapshot: HonuaControllerSnapshot): HonuaControllerSnapshot {
  return {
    ...snapshot,
    overlays: snapshot.overlays.filter((overlay) => !overlay.id.startsWith(ELEMENT_OVERLAY_PREFIX)),
    annotations: snapshot.annotations.filter((annotation) => !annotation.id.startsWith(COMMENT_ANNOTATION_PREFIX)),
  };
}

/** The layers named by the controller's pending layer edits, as they stand now. */
function changedLayers(controller: HonuaController): RuntimeLayerSpecification[] {
  const layerIds = new Set(
    controller
      .getPendingLayerSourceMutations()
      .filter((mutation) => mutation.action !== "layer-removed")
      .map((mutation) => mutation.layerId)
      .filter((layerId): layerId is string => layerId !== undefined),
  );
  return controller.listLayers().filter((layer) => layerIds.has(layer.id));
}

export interface WorkbenchDocumentParts {
  readonly controller: HonuaController;
  readonly elements: ReadonlyArray<HonuaWorkbenchElement>;
  readonly comments: ReadonlyArray<HonuaWorkbenchComment>;
  readonly activeToolId: string | undefined;
  readonly openPanelIds: ReadonlyArray<string>;
}

export function buildWorkbenchDocument(parts: WorkbenchDocumentParts): HonuaWorkbenchDocument {
  return structuredClone({
    format: HONUA_WORKBENCH_DOCUMENT_FORMAT_V1,
    controller: snapshotWithoutWorkbenchDrawings(parts.controller.snapshot()),
    elements: [...parts.elements],
    comments: [...parts.comments],
    layers: changedLayers(parts.controller),
    ...(parts.activeToolId ? { activeToolId: parts.activeToolId } : {}),
    openPanelIds: [...parts.openPanelIds],
  }) as HonuaWorkbenchDocument;
}

/** Refuses anything that is not a v1 workbench document, rather than guessing at its shape. */
export function assertWorkbenchDocument(value: unknown): asserts value is HonuaWorkbenchDocument {
  const document = value as Partial<HonuaWorkbenchDocument> | null;
  const valid =
    typeof document === "object" &&
    document !== null &&
    document.format === HONUA_WORKBENCH_DOCUMENT_FORMAT_V1 &&
    typeof document.controller === "object" &&
    Array.isArray(document.elements) &&
    Array.isArray(document.comments) &&
    Array.isArray(document.layers) &&
    Array.isArray(document.openPanelIds);
  if (!valid) {
    throw new HonuaControllerError(
      "invalid-snapshot",
      `HonuaWorkbench can only open a ${HONUA_WORKBENCH_DOCUMENT_FORMAT_V1} document`,
    );
  }
}

/** Puts each saved layer back: an update when the layer exists, an add when it does not. */
export function restoreLayers(controller: HonuaController, layers: ReadonlyArray<RuntimeLayerSpecification>): void {
  for (const layer of layers) {
    if (controller.getLayer(layer.id)) {
      const { id: _id, ...update } = layer;
      controller.updateLayer(layer.id, update);
    } else {
      controller.addLayer(layer);
    }
  }
}
