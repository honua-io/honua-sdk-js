/**
 * `<honua-box-select>` — accessible marquee box-select and box-zoom toggle
 * control backed by {@link createBoxSelectInteraction}.
 *
 * @module
 */

import { listenForHonuaMapReady, resolveHonuaMapFromContext } from "../../controls/element-utils.js";
import {
  type BoxSelectInteractionHandle,
  type BoxSelectMap,
  type BoxSelectMode,
  type BoxSelectResult,
  type BoxSelectTrigger,
  type BoxZoomResult,
  createBoxSelectInteraction,
} from "../../map/box-select.js";
import { HonuaElementBase, escapeHtml } from "./base.js";
import { renderControlPanelHtml } from "./control-panel.js";

/** Detail payload for `honua-box-cancel`. */
export interface HonuaBoxCancelDetail {
  readonly mode: BoxSelectMode;
}

/** Caller-supplied localized copy for `<honua-box-select>`. */
export interface HonuaBoxSelectMessages {
  readonly label?: string;
  readonly activateLabel?: string;
  readonly deactivateLabel?: string;
  readonly selectModeLabel?: string;
  readonly zoomModeLabel?: string;
  readonly activeStatus?: string;
  readonly readyStatus?: string;
  readonly emptyStatus?: string;
  readonly emptyHint?: string;
  readonly shiftHint?: string;
  readonly cancelledHint?: string;
}

