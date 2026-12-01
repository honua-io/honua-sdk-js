import type {
  HonuaLayerListMessages,
  HonuaLayerModel,
  HonuaLayerOpacityChangeDetail,
  HonuaLayerOrderChangeDetail,
  HonuaLayerVisibilityChangeDetail,
} from "../types.js";
import { HonuaElementBase, escapeAttribute, escapeHtml } from "./base.js";
import { layerListStyles } from "./styles-elements.js";
import { baseStyles, listStyles } from "./styles.js";

interface LayerRowContext {
  readonly layer: HonuaLayerModel;
  readonly index: number;
  readonly count: number;
  readonly opacityMode: "enabled" | "disabled";
  readonly reorderMode: "enabled" | "disabled";
}

function formatLayerOpacityValue(format: HonuaLayerListMessages["opacityValue"], percent: number): string {
  if (typeof format === "function") return format(percent);
  if (format !== undefined) return format.replace("{percent}", String(percent));
  return `${percent}%`;
}

/**
 * `<honua-layer-list>` — the survival-tier layer list (issue #493). Renders a
 * row per runtime layer (in style order: the last row draws on top) with:
 *
 * - a visibility checkbox bound to `controller.setLayerVisibility`;
 * - an opacity slider (rendered when the controller implements
 *   `setLayerOpacity`), committed on `change` so keyboard arrows and pointer
 *   drags both work;
 * - reorder affordances (rendered when the controller implements
 *   `moveLayer`): keyboard-operable "Move up"/"Move down" buttons plus HTML5
 *   drag-and-drop between rows.
 *
 * Rows re-render from controller state events, so external visibility /
 * opacity / order changes stay in sync. Theme via the `--honua-ui-*` CSS
 * custom properties; rows are exposed as a `role="list"` of `listitem`s.
 */
export class HonuaLayerListElement<T = Record<string, unknown>> extends HonuaElementBase<T, HonuaLayerListMessages> {
  static get observedAttributes(): string[] {
    return ["for", "label"];
  }

  #dragLayerId: string | undefined;
  #layersOverride: readonly HonuaLayerModel[] | undefined;

  /**
   * The layer rows currently rendered. Headless hosts (for example the
   * client-compat LayerList shim delegating through `HonuaWidgetHost`) can
   * assign this directly to bypass the controller; user toggles then surface
   * only through the `honua-layer-visibility-change` event. Assign
   * `undefined` to return to controller-driven rows.
   */
  public get layers(): readonly HonuaLayerModel[] {
    return this.#layersOverride ?? this.state?.layers ?? [];
  }

  public set layers(layers: readonly HonuaLayerModel[] | undefined) {
    this.#layersOverride = layers;
    this.render();
  }

  protected controllerChanged(): void {
    this.render();
  }

  protected render(): void {
    const layers = this.layers;
    const label = this.messages.label ?? this.getAttribute("label") ?? "Layers";
    const opacityMode = typeof this.controller?.setLayerOpacity === "function" ? "enabled" : "disabled";
    const reorderMode = typeof this.controller?.moveLayer === "function" ? "enabled" : "disabled";
    const rowsHtml =
      layers.length === 0
        ? `<p class="empty">${escapeHtml(this.messages.noLayers ?? "No layers")}</p>`
        : `<div class="stack" role="list">${layers
            .map((layer, index) => this.renderRow({ layer, index, count: layers.length, opacityMode, reorderMode }))
            .join("")}</div>`;
    this.setShadowHtml(`
      <style>${baseStyles()}${listStyles()}${layerListStyles()}</style>
      <fieldset class="panel" part="panel">
        <legend>${escapeHtml(label)}</legend>
        ${rowsHtml}
      </fieldset>
    `);
    this.bindRows(reorderMode);
  }

  private renderRow(context: LayerRowContext): string {
    const { layer, opacityMode, reorderMode } = context;
    const id = escapeAttribute(layer.id);
    const opacity = opacityMode === "enabled" ? this.renderOpacityControl(id, layer.opacity) : "";
    const reorder = reorderMode === "enabled" ? this.renderReorderControls(id, context.index, context.count) : "";
    const toolsHtml = opacity || reorder ? `<div class="layer-row__tools">${opacity}${reorder}</div>` : "";
    return `
      <div class="layer-row" role="listitem" part="row" data-layer-row="${id}"${
        reorderMode === "enabled" ? ' draggable="true"' : ""
      }>
        <label class="check-row">
          <input type="checkbox" data-layer-id="${id}" ${layer.visible ? "checked" : ""} />
          <span>${escapeHtml(layer.title)}</span>
        </label>
        ${toolsHtml}
      </div>
    `;
  }

  private renderOpacityControl(escapedId: string, opacity: number | undefined): string {
    const opacityPercent = Math.round((opacity ?? 1) * 100);
    return `
      <input
        type="range"
        class="opacity"
        part="opacity"
        min="0"
        max="100"
        step="1"
        value="${opacityPercent}"
        aria-label="${escapeAttribute(this.messages.opacityLabel ?? "Opacity")}"
        aria-valuetext="${escapeAttribute(formatLayerOpacityValue(this.messages.opacityValue, opacityPercent))}"
        data-layer-opacity="${escapedId}"
      />`;
  }

