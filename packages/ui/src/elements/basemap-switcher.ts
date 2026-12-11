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

function renderSwatchArt(id: string): string {
  const key = id.toLowerCase();
  if (key === "dark") {
    return `<svg viewBox="0 0 36 36" aria-hidden="true"><rect width="36" height="36" fill="#16212c"/><path d="M0 13 L15 11 L24 22 L36 19" stroke="#2f4558" stroke-width="2" fill="none"/><path d="M11 0 L15 11 L13 36" stroke="#293d4f" stroke-width="1.5" fill="none"/><circle cx="22" cy="14" r="3" fill="#27b4d4" opacity="0.7"/></svg>`;
  }
  if (key === "terrain") {
    return `<svg viewBox="0 0 36 36" aria-hidden="true"><rect width="36" height="36" fill="#dfe7d6"/><path d="M0 24 Q10 15 19 21 T36 16 L36 36 L0 36 Z" fill="#c7d8bb"/><path d="M0 11 Q13 7 23 13 T36 9" stroke="#9eb392" stroke-width="1.4" fill="none"/><path d="M6 0 L14 19 L28 36" stroke="#c89e68" stroke-width="1.5" fill="none"/></svg>`;
  }
  if (key === "satellite") {
    return `<svg viewBox="0 0 36 36" aria-hidden="true"><rect width="36" height="36" fill="#102536"/><path d="M8 6 Q20 2 30 12 Q34 24 22 32 Q10 30 6 19 Z" fill="#2d5a3c"/><path d="M14 11 Q21 9 25 17 Q22 25 14 23 Z" fill="#467647" opacity="0.85"/><path d="M18 14 Q22 15 21 20" stroke="#7d9d62" stroke-width="2" fill="none"/></svg>`;
  }
  return `<svg viewBox="0 0 36 36" aria-hidden="true"><rect width="36" height="36" fill="#dce6ec"/><path d="M6 4 Q22 2 31 12 Q35 25 22 33 Q9 31 5 18 Z" fill="#f3f5f3"/><path d="M8 14 L22 12 L29 22" stroke="#c5d0d7" stroke-width="1.6" fill="none"/><path d="M16 5 L18 31" stroke="#cbd5dc" stroke-width="1.4" fill="none"/></svg>`;
}

/**
 * `<honua-basemap-switcher>` — Declarative basemap toggle (`daylight` / `dark` / `terrain` / `satellite`
 * or custom presets) synced reactively to `ExplorationContext.basemap` and `<honua-map>`.
 * Renders as a compact corner thumbnail + popover when placed inside `<honua-map>` (or with `compact`),
 * and as an inline segmented bar in panels/toolbars (or with `variant="bar"`).
 */
export class HonuaBasemapSwitcherElement extends HonuaBaseElement {
  static readonly observedAttributes = [
    "presets",
    "value",
    "label",
    "position",
    "compact",
    "variant",
    ...HONUA_COUPLING_ATTRIBUTES,
    "source",
    "for",
    "exploration",
    "map",
  ] as const;

  private popoverOpen = false;
  private readonly onDocumentClick = (ev: MouseEvent) => {
    if (!this.popoverOpen) return;
    if (ev.target instanceof Node && !this.contains(ev.target)) {
      this.popoverOpen = false;
      this.syncPopoverState();
    }
  };
  private readonly onDocumentKeyDown = (ev: KeyboardEvent) => {
    if (this.popoverOpen && ev.key === "Escape") {
      this.popoverOpen = false;
      this.syncPopoverState();
    }
  };

  constructor() {
    super("basemap-switcher");
  }

  private isCompactMode(): boolean {
    const variant = this.getAttribute("variant")?.toLowerCase();
    if (variant === "bar") return false;
    if (variant === "compact" || (this.hasAttribute("compact") && this.getAttribute("compact") !== "false")) {
      return true;
    }
    return Boolean(this.closest(".honua-map-overlay, honua-map"));
  }

  private syncPopoverState(): void {
    const trigger = this.querySelector<HTMLButtonElement>(".honua-basemap-trigger");
    const popover = this.querySelector<HTMLElement>(".honua-basemap-popover");
    if (trigger) trigger.setAttribute("aria-expanded", this.popoverOpen ? "true" : "false");
    if (popover) popover.hidden = !this.popoverOpen;
  }

  protected override onConnected(): void {
    document.addEventListener("click", this.onDocumentClick);
    document.addEventListener("keydown", this.onDocumentKeyDown);
    const initial = this.getAttribute("value");
    if (initial && this.explorationContext) {
      this.explorationContext.setBasemap(initial, { actorId: this.actorId });
    }
  }

  protected override onDisconnected(): void {
    document.removeEventListener("click", this.onDocumentClick);
    document.removeEventListener("keydown", this.onDocumentKeyDown);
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
    const activePreset =
      presets.find((p) => p.id === active || (p.id === "light" && active === "daylight")) ?? presets[0];

    if (this.isCompactMode()) {
      const swatchHtml = presets
        .map((p) => {
          const isCurrent = p.id === active || (p.id === "light" && active === "daylight");
          return `
            <button
              type="button"
              class="honua-basemap-tile${isCurrent ? " is-active" : ""}"
              role="radio"
              aria-checked="${isCurrent ? "true" : "false"}"
              data-basemap="${escapeHtml(p.id)}"
            >
              <span class="honua-basemap-swatch">${renderSwatchArt(p.id)}</span>
              <span class="honua-basemap-tile-label">${escapeHtml(p.label)}</span>
            </button>
          `;
        })
        .join("");

      this.innerHTML = `
        <div class="honua-basemap-compact">
          <button
            type="button"
            class="honua-basemap-trigger"
            aria-haspopup="true"
            aria-expanded="${this.popoverOpen ? "true" : "false"}"
            aria-label="Basemap: ${escapeHtml(activePreset?.label ?? "Daylight")}"
            title="Basemap: ${escapeHtml(activePreset?.label ?? "Daylight")}"
          >
            <span class="honua-basemap-trigger-swatch">${renderSwatchArt(activePreset?.id ?? "daylight")}</span>
          </button>
          <div class="honua-basemap-popover" role="radiogroup" aria-label="${escapeHtml(label ?? "Basemap style")}"${this.popoverOpen ? "" : " hidden"}>
            ${swatchHtml}
          </div>
        </div>
      `;

      const trigger = this.querySelector<HTMLButtonElement>(".honua-basemap-trigger");
      trigger?.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.popoverOpen = !this.popoverOpen;
        this.syncPopoverState();
      });

      this.querySelectorAll<HTMLButtonElement>("button[data-basemap]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const next = btn.dataset.basemap;
          this.popoverOpen = false;
          this.syncPopoverState();
          if (next && this.explorationContext && this.canPublish("basemap")) {
            this.explorationContext.setBasemap(next, { actorId: this.actorId });
          }
        });
      });
      return;
    }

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