/** Accessible marquee box-select and box-zoom control wrapping {@link createBoxSelectInteraction}. */
export class HonuaBoxSelectElement<T = Record<string, unknown>>
  extends HonuaElementBase<T, HonuaBoxSelectMessages>
  implements Disposable
{
  public static get observedAttributes(): string[] {
    return ["for", "label", "mode", "trigger", "layers", "padding"];
  }

  #map: BoxSelectMap | undefined;
  #interaction: BoxSelectInteractionHandle | undefined;
  #disposeMapReady: (() => void) | undefined;
  #layers: readonly string[] | undefined;
  #lastSelection: BoxSelectResult | undefined;
  #statusMessage = "";

  public get map(): BoxSelectMap | undefined {
    return this.#map;
  }

  public set map(map: BoxSelectMap | undefined) {
    if (this.#map === map) return;
    this.#disposeInteraction();
    this.#map = map;
    if (this.isConnected && map) this.#attachInteraction();
    this.render();
  }

  public get mode(): BoxSelectMode {
    return this.getAttribute("mode") === "zoom" ? "zoom" : "select";
  }

  public set mode(value: BoxSelectMode) {
    this.setAttribute("mode", value === "zoom" ? "zoom" : "select");
  }

  public get trigger(): BoxSelectTrigger {
    const raw = this.getAttribute("trigger");
    if (raw === "always" || raw === "manual") return raw;
    return "shift-drag";
  }

  public get layers(): readonly string[] | undefined {
    if (this.#layers) return this.#layers;
    const raw = this.getAttribute("layers");
    if (!raw) return undefined;
    const parsed = raw
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean);
    return parsed.length > 0 ? parsed : undefined;
  }

  public set layers(layers: readonly string[] | undefined) {
    this.#layers = layers ? [...layers] : undefined;
    if (this.#map && this.isConnected) this.#attachInteraction();
  }

  public get active(): boolean {
    return this.#interaction?.active ?? false;
  }

  public get lastSelection(): BoxSelectResult | undefined {
    return this.#lastSelection;
  }

  public activate(): void {
    this.#interaction?.activate();
    this.render();
  }

  public deactivate(): void {
    this.#interaction?.deactivate();
    this.render();
  }

  public toggle(): void {
    if (this.active) this.deactivate();
    else this.activate();
  }

  public cancel(): void {
    this.#interaction?.cancel();
    this.render();
  }

  public dispose(): void {
    this.#disposeInteraction();
    this.#disposeMapReady?.();
    this.#disposeMapReady = undefined;
  }

  public [Symbol.dispose](): void {
    this.dispose();
  }

  public override connectedCallback(): void {
    super.connectedCallback();
    this.#disposeMapReady ??= listenForHonuaMapReady(this, (map) => {
      if (!this.getAttribute("for") && this.#map) return;
      this.map = map as BoxSelectMap;
    });
    if (!this.#map) {
      const resolved = resolveHonuaMapFromContext(this) as BoxSelectMap | undefined;
      if (resolved) this.#map = resolved;
    }
    if (this.#map) this.#attachInteraction();
    this.render();
  }

  public override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.dispose();
  }

  public override attributeChangedCallback(name?: string): void {
    this.resolveControllerFromContext();
    if (name === "for") {
      const resolved = resolveHonuaMapFromContext(this) as BoxSelectMap | undefined;
      if (resolved) this.map = resolved;
    } else if (name === "mode") {
      this.#interaction?.setMode(this.mode);
    } else if ((name === "trigger" || name === "layers" || name === "padding") && this.#map && this.isConnected) {
      this.#attachInteraction();
    }
    this.render();
  }

  protected override render(): void {
    const label = this.messages.label ?? this.readStringAttribute("label", "Box select");
    const connected = Boolean(this.#map);
    const active = this.active;
    const mode = this.mode;
    const disabledAttr = connected ? "" : " disabled";
    const statusText = !connected
      ? (this.messages.emptyStatus ?? "unavailable")
      : active
        ? (this.messages.activeStatus ?? "active")
        : (this.messages.readyStatus ?? "ready");
    const toggleText = active
      ? (this.messages.deactivateLabel ?? "Stop box draw")
      : (this.messages.activateLabel ?? "Draw box");
    const selectText = this.messages.selectModeLabel ?? "Select";
    const zoomText = this.messages.zoomModeLabel ?? "Zoom";
    const hint = this.#resolveHint();

    this.setShadowHtml(
      renderControlPanelHtml({
        label,
        statusText,
        bodyHtml: `
          <div class="segmented" role="group" aria-label="${escapeHtml(`${label} mode`)}">
            <button type="button" data-box-mode="select" aria-pressed="${String(mode === "select")}"${disabledAttr}>${escapeHtml(selectText)}</button>
            <button type="button" data-box-mode="zoom" aria-pressed="${String(mode === "zoom")}"${disabledAttr}>${escapeHtml(zoomText)}</button>
          </div>
          <button type="button" data-box-toggle="draw" aria-pressed="${String(active)}"${disabledAttr}>${escapeHtml(toggleText)}</button>
          <p class="empty" role="status" aria-live="polite">${escapeHtml(hint)}</p>
        `,
      }),
    );
    this.#bindShadowEvents();
  }

  #resolveHint(): string {
    if (!this.#map) return this.messages.emptyHint ?? "Connect a map to enable marquee selection or zoom.";
    if (this.#statusMessage) return this.#statusMessage;
    return this.messages.shiftHint ?? "Hold Shift and drag, or activate Draw box. Press Escape to cancel.";
  }

  #bindShadowEvents(): void {
    const root = this.shadowRoot;
    if (!root) return;
    root.querySelector<HTMLButtonElement>("[data-box-toggle]")?.addEventListener("click", () => this.toggle());
    for (const button of root.querySelectorAll<HTMLButtonElement>("button[data-box-mode]")) {
      button.addEventListener("click", () => {
        const next = button.getAttribute("data-box-mode");
        if (next === "select" || next === "zoom") this.mode = next;
      });
    }
  }

  #attachInteraction(): void {
    this.#disposeInteraction();
    if (!this.#map) return;
    const paddingAttr = Number(this.getAttribute("padding"));
    const padding = Number.isFinite(paddingAttr) && paddingAttr >= 0 ? paddingAttr : undefined;
    this.#interaction = createBoxSelectInteraction(this.#map, {
      mode: this.mode,
      trigger: this.trigger,
      ...(this.layers ? { layers: this.layers } : {}),
      ...(padding !== undefined ? { padding } : {}),
      onSelect: (result) => this.#handleSelect(result),
      onZoom: (result) => this.#handleZoom(result),
      onCancel: () => this.#handleCancel(),
    });
  }

  #disposeInteraction(): void {
    this.#interaction?.dispose();
    this.#interaction = undefined;
  }

  #handleSelect(result: BoxSelectResult): void {
    this.#lastSelection = result;
    const count = result.features.length;
    this.#statusMessage = count === 1 ? "Selected 1 feature." : `Selected ${count} features.`;
    const first = result.features[0];
    if (this.controller && first?.id !== undefined) {
      const sourceId = first.source ?? first.layer?.id ?? "box-select";
      this.controller.selectFeature({
        sourceId,
        ...(first.sourceLayer ? { sourceLayer: first.sourceLayer } : {}),
        featureId: first.id,
        feature: { id: first.id, sourceId, attributes: (first.properties ?? {}) as T },
      });
    }
    this.dispatchTypedEvent<BoxSelectResult>("honua-box-select", result);
    this.render();
  }

  #handleZoom(result: BoxZoomResult): void {
    this.#statusMessage = "Fitted map to drawn box.";
    this.dispatchTypedEvent<BoxZoomResult>("honua-box-zoom", result);
    this.render();
  }

  #handleCancel(): void {
    this.#statusMessage = this.messages.cancelledHint ?? "Box draw cancelled.";
    this.dispatchTypedEvent<HonuaBoxCancelDetail>("honua-box-cancel", { mode: this.mode });
    this.render();
  }
}
