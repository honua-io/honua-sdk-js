import type { HonuaBasemapChangeDetail, HonuaBasemapControlMessages, HonuaWebComponentState } from "../types.js";
import { HonuaElementBase, escapeAttribute, escapeHtml } from "./base.js";
import { bindDataAttributeClicks, renderControlPanelHtml } from "./control-panel.js";
import { basemapControlStyles } from "./styles-elements.js";

function basemapsFromState<T>(
  state: HonuaWebComponentState<T> | undefined,
): readonly { id: string; title: string; visible: boolean }[] {
  return (state?.layers ?? [])
    .filter((layer) => layer.type === "background" || layer.metadata?.basemap === true)
    .map((layer) => ({ id: layer.id, title: layer.title, visible: layer.visible }));
}

export class HonuaBasemapControlElement<T = Record<string, unknown>> extends HonuaElementBase<
  T,
  HonuaBasemapControlMessages
> {
  static get observedAttributes(): string[] {
    return ["for", "label"];
  }

  #activeBasemapId: string | undefined;
  #mode: "gallery" | "toggle" = "gallery";

  /** Gallery lists basemaps. Toggle offers the shim's next basemap. */
  public get mode(): "gallery" | "toggle" {
    return this.#mode;
  }

  public set mode(mode: "gallery" | "toggle") {
    this.#mode = mode === "toggle" ? "toggle" : "gallery";
    this.render();
  }

  protected render(): void {
    const label = this.messages.label ?? this.getAttribute("label") ?? "Basemaps";
    const basemaps = basemapsFromState(this.state);
    const active = this.#activeBasemapId ?? basemaps.find((basemap) => basemap.visible)?.id ?? basemaps[0]?.id;
    const status = basemaps.length >= 2 ? "ready" : "unsupported";
    const bodyHtml =
      basemaps.length < 2
        ? `<p class="empty" role="status">${escapeHtml(this.messages.unavailable ?? this.messages.unsupported ?? "At least two basemap layers are required.")}</p>`
        : `<div class="segmented" role="group" aria-label="${escapeAttribute(this.messages.groupLabel ?? label)}">${basemaps
            .map(
              (basemap) =>
                `<button type="button" data-basemap-id="${escapeAttribute(basemap.id)}" aria-pressed="${String(
                  basemap.id === active,
                )}">${escapeHtml(basemap.title)}</button>`,
            )
            .join("")}</div>`;
    this.setShadowHtml(
      renderControlPanelHtml({
        label,
        statusText: this.messages.status?.[status] ?? status,
        bodyHtml,
        extraStyles: basemapControlStyles(),
      }),
    );
    bindDataAttributeClicks(this.shadowRoot, "data-basemap-id", (basemapId) => this.selectBasemap(basemapId));
  }

  private selectBasemap(basemapId: string | undefined): void {
    if (!basemapId) return;
    const previousBasemapId = this.#activeBasemapId;
    this.#activeBasemapId = basemapId;
    for (const basemap of basemapsFromState(this.state)) {
      this.controller?.setLayerVisibility(basemap.id, basemap.id === basemapId);
    }
    this.dispatchTypedEvent<HonuaBasemapChangeDetail>("honua-basemap-change", {
      basemapId,
      ...(previousBasemapId ? { previousBasemapId } : {}),
      status: "ready",
    });
    this.render();
  }
}