  private renderReorderControls(escapedId: string, index: number, count: number): string {
    const upDisabled = index === 0 ? "disabled" : "";
    const downDisabled = index === count - 1 ? "disabled" : "";
    return `
      <button type="button" class="move" part="move-up" aria-label="${escapeAttribute(this.messages.moveUpLabel ?? "Move up")}" data-move="up:${escapedId}" ${upDisabled}>&#9650;</button>
      <button type="button" class="move" part="move-down" aria-label="${escapeAttribute(this.messages.moveDownLabel ?? "Move down")}" data-move="down:${escapedId}" ${downDisabled}>&#9660;</button>`;
  }

  private bindRows(reorderMode: "enabled" | "disabled"): void {
    const root = this.shadowRoot;
    if (!root) return;
    this.bindVisibilityInputs(root);
    this.bindOpacityInputs(root);
    this.bindMoveButtons(root);
    if (reorderMode === "enabled") this.bindDragReorder(root);
  }

  private bindVisibilityInputs(root: ShadowRoot): void {
    for (const input of root.querySelectorAll<HTMLInputElement>("input[data-layer-id]")) {
      input.addEventListener("change", () => {
        const layerId = input.dataset.layerId;
        if (!layerId) return;
        this.controller?.setLayerVisibility(layerId, input.checked);
        this.dispatchTypedEvent<HonuaLayerVisibilityChangeDetail>("honua-layer-visibility-change", {
          layerId,
          visible: input.checked,
        });
      });
    }
  }

  private bindOpacityInputs(root: ShadowRoot): void {
    for (const input of root.querySelectorAll<HTMLInputElement>("input[data-layer-opacity]")) {
      input.addEventListener("change", () => {
        const layerId = input.dataset.layerOpacity;
        if (!layerId) return;
        const opacity = Math.min(1, Math.max(0, Number(input.value) / 100));
        this.controller?.setLayerOpacity?.(layerId, opacity);
        this.dispatchTypedEvent<HonuaLayerOpacityChangeDetail>("honua-layer-opacity-change", { layerId, opacity });
      });
    }
  }

  private bindMoveButtons(root: ShadowRoot): void {
    for (const button of root.querySelectorAll<HTMLButtonElement>("button[data-move]")) {
      button.addEventListener("click", () => {
        const encoded = button.dataset.move ?? "";
        const separator = encoded.indexOf(":");
        if (separator === -1) return;
        const direction = encoded.slice(0, separator);
        const layerId = encoded.slice(separator + 1);
        this.moveByOffset(layerId, direction === "up" ? -1 : 1);
      });
    }
  }

  private bindDragReorder(root: ShadowRoot): void {
    for (const row of root.querySelectorAll<HTMLElement>("[data-layer-row]")) {
      this.bindRowDragEvents(row);
    }
  }

  private bindRowDragEvents(row: HTMLElement): void {
    row.addEventListener("dragstart", (event) => {
      const layerId = row.dataset.layerRow;
      if (!layerId) return;
      this.#dragLayerId = layerId;
      const transfer = (event as DragEvent).dataTransfer;
      transfer?.setData("text/plain", layerId);
      if (transfer) transfer.effectAllowed = "move";
    });
    row.addEventListener("dragover", (event) => {
      if (this.#dragLayerId) event.preventDefault();
    });
    row.addEventListener("drop", (event) => {
      event.preventDefault();
      const source = this.#dragLayerId ?? (event as DragEvent).dataTransfer?.getData("text/plain");
      const target = row.dataset.layerRow;
      this.#dragLayerId = undefined;
      if (!source || !target || source === target) return;
      this.applyMove(source, target);
    });
    row.addEventListener("dragend", () => {
      this.#dragLayerId = undefined;
    });
  }

  /** Moves a layer one list position up (`-1`) or down (`+1`). */
  private moveByOffset(layerId: string, offset: -1 | 1): void {
    const layers = this.layers;
    const index = layers.findIndex((layer) => layer.id === layerId);
    if (index === -1) return;
    const targetIndex = index + offset;
    if (targetIndex < 0 || targetIndex >= layers.length) return;
    const beforeId = offset === -1 ? layers[index - 1]?.id : layers[index + 2]?.id;
    this.applyMove(layerId, beforeId);
  }

  private applyMove(layerId: string, beforeId: string | undefined): void {
    const controller = this.controller;
    if (!controller?.moveLayer) return;
    controller.moveLayer(layerId, beforeId);
    this.dispatchTypedEvent<HonuaLayerOrderChangeDetail>("honua-layer-order-change", {
      layerId,
      ...(beforeId !== undefined ? { beforeId } : {}),
      order: controller.getState().layers.map((layer) => layer.id),
    });
  }
}
