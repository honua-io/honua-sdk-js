import type { HonuaExplorationElement, HonuaMapElement } from "@honua/ui";
import {
  LENSES,
  type LensId,
  type SunSettings,
  TRANSECTS,
  type ThemeMode,
  type TransectPreset,
  type TransectProfile,
  buildProfileCsv,
  buildProfileGeoJson,
} from "./terrain-config.js";

export interface TerrainUiActions {
  readonly getSun: () => SunSettings;
  readonly getSplitPercent: () => number;
  readonly getTheme: () => ThemeMode;
  readonly getProfile: () => TransectProfile | null;
  readonly onLensChange: (lens: LensId) => void;
  readonly onSunChange: (next: SunSettings) => void;
  readonly onOpacityChange: (opacity: number) => void;
  readonly onSplitToggle: () => void;
  readonly onSplitPercent: (pct: number) => void;
  readonly onLosToggle: () => void;
  readonly onSelectPreset: (preset: TransectPreset) => void;
  readonly onToggleDraw: () => void;
  readonly onCancelDraw: () => void;
  readonly onRefreshView: () => void;
  readonly onRetryAll: () => void;
  readonly onThemeChange: (next: ThemeMode) => void;
}

function triggerDownload(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function wireCurtainDrag(actions: TerrainUiActions): void {
  const stage = document.querySelector<HTMLElement>("[data-map-stage]");
  const divider = document.querySelector<HTMLElement>("[data-curtain-divider]");
  if (!stage || !divider) return;
  let dragging = false;

  const updateFromClientX = (clientX: number) => {
    const rect = stage.getBoundingClientRect();
    const pct = ((clientX - rect.left) / Math.max(1, rect.width)) * 100;
    actions.onSplitPercent(Math.max(10, Math.min(90, pct)));
  };
  divider.addEventListener("pointerdown", (ev) => {
    dragging = true;
    divider.setPointerCapture(ev.pointerId);
    updateFromClientX(ev.clientX);
  });
  divider.addEventListener("pointermove", (ev) => {
    if (dragging) updateFromClientX(ev.clientX);
  });
  divider.addEventListener("pointerup", () => {
    dragging = false;
  });
  divider.addEventListener("keydown", (ev) => {
    if (ev.key !== "ArrowLeft" && ev.key !== "ArrowRight") return;
    ev.preventDefault();
    const delta = ev.key === "ArrowRight" ? 5 : -5;
    actions.onSplitPercent(Math.max(10, Math.min(90, actions.getSplitPercent() + delta)));
  });
}

function wireSunControls(actions: TerrainUiActions): void {
  const updateSun = (patch: Partial<SunSettings>) => {
    const next = { ...actions.getSun(), ...patch };
    const readout = document.querySelector<HTMLElement>("[data-sun-readout]");
    if (readout) readout.textContent = `${next.azimuth}° · ${next.altitude}° · ${next.zFactor.toFixed(1)}×`;
    actions.onSunChange(next);
  };
  document.querySelector<HTMLInputElement>("[data-sun-azimuth]")?.addEventListener("input", (e) => {
    const val = Number((e.target as HTMLInputElement).value);
    const el = document.querySelector<HTMLElement>("[data-sun-az-val]");
    if (el) el.textContent = `${val}°`;
    updateSun({ azimuth: val });
  });
  document.querySelector<HTMLInputElement>("[data-sun-altitude]")?.addEventListener("input", (e) => {
    const val = Number((e.target as HTMLInputElement).value);
    const el = document.querySelector<HTMLElement>("[data-sun-alt-val]");
    if (el) el.textContent = `${val}°`;
    updateSun({ altitude: val });
  });
  document.querySelector<HTMLInputElement>("[data-sun-zfactor]")?.addEventListener("input", (e) => {
    const val = Number((e.target as HTMLInputElement).value);
    const el = document.querySelector<HTMLElement>("[data-sun-z-val]");
    if (el) el.textContent = `${val.toFixed(1)}×`;
    updateSun({ zFactor: val });
  });
}

function wireProvenancePopover(): void {
  const trigger = document.querySelector<HTMLButtonElement>("[data-provenance-btn]");
  const popover = document.querySelector<HTMLElement>("[data-provenance-popover]");
  const closeBtn = document.querySelector<HTMLButtonElement>("[data-provenance-close]");
  if (!trigger || !popover) return;
  const setOpen = (mode: "open" | "closed") => {
    popover.hidden = mode === "closed";
    trigger.setAttribute("aria-expanded", String(mode === "open"));
  };
  trigger.addEventListener("click", (e) => {
    e.stopPropagation();
    setOpen(popover.hidden ? "open" : "closed");
  });
  closeBtn?.addEventListener("click", () => setOpen("closed"));
  document.addEventListener("click", (e) => {
    if (!popover.hidden && !popover.contains(e.target as Node) && !trigger.contains(e.target as Node)) {
      setOpen("closed");
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !popover.hidden) {
      setOpen("closed");
      trigger.focus();
    }
  });
}

function wireThemeAndProfileButtons(actions: TerrainUiActions): void {
  const themeBtn = document.querySelector<HTMLButtonElement>("[data-theme-toggle]");
  const moonIcon = themeBtn?.querySelector<SVGElement>('[data-theme-icon="moon"]');
  const sunIcon = themeBtn?.querySelector<SVGElement>('[data-theme-icon="sun"]');
  themeBtn?.addEventListener("click", () => {
    const next: ThemeMode = actions.getTheme() === "dark" ? "light" : "dark";
    const isDark = next === "dark";
    document.querySelector<HonuaExplorationElement>("honua-exploration")?.setAttribute("theme", next);
    document.documentElement.setAttribute("data-honua-theme", next);
    document.querySelector<HonuaMapElement>("honua-map")?.setAttribute("basemap", isDark ? "dark" : "paper");
    themeBtn.setAttribute("aria-pressed", String(isDark));
    themeBtn.setAttribute("aria-label", isDark ? "Switch to light theme" : "Switch to dark theme");
    moonIcon?.toggleAttribute("hidden", isDark);
    sunIcon?.toggleAttribute("hidden", !isDark);
    actions.onThemeChange(next);
  });

  document.querySelector<HTMLButtonElement>("[data-dock-collapse]")?.addEventListener("click", (e) => {
    const body = document.querySelector<HTMLElement>("[data-profile-body]");
    const btn = e.currentTarget as HTMLButtonElement;
    if (!body) return;
    const nextHidden = !body.hidden;
    body.hidden = nextHidden;
    btn.setAttribute("aria-expanded", String(!nextHidden));
    btn.textContent = nextHidden ? "Show" : "Hide";
  });

  document.querySelector<HTMLButtonElement>("[data-export-csv]")?.addEventListener("click", () => {
    const profile = actions.getProfile();
    if (profile) triggerDownload("maui-elevation-profile.csv", buildProfileCsv(profile), "text/csv");
  });
  document.querySelector<HTMLButtonElement>("[data-export-geojson]")?.addEventListener("click", () => {
    const profile = actions.getProfile();
    if (profile) {
      triggerDownload("maui-elevation-profile.geojson", buildProfileGeoJson(profile), "application/geo+json");
    }
  });
}

export function syncCurtainDom(options: {
  readonly splitMode: "on" | "off";
  readonly splitPercent: number;
  readonly lensLabel: string;
}): void {
  const overlay = document.querySelector<HTMLElement>("[data-curtain-overlay]");
  const divider = document.querySelector<HTMLElement>("[data-curtain-divider]");
  const leftLabel = document.querySelector<HTMLElement>("[data-curtain-left-label]");
  const toggleBtn = document.querySelector<HTMLButtonElement>("[data-split-toggle]");
  const active = options.splitMode === "on";
  if (overlay) overlay.hidden = !active;
  if (divider) {
    divider.style.left = `${options.splitPercent}%`;
    divider.setAttribute("aria-valuenow", String(Math.round(options.splitPercent)));
  }
  if (leftLabel) leftLabel.textContent = options.lensLabel;
  if (toggleBtn) {
    toggleBtn.setAttribute("aria-pressed", String(active));
    toggleBtn.textContent = active ? "On" : "Off";
  }
}

export function bindServerLinks(server: string): void {
  const host = new URL(server).host;
  const linkMap: readonly [string, string, string?][] = [
    ["[data-server-link]", server, host],
    ['[data-door-link="ogc"]', `${server}/ogc/maps/collections/7?f=json`],
    ['[data-door-link="imageserver"]', `${server}/rest/services/maui-terrain/ImageServer?f=json`],
    ["[data-error-link]", `${server}/rest/services/maui-terrain/ImageServer?f=json`],
  ];
  for (const [sel, href, text] of linkMap) {
    const el = document.querySelector<HTMLAnchorElement>(sel);
    if (!el) continue;
    el.href = href;
    if (text) el.textContent = text;
  }
}

function wireLensAndRasterControls(actions: TerrainUiActions): void {
  const lensMeta = document.querySelector<HTMLElement>("[data-lens-meta]");
  const sunPanel = document.querySelector<HTMLElement>("[data-sun-panel]");
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-lens-btn]")) {
    btn.addEventListener("click", () => {
      const next = btn.dataset.lensBtn as LensId | undefined;
      if (!next || !LENSES[next]) return;
      for (const b of document.querySelectorAll<HTMLButtonElement>("[data-lens-btn]")) {
        b.setAttribute("aria-pressed", String(b.dataset.lensBtn === next));
      }
      if (lensMeta) lensMeta.textContent = LENSES[next].shortMeta;
      if (sunPanel) sunPanel.hidden = next !== "sunshade";
      actions.onLensChange(next);
    });
  }

  document.querySelector<HTMLInputElement>("[data-raster-opacity]")?.addEventListener("input", (e) => {
    const pct = Number((e.target as HTMLInputElement).value);
    const valEl = document.querySelector<HTMLElement>("[data-raster-opacity-val]");
    if (valEl) valEl.textContent = `${pct}%`;
    actions.onOpacityChange(pct / 100);
  });
}

