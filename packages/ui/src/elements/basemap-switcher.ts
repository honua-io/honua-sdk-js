import { escapeHtml } from "@honua/sdk";
import { formatLabel } from "../format.js";
import type { ExplorationSnapshot } from "../types.js";
import { HONUA_COUPLING_ATTRIBUTES, HonuaBaseElement } from "./base.js";

const DEFAULT_BASEMAPS: readonly { readonly id: string; readonly label: string }[] = [
  { id: "daylight", label: "Daylight" },
  { id: "paper", label: "Paper" },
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

const SWATCH_ART: Record<string, [string, string]> = {
  dark: [
    "#16212c",
    `<path d="M0 13L36 19M13 0V36" stroke="#2f4558" stroke-width="2"/><circle cx="22" cy="14" r="3" fill="#27b4d4"/>`,
  ],
  terrain: ["#dfe7d6", `<path d="M0 24Q18 14 36 16V36H0Z" fill="#c7d8bb"/>`],
  satellite: [
    "#102536",
    `<circle cx="18" cy="18" r="11" fill="#2d5a3c"/><circle cx="20" cy="16" r="5" fill="#467647"/>`,
  ],
  paper: [
    "#f3efe6",
    `<path d="M0 24Q16 20 36 27V36H0Z" fill="#dde4e7"/><path d="M6 10L30 18M15 4L17 30" stroke="#cfc7b6" stroke-width="1.2"/>`,
  ],
  daylight: [
    "#dce6ec",
    `<circle cx="18" cy="18" r="12" fill="#f3f5f3"/><path d="M8 14L29 22M16 5L18 31" stroke="#c5d0d7" stroke-width="1.5"/>`,
  ],
};

function renderSwatchArt(id: string): string {
  const [bg, art] = SWATCH_ART[id.toLowerCase()] ?? SWATCH_ART.daylight;
  return `<svg viewBox="0 0 36 36" aria-hidden="true"><rect width="36" height="36" fill="${bg}"/>${art}</svg>`;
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
  ] as const;

  private open = false;
  private readonly onDocClick = (ev: MouseEvent) => {
    if (!this.open) return;
    if (ev.target instanceof Node && !this.contains(ev.target)) {
      this.open = false;
      this.syncPop();
    }
  };
  private readonly onDocKey = (ev: KeyboardEvent) => {
    if (this.open && ev.key === "Escape") {
      this.open = false;
      this.syncPop();
    }
  };

  constructor() {
    super("basemap-switcher");
  }

  private isCompact(): boolean {
    const v = this.ga("variant")?.toLowerCase();
    if (v === "bar") return false;
    if (v === "compact" || (this.hasAttribute("compact") && this.ga("compact") !== "false")) return true;
    return Boolean(this.closest(".honua-map-overlay, honua-map"));
  }

  private syncPop(): void {
    this.querySelector<HTMLButtonElement>(".honua-basemap-trigger")?.setAttribute("aria-expanded", String(this.open));
    const pop = this.querySelector<HTMLElement>(".honua-basemap-popover");
    if (pop) pop.hidden = !this.open;
  }

  protected override onConnected(): void {
    document.addEventListener("click", this.onDocClick);
    document.addEventListener("keydown", this.onDocKey);
    const initial = this.ga("value");
    if (initial) this.cx?.setBasemap(initial, this.ao);
  }

  protected override onDisconnected(): void {
    document.removeEventListener("click", this.onDocClick);
    document.removeEventListener("keydown", this.onDocKey);
  }

  override attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue || !this.isConnected) return;
    if (name === "value" && newValue) this.cx?.setBasemap(newValue, this.ao);
    super.attributeChangedCallback(name, oldValue, newValue);
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    const presets = parseBasemapPresets(this.ga("presets"));
    const label = this.ga("label");
    const active = snapshot.basemap === "light" ? "daylight" : snapshot.basemap;
    const isCur = (id: string) => id === active || (id === "light" && active === "daylight");
    const activePreset = presets.find((p) => isCur(p.id)) ?? presets[0];

    if (this.isCompact()) {
      const swatchHtml = presets
        .map((p) => {
          const cur = isCur(p.id);
          return `<button type="button" class="honua-basemap-tile${cur ? " is-active" : ""}" role="radio" aria-checked="${cur}" data-basemap="${escapeHtml(p.id)}"><span class="honua-basemap-swatch">${renderSwatchArt(p.id)}</span><span class="honua-basemap-tile-label">${escapeHtml(p.label)}</span></button>`;
        })
        .join("");
      const lbl = escapeHtml(activePreset?.label ?? "Daylight");
      this.innerHTML = `<div class="honua-basemap-compact"><button type="button" class="honua-basemap-trigger" aria-haspopup="true" aria-expanded="${this.open}" aria-label="Basemap: ${lbl}" title="Basemap: ${lbl}"><span class="honua-basemap-swatch">${renderSwatchArt(activePreset?.id ?? "daylight")}</span></button><div class="honua-basemap-popover" role="radiogroup" aria-label="${escapeHtml(label ?? "Basemap style")}"${this.open ? "" : " hidden"}>${swatchHtml}</div></div>`;
      this.on(".honua-basemap-trigger", (_el, ev) => {
        ev.stopPropagation();
        this.open = !this.open;
        this.syncPop();
      });
    } else {
      const btns = presets
        .map((p) => {
          const cur = isCur(p.id);
          return `<button type="button" class="honua-seg-btn${cur ? " is-active" : ""}" role="radio" aria-checked="${cur}" data-basemap="${escapeHtml(p.id)}">${escapeHtml(p.label)}</button>`;
        })
        .join("");
      this.innerHTML = `<div class="honua-basemap-bar">${label ? `<span class="honua-panel-meta">${escapeHtml(label)}</span>` : ""}<div class="honua-segmented" role="radiogroup" aria-label="${escapeHtml(label ?? "Basemap style")}">${btns}</div></div>`;
    }
    this.on<HTMLButtonElement>("button[data-basemap]", (btn) => {
      if (this.open) {
        this.open = false;
        this.syncPop();
      }
      if (btn.dataset.basemap && this.canPublish("basemap")) this.cx?.setBasemap(btn.dataset.basemap, this.ao);
    });
  }
}
