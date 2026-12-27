import { escapeHtml } from "@honua/sdk";
import { storedIdOf } from "../context-aggregation.js";
import {
  ICONS,
  btnHtml,
  computeGeometryCentroid,
  emptyHtml,
  fieldText,
  formatLabel,
  interpolateFeatureTemplate,
  parseCsvList,
} from "../format.js";
import type { ExplorationSnapshot } from "../types.js";
import { HONUA_COUPLING_ATTRIBUTES, HonuaBaseElement } from "./base.js";

/**
 * `<honua-feature-inspection>` — Slide-over detail drawer opening cleanly on feature selection.
 */
export class HonuaFeatureInspectionElement extends HonuaBaseElement {
  static readonly observedAttributes = ["title", "fields", "empty-label", ...HONUA_COUPLING_ATTRIBUTES] as const;

  constructor() {
    super("inspection");
  }

  readonly #onKeyDown = (ev: KeyboardEvent): void => {
    if (ev.key === "Escape" && this.cx?.getSnapshot().drawerOpen) this.cx.closeDrawer(this.ao);
  };

  protected override onConnected(): void {
    window.addEventListener("keydown", this.#onKeyDown);
  }

  protected override onDisconnected(): void {
    window.removeEventListener("keydown", this.#onKeyDown);
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    const followSel = this.followsSlice("selection");
    const feature = followSel ? snapshot.selectedFeature : null;
    const isOpen = Boolean(followSel && snapshot.drawerOpen && feature);
    const titleHtml = feature
      ? interpolateFeatureTemplate(this.ga("title") ?? "Feature {id}", feature)
      : escapeHtml(this.ga("empty-label") ?? "Feature Details");
    const props = (feature?.properties ?? {}) as Record<string, unknown>;
    const explicitFields = parseCsvList(this.ga("fields"));
    const displayFields = explicitFields.length
      ? explicitFields
      : Object.keys(props).filter((k) => !k.startsWith("__"));
    const c = computeGeometryCentroid(feature?.geometry);
    const coordMeta = c ? `${c[1]}, ${c[0]}` : (feature?.geometry?.type ?? "");
    const rowsHtml =
      feature && displayFields.length
        ? displayFields
            .map(
              (k) =>
                `<div class="honua-kv-row"><dt>${escapeHtml(formatLabel(k))}</dt><dd>${escapeHtml(fieldText(props, k, snapshot.fields))}</dd></div>`,
            )
            .join("")
        : emptyHtml("Select a feature to inspect.");
    const fid = feature ? storedIdOf(feature) : "";
    this.paint(
      `<div class="honua-drawer-backdrop${isOpen ? " is-open" : ""}" data-drawer-close></div><aside class="honua-drawer${isOpen ? " is-open" : ""}" role="complementary" aria-label="Feature inspection" aria-hidden="${isOpen ? "false" : "true"}"${isOpen ? "" : " inert"}><div class="honua-drawer-head"><div><h2 class="honua-drawer-title">${titleHtml}</h2>${coordMeta ? `<div class="honua-drawer-sub">${escapeHtml(fid ? `${fid} · ${coordMeta}` : coordMeta)}</div>` : ""}</div>${btnHtml("honua-btn-ghost", 'data-drawer-close aria-label="Close drawer" style="width:30px;padding:0"', ICONS.close)}</div><div class="honua-drawer-body"><dl class="honua-kv-list">${rowsHtml}</dl></div><div class="honua-drawer-foot">${feature ? btnHtml("", "data-drawer-clear", "Clear selection") : ""}${btnHtml("honua-btn-primary", "data-drawer-close", "Done")}</div></aside>`,
    );
    this.on("[data-drawer-close]", () => this.cx?.closeDrawer(this.ao));
    this.on("[data-drawer-clear]", () => this.cx?.selectFeature(null, { ...this.ao, openDrawer: false }));
  }
}