export function wireTerrainControls(actions: TerrainUiActions): void {
  wireProvenancePopover();
  wireCurtainDrag(actions);
  wireSunControls(actions);
  wireThemeAndProfileButtons(actions);
  wireLensAndRasterControls(actions);

  document.querySelector<HTMLButtonElement>("[data-split-toggle]")?.addEventListener("click", actions.onSplitToggle);
  document.querySelector<HTMLButtonElement>("[data-los-toggle]")?.addEventListener("click", actions.onLosToggle);

  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-transect-btn]")) {
    btn.addEventListener("click", () => {
      const preset = TRANSECTS.find((t) => t.id === btn.dataset.transectBtn);
      if (preset) actions.onSelectPreset(preset);
    });
  }
  document
    .querySelector<HTMLButtonElement>("[data-draw-transect-btn]")
    ?.addEventListener("click", actions.onToggleDraw);
  document.querySelector<HTMLButtonElement>("[data-cancel-draw-btn]")?.addEventListener("click", actions.onCancelDraw);
  document
    .querySelector<HTMLButtonElement>("[data-refresh-view-btn]")
    ?.addEventListener("click", actions.onRefreshView);
  document.querySelector<HTMLButtonElement>("[data-refresh-btn]")?.addEventListener("click", actions.onRetryAll);
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-retry-btn]")) {
    btn.addEventListener("click", actions.onRetryAll);
  }
}
