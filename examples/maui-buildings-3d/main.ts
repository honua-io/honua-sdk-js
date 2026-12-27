import "maplibre-gl/dist/maplibre-gl.css";
import { type HonuaExplorationElement, defineHonuaElements, ensureHonuaTheme } from "@honua/ui";
import { DISTRICTS, visualizationFor } from "./config.js";
import { syncServerLinks, wireHudAndRegistryToggles, wireProvenancePopover } from "./dom.js";
import { getActiveBBox, loadDistrictAndFrame, reloadDistrict } from "./loader.js";
import {
  getPanelViewState,
  renderHud,
  setActiveDistrictButton,
  setActiveDistrictState,
  wireViewAndColorControls,
} from "./panel.js";

function applyTheme(exploration: HonuaExplorationElement, btn: HTMLButtonElement, next: "light" | "dark"): void {
  const mapEl = document.querySelector("honua-map");
  const moonIcon = btn.querySelector<SVGElement>('[data-theme-icon="moon"]');
  const sunIcon = btn.querySelector<SVGElement>('[data-theme-icon="sun"]');
  exploration.setAttribute("theme", next);
  document.documentElement.setAttribute("data-honua-theme", next);
  const currentBasemap = mapEl?.getAttribute("basemap");
  if (currentBasemap === "paper" || currentBasemap === "daylight" || currentBasemap === "dark") {
    mapEl?.setAttribute("basemap", next === "dark" ? "dark" : "paper");
  }
  const isDark = next === "dark";
  btn.setAttribute("aria-pressed", String(isDark));
  btn.setAttribute("aria-label", isDark ? "Switch to light theme" : "Switch to dark theme");
  moonIcon?.toggleAttribute("hidden", isDark);
  sunIcon?.toggleAttribute("hidden", !isDark);
  const { viewMode, colorMode } = getPanelViewState();
  if (exploration.context.getSnapshot().allFeatures.length > 0) {
    exploration.context.setVisualization(visualizationFor(viewMode, colorMode, next));
  }
  renderHud(exploration);
}

function wireThemeToggle(exploration: HonuaExplorationElement | null): void {
  const btn = document.querySelector<HTMLButtonElement>("[data-theme-toggle]");
  if (!btn || !exploration) return;
  btn.addEventListener("click", () => {
    const current = exploration.getAttribute("theme") === "dark" ? "dark" : "light";
    applyTheme(exploration, btn, current === "dark" ? "light" : "dark");
  });
}

function wireDistrictButtons(exploration: HonuaExplorationElement | null): void {
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-district-btn]")) {
    btn.addEventListener("click", () => {
      const preset = DISTRICTS.find((d) => d.id === btn.dataset.districtBtn);
      if (!preset) return;
      setActiveDistrictState(preset.label, preset);
      setActiveDistrictButton(preset.id, preset.label);
      void loadDistrictAndFrame({ exploration, bbox: preset.bbox, label: preset.label, preset });
    });
  }
}

function wireExtentAndRetry(exploration: HonuaExplorationElement | null): void {
  document.querySelector<HTMLButtonElement>("[data-query-extent-btn]")?.addEventListener("click", () => {
    const ext = exploration?.context.getSnapshot().extent;
    if (!ext) return;
    setActiveDistrictState("Visible map area");
    setActiveDistrictButton(null, "Visible map area");
    void reloadDistrict({ exploration, bbox: ext, label: "Visible map area", preset: null });
  });
  const retry = () => {
    const { districtLabel } = getPanelViewState();
    void reloadDistrict({ exploration, bbox: getActiveBBox(), label: districtLabel, preset: null });
  };
  document.querySelector<HTMLButtonElement>("[data-refresh-btn]")?.addEventListener("click", retry);
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-retry-btn]")) {
    btn.addEventListener("click", retry);
  }
}

function init(): void {
  ensureHonuaTheme();
  defineHonuaElements();
  syncServerLinks();
  wireProvenancePopover();
  wireHudAndRegistryToggles();

  const exploration = document.querySelector<HonuaExplorationElement>("honua-exploration");
  wireViewAndColorControls(exploration);
  wireThemeToggle(exploration);
  if (exploration) {
    exploration.context.subscribe(() => renderHud(exploration));
  }
  wireDistrictButtons(exploration);
  wireExtentAndRetry(exploration);
  void loadDistrictAndFrame({
    exploration,
    bbox: DISTRICTS[0].bbox,
    label: DISTRICTS[0].label,
    preset: DISTRICTS[0],
  });
}

init();
