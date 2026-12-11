import { escapeHtml } from "@honua/sdk";
import { formatLabel } from "../format.js";
import type { ExplorationSnapshot } from "../types.js";
import { HONUA_COUPLING_ATTRIBUTES, HonuaBaseElement } from "./base.js";

const DEFAULT_BASEMAPS: readonly { readonly id: string; readonly label: string }[] = [
  { id: "daylight", label: "Daylight" },
  { id: "dark", label: "Dark" },
  { id: "terrain", label: "Terrain" },
  { id: "satellite", label: "Satellite" },
];

function parseBasemapPresets(attr: string | null): readonly { readonly id: string; readonly label: string }[] {
  if (!attr) return DEFAULT_BASEMAPS;
  const items = attr
    .split(",")
    .map((token) => token.trim())
    .filter((token) => token.length > 0)
    .map((token) => {
      const colonIdx = token.indexOf(":");
      if (colonIdx > 0 && !token.startsWith("http")) {
        return { id: token.slice(0, colonIdx).trim(), label: token.slice(colonIdx + 1).trim() };
      }
      return { id: token, label: formatLabel(token) };
    });
  return items.length > 0 ? items : DEFAULT_BASEMAPS;
}

/**
 * `<honua-basemap-switcher>` — Declarative basemap segmented toggle (`daylight` / `dark` / `terrain` / `satellite`
 * or custom presets) synced reactively to `ExplorationContext.basemap` and `<honua-map>`.
 */
export class HonuaBasemapSwitcherElement extends HonuaBaseElement {
  static readonly observedAttributes = [
    "presets",
    "value",
    "label",
    "position",
    ...HONUA_COUPLING_ATTRIBUTES,
    "source",
    "for",
    "exploration",
    "map",
  ] as const;

  constructor() {
    super("basemap-switcher");
  }

  protected override onConnected(): void {
    const initial = this.getAttribute("value");
    if (initial && this.explorationContext) {
      this.explorationContext.setBasemap(initial, { actorId: this.actorId });
    }
  }

  override attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue || !this.isConnected) return;
    if (name === "value" && newValue && this.explorationContext) {
      this.explorationContext.setBasemap(newValue, { actorId: this.actorId });
    }
    super.attributeChangedCallback(name, oldValue, newValue);
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    const presets = parseBasemapPresets(this.getAttribute("presets"));
    const label = this.getAttribute("label");
    const active = snapshot.basemap === "light" ? "daylight" : snapshot.basemap;

    const buttonsHtml = presets
      .map((p) => {
        const isCurrent = p.id === active || (p.id === "light" && active === "daylight");
        return `
          <button
            type="button"
            class="honua-seg-btn${isCurrent ? " is-active" : ""}"
            role="radio"
            aria-checked="${isCurrent ? "true" : "false"}"
            data-basemap="${escapeHtml(p.id)}"
          >${escapeHtml(p.label)}</button>
        `;
      })
      .join("");

    this.innerHTML = `
      <div class="honua-basemap-bar">
        ${label ? `<span class="honua-panel-meta">${escapeHtml(label)}</span>` : ""}
        <div class="honua-segmented" role="radiogroup" aria-label="${escapeHtml(label ?? "Basemap style")}">
          ${buttonsHtml}
        </div>
      </div>
    `;

    this.querySelectorAll<HTMLButtonElement>("button[data-basemap]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const next = btn.dataset.basemap;
        if (next && this.explorationContext && this.canPublish("basemap")) {
          this.explorationContext.setBasemap(next, { actorId: this.actorId });
        }
      });
    });
  }
}
