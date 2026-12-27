import type { HonuaExplorationElement, HonuaMapElement } from "@honua/ui";
import type { BBox, Feature, Geometry } from "geojson";
import type { MapLibreRuntime } from "./imagery-layer.js";
import { setVerificationState } from "./render.js";
import { type CoastalProperties, SECTORS, type SectorSpec, type ThemeMode } from "./sectors.js";

export interface UiHandlers {
  readonly exploration: HonuaExplorationElement;
  readonly mapEl: HonuaMapElement | null;
  readonly getTheme: () => ThemeMode;
  readonly onThemeChange: (next: ThemeMode) => void;
  readonly onImageryToggle: () => void;
  readonly onImageryOpacity: (opacity: number) => void;
  readonly onSelectSector: (sector: SectorSpec) => void;
  readonly onQueryExtent: (bbox: BBox) => void;
  readonly onClearTier: () => void;
  readonly onRetry: () => void;
  readonly onMapClick: (
    coords: readonly [number, number],
    selected: Feature<Geometry | null, CoastalProperties> | null,
  ) => void;
  readonly onCustomLayerSync: () => void;
}

export function wireProvenancePopover(): void {
  const trigger = document.querySelector<HTMLButtonElement>("[data-provenance-btn]");
  const popover = document.querySelector<HTMLElement>("[data-provenance-popover]");
  const closeBtn = document.querySelector<HTMLButtonElement>("[data-provenance-close]");
  if (!trigger || !popover) return;
  const setVisibility = (mode: "open" | "closed") => {
    popover.hidden = mode === "closed";
    trigger.setAttribute("aria-expanded", String(mode === "open"));
  };
  trigger.addEventListener("click", (e) => {
    e.stopPropagation();
    setVisibility(popover.hidden ? "open" : "closed");
  });
  closeBtn?.addEventListener("click", () => setVisibility("closed"));
  document.addEventListener("click", (e) => {
    if (!popover.hidden && !popover.contains(e.target as Node) && !trigger.contains(e.target as Node)) {
      setVisibility("closed");
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !popover.hidden) {
      setVisibility("closed");
      trigger.focus();
    }
  });
}

function wireThemeButton(handlers: UiHandlers): void {
  const themeBtn = document.querySelector<HTMLButtonElement>("[data-theme-toggle]");
  const moonIcon = themeBtn?.querySelector<SVGElement>('[data-theme-icon="moon"]');
  const sunIcon = themeBtn?.querySelector<SVGElement>('[data-theme-icon="sun"]');
  themeBtn?.addEventListener("click", () => {
    const next: ThemeMode = handlers.getTheme() === "dark" ? "light" : "dark";
    const isDark = next === "dark";
    handlers.exploration.setAttribute("theme", next);
    document.documentElement.setAttribute("data-honua-theme", next);
    handlers.mapEl?.setAttribute("basemap", isDark ? "dark" : "paper");
    themeBtn.setAttribute("aria-pressed", String(isDark));
    themeBtn.setAttribute("aria-label", isDark ? "Switch to light theme" : "Switch to dark theme");
    moonIcon?.toggleAttribute("hidden", isDark);
    sunIcon?.toggleAttribute("hidden", !isDark);
    handlers.onThemeChange(next);
  });
}

function wireImageryControls(handlers: UiHandlers): void {
  const toggleBtn = document.querySelector<HTMLButtonElement>("[data-imagery-toggle]");
  const opacityRange = document.querySelector<HTMLInputElement>("[data-imagery-opacity]");
  const opacityVal = document.querySelector<HTMLElement>("[data-imagery-opacity-val]");

  toggleBtn?.addEventListener("click", () => handlers.onImageryToggle());
  opacityRange?.addEventListener("input", () => {
    const pct = Number(opacityRange.value);
    if (!Number.isFinite(pct)) return;
    if (opacityVal) opacityVal.textContent = `${pct}%`;
    handlers.onImageryOpacity(pct / 100);
  });
}

export function wireCoastalEvents(handlers: UiHandlers): void {
  wireProvenancePopover();
  wireThemeButton(handlers);
  wireImageryControls(handlers);

  let clickBound = false;
  handlers.mapEl?.registerCustomLayers((rawMap) => {
    const map = rawMap as unknown as MapLibreRuntime;
    handlers.onCustomLayerSync();
    if (clickBound || !map.on) return;
    clickBound = true;
    map.on("click", (ev) => {
      if (!ev?.lngLat) return;
      const selected = handlers.exploration.context.getSnapshot().selectedFeature as Feature<
        Geometry | null,
        CoastalProperties
      > | null;
      handlers.onMapClick([ev.lngLat.lng, ev.lngLat.lat], selected);
    });
  });

  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-sector-btn]")) {
    btn.addEventListener("click", () => {
      const sector = SECTORS.find((s) => s.id === btn.dataset.sectorBtn);
      if (sector) handlers.onSelectSector(sector);
    });
  }
  document.querySelector<HTMLButtonElement>("[data-query-extent-btn]")?.addEventListener("click", () => {
    const extent = handlers.exploration.context.getSnapshot().extent;
    if (extent) handlers.onQueryExtent(extent);
  });
  document
    .querySelector<HTMLButtonElement>("[data-clear-tier-filter]")
    ?.addEventListener("click", handlers.onClearTier);
  document.querySelector<HTMLButtonElement>("[data-refresh-btn]")?.addEventListener("click", handlers.onRetry);
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-retry-btn]")) {
    btn.addEventListener("click", handlers.onRetry);
  }
}

export function updateVerificationBanner(ogcCount: number | null, geoCount: number | null, chosenCount: number): void {
  const fallbackToast = document.querySelector<HTMLElement>("[data-fallback-toast]");
  const fallbackText = document.querySelector<HTMLElement>("[data-fallback-text]");
  if (ogcCount === null && geoCount !== null) {
    setVerificationState(
      "warn",
      `OGC unreachable — showing GeoServices REST (${chosenCount.toLocaleString()} zones).`,
      "Fallback",
    );
    if (fallbackToast && fallbackText) {
      fallbackText.textContent = `OGC API Features failed — displaying ${chosenCount.toLocaleString()} live zones from GeoServices REST.`;
      fallbackToast.hidden = false;
    }
    return;
  }
  if (ogcCount !== null && geoCount === null) {
    setVerificationState(
      "warn",
      `OGC live (${chosenCount.toLocaleString()} zones); GeoServices unavailable.`,
      "Partial",
    );
    return;
  }
  const parity = ogcCount !== null && geoCount !== null && ogcCount === geoCount;
  setVerificationState(
    parity ? "ok" : "warn",
    parity
      ? `Verified: both protocols returned ${chosenCount.toLocaleString()} identical coastal zones.`
      : `Both protocols responded (OGC ${ogcCount ?? 0}, GeoServices ${geoCount ?? 0}).`,
    parity ? "Verified" : "Drift",
  );
}

export function showLoadError(ogcErr: string, geoErr: string): void {
  const loadingOverlay = document.querySelector<HTMLElement>("[data-loading-overlay]");
  const errorOverlay = document.querySelector<HTMLElement>("[data-error-overlay]");
  const errorDetail = document.querySelector<HTMLElement>("[data-error-detail]");
  document.body.dataset.state = "error";
  if (loadingOverlay) loadingOverlay.hidden = true;
  if (errorOverlay) errorOverlay.hidden = false;
  if (errorDetail) errorDetail.textContent = `OGC API Features: ${ogcErr}. GeoServices REST: ${geoErr}.`;
  setVerificationState("error", "Both live endpoints failed to respond.", "Offline");
}
