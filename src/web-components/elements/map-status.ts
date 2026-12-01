import { approximateHonuaScaleLabel } from "../export.js";
import { mapStatusStyles } from "../feature-table-chrome.js";
import type { HonuaFullscreenChangeDetail, HonuaMapStatusMessages, HonuaViewportState } from "../types.js";
import { HonuaElementBase, escapeAttribute, escapeHtml, getElementById } from "./base.js";
import { baseStyles } from "./styles.js";

/**
 * `<honua-map-status>`'s scale readout. Shares the single scale implementation
 * with the export pipeline's provenance block (issue #683) so a printed or
 * snapshotted map can never disagree with the scale the user saw on screen.
 */
function approximateScale(viewport: HonuaViewportState | undefined): string {
  return approximateHonuaScaleLabel(viewport) ?? "Scale unavailable";
}

export class HonuaMapStatusElement<T = Record<string, unknown>> extends HonuaElementBase<T, HonuaMapStatusMessages> {
  static get observedAttributes(): string[] {
    return ["for", "label", "attribution"];
  }

  protected render(): void {
    const label = this.messages.label ?? this.getAttribute("label") ?? "Map status";
    const attribution = this.getAttribute("attribution") ?? this.state?.mapPackage?.mapPackageId ?? "Honua";
    this.setShadowHtml(`
      <style>${baseStyles()}${mapStatusStyles()}</style>
      <section class="map-status" part="panel" aria-label="${escapeHtml(label)}">
        <span aria-label="${escapeAttribute(this.messages.scaleLabel ?? "Approximate scale")}">${escapeHtml(approximateScale(this.state?.viewport))}</span>
        <span aria-label="${escapeAttribute(this.messages.attributionLabel ?? "Attribution")}">${escapeHtml(attribution)}</span>
        <button type="button" data-fullscreen="action">${escapeHtml(this.messages.fullscreenLabel ?? "Fullscreen")}</button>
      </section>
    `);
    this.shadowRoot?.querySelector<HTMLButtonElement>("button[data-fullscreen]")?.addEventListener("click", () => {
      void this.toggleFullscreen();
    });
  }

  private async toggleFullscreen(): Promise<void> {
    const root = this.getRootNode?.() as Document | ShadowRoot | undefined;
    const mapId = this.getAttribute("for");
    const target = mapId ? getElementById(root, mapId) : this;
    const requestFullscreen = (target as { requestFullscreen?: () => Promise<void> } | null)?.requestFullscreen;
    if (!requestFullscreen) {
      this.dispatchTypedEvent<HonuaFullscreenChangeDetail>("honua-fullscreen-change", {
        fullscreen: false,
        status: "unsupported",
        message: this.messages.fullscreenUnavailable ?? "Fullscreen is unavailable.",
      });
      return;
    }
    await requestFullscreen.call(target);
    this.dispatchTypedEvent<HonuaFullscreenChangeDetail>("honua-fullscreen-change", {
      fullscreen: true,
      status: "ready",
    });
  }
}
