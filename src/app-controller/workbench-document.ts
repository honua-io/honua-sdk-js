/**
 * Building, checking and restoring the {@link HonuaWorkbenchDocument} a
 * workbench saves and reopens.
 *
 * The draft keeps the whole map style as it stood at save time (sources and
 * layers in render order), so reopening reproduces layer deletions, order and
 * source edits rather than only the layers that were touched.
 *
 * @module
 */
import type { RuntimeLayerSpecification, RuntimeSourceSpecification } from "../runtime/index.js";
import { type HonuaController, HonuaControllerError, type HonuaControllerSnapshot } from "./controller.js";
import {
  HONUA_WORKBENCH_DOCUMENT_FORMAT_V1,
  type HonuaWorkbenchComment,
  type HonuaWorkbenchDocument,
  type HonuaWorkbenchDraftStyle,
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

export interface WorkbenchDocumentParts {
  readonly controller: HonuaController;
  readonly elements: ReadonlyArray<HonuaWorkbenchElement>;
  readonly comments: ReadonlyArray<HonuaWorkbenchComment>;
  readonly activeToolId?: string;
  readonly openPanelIds: ReadonlyArray<string>;
}

export function buildWorkbenchDocument(parts: WorkbenchDocumentParts): HonuaWorkbenchDocument {
  return structuredClone({
    format: HONUA_WORKBENCH_DOCUMENT_FORMAT_V1,
    controller: snapshotWithoutWorkbenchDrawings(parts.controller.snapshot()),
    elements: [...parts.elements],
    comments: [...parts.comments],
    style: { sources: parts.controller.listSources(), layers: parts.controller.listLayers() },
    ...(parts.activeToolId ? { activeToolId: parts.activeToolId } : {}),
    openPanelIds: [...parts.openPanelIds],
  }) as HonuaWorkbenchDocument;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isElement(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    isRecord(value.geometry) &&
    typeof value.geometry.type === "string"
  );
}

function isComment(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.targetId === "string" &&
    typeof value.text === "string"
  );
}

function isDraftStyle(value: unknown): boolean {
  return (
    isRecord(value) &&
    isRecord(value.sources) &&
    Array.isArray(value.layers) &&
    value.layers.every((layer) => isRecord(layer) && typeof layer.id === "string")
  );
}

/**
 * Refuses anything that is not a well-formed v1 workbench document, checking
 * every nested record before the workbench changes anything.
 */
export function assertWorkbenchDocument(value: unknown): asserts value is HonuaWorkbenchDocument {
  const valid =
    isRecord(value) &&
    value.format === HONUA_WORKBENCH_DOCUMENT_FORMAT_V1 &&
    isRecord(value.controller) &&
    Array.isArray(value.elements) &&
    value.elements.every(isElement) &&
    Array.isArray(value.comments) &&
    value.comments.every(isComment) &&
    isDraftStyle(value.style) &&
    Array.isArray(value.openPanelIds);
  if (!valid) {
    throw new HonuaControllerError(
      "invalid-snapshot",
      `HonuaWorkbench can only open a well-formed ${HONUA_WORKBENCH_DOCUMENT_FORMAT_V1} document`,
    );
  }
}

function restoreSources(
  controller: HonuaController,
  sources: Readonly<Record<string, RuntimeSourceSpecification>>,
): void {
  const current = controller.listSources();
  for (const [sourceId, source] of Object.entries(sources)) {
    if (!current[sourceId]) controller.addSource(sourceId, source);
    else if (JSON.stringify(current[sourceId]) !== JSON.stringify(source)) controller.updateSource(sourceId, source);
  }
}

function restoreLayerSet(controller: HonuaController, layers: ReadonlyArray<RuntimeLayerSpecification>): void {
  const draftIds = new Set(layers.map((layer) => layer.id));
  for (const layer of controller.listLayers()) if (!draftIds.has(layer.id)) controller.removeLayer(layer.id);
  for (const layer of layers) {
    const current = controller.getLayer(layer.id);
    if (!current) {
      controller.addLayer(layer);
    } else if (JSON.stringify(current) !== JSON.stringify(layer)) {
      const { id: _id, ...update } = layer;
      controller.updateLayer(layer.id, update);
    }
  }
}

function restoreLayerOrder(controller: HonuaController, layers: ReadonlyArray<RuntimeLayerSpecification>): void {
  const wanted = layers.map((layer) => layer.id).join("\u0000");
  if (
    controller
      .listLayers()
      .map((layer) => layer.id)
      .join("\u0000") === wanted
  )
    return;
  for (const layer of layers) controller.moveLayer(layer.id, { position: "top" });
}

/**
 * Puts the saved style back: sources first, then the layer set, then render
 * order. Adapter operations run only where the current style differs.
 */
export function restoreDraftStyle(controller: HonuaController, style: HonuaWorkbenchDraftStyle): void {
  restoreSources(controller, style.sources);
  restoreLayerSet(controller, style.layers);
  restoreLayerOrder(controller, style.layers);
}
