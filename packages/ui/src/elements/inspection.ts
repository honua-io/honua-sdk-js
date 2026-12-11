import { escapeHtml } from "@honua/sdk";
import { getFeatureId } from "../context.js";
import {
  ICONS,
  computeGeometryCentroid,
  formatCellValue,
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
  static readonly observedAttributes = [
    "source",
    "title",
    "fields",
    "empty-label",
    ...HONUA_COUPLING_ATTRIBUTES,
    "for",
    "exploration",
    "map",
  ] as const;

  constructor() {
    super("inspection");
  }

  protected override onConnected(): void {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape" && this.explorationContext?.getSnapshot().drawerOpen) {
        this.explorationContext.closeDrawer({ actorId: this.actorId });
      }
    };
    if (typeof window !== "undefined") {
      window.addEventListener("keydown", onKeyDown);
      this.addCleanup(() => window.removeEventListener("keydown", onKeyDown));
    }
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    const followSel = this.followsSlice("selection");
    const feature = followSel ? snapshot.selectedFeature : null;
    const isOpen = Boolean(followSel && snapshot.drawerOpen && feature);
    const titleTemplate = this.getAttribute("title") ?? "Feature {id}";
    const explicitFields = parseCsvList(this.getAttribute("fields"));

    const titleHtml = feature
      ? interpolateFeatureTemplate(titleTemplate, feature)
      : escapeHtml(this.getAttribute("empty-label") ?? "Feature Details");

    const props = (feature?.properties ?? {}) as Record<string, unknown>;
    const displayFields =
      explicitFields.length > 0 ? explicitFields : Object.keys(props).filter((k) => !k.startsWith("__"));

    const centroid = computeGeometryCentroid(feature?.geometry);
    const coordMeta = centroid
      ? `${centroid[1].toFixed(4)}° N, ${Math.abs(centroid[0]).toFixed(4)}° ${centroid[0] < 0 ? "W" : "E"}`
      : (feature?.geometry?.type ?? "");

    const rowsHtml =
      feature && displayFields.length > 0
        ? displayFields
            .map(
              (key) => `
                <div class="honua-kv-row">
                  <dt>${escapeHtml(formatLabel(key))}</dt>
                  <dd>${escapeHtml(formatCellValue(props[key], key))}</dd>
                </div>
              `,
            )
            .join("")
        : `<div class="honua-empty">Select a feature on the map or table to inspect its attributes.</div>`;

    const fid = feature ? getFeatureId(feature) : "";

    this.innerHTML = `
      <div class="honua-drawer-backdrop${isOpen ? " is-open" : ""}" data-drawer-close></div>
      <aside class="honua-drawer${isOpen ? " is-open" : ""}" role="dialog" aria-label="Feature inspection" aria-hidden="${isOpen ? "false" : "true"}">
        <div class="honua-drawer-head">
          <div>
            <h2 class="honua-drawer-title">${titleHtml}</h2>
            ${coordMeta ? `<div class="honua-drawer-sub">${escapeHtml(fid ? `${fid} · ${coordMeta}` : coordMeta)}</div>` : ""}
          </div>
          <button type="button" class="honua-btn honua-btn-ghost" data-drawer-close aria-label="Close drawer" style="width:30px;padding:0">
            ${ICONS.close}
          </button>
        </div>
        <div class="honua-drawer-body">
          <dl class="honua-kv-list">${rowsHtml}</dl>
        </div>
        <div class="honua-drawer-foot">
          ${feature ? `<button type="button" class="honua-btn" data-drawer-clear>Clear selection</button>` : ""}
          <button type="button" class="honua-btn honua-btn-primary" data-drawer-close>Done</button>
        </div>
      </aside>
    `;

    this.querySelectorAll("[data-drawer-close]").forEach((el) => {
      el.addEventListener("click", () => {
        this.explorationContext?.closeDrawer({ actorId: this.actorId });
      });
    });

    this.querySelector("[data-drawer-clear]")?.addEventListener("click", () => {
      this.explorationContext?.selectFeature(null, { actorId: this.actorId, openDrawer: false });
    });
  }
}
