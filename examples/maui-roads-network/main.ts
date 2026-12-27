import "maplibre-gl/dist/maplibre-gl.css";
import { type HonuaExplorationElement, defineHonuaElements, ensureHonuaTheme } from "@honua/ui";
import { CORRIDORS, jurisdictionColorsFor } from "./config.js";
import { syncServerLinks, wireDockToggle, wireProvenancePopover } from "./dom.js";
import { getActiveCorridorState, loadCorridorAndFrame, reloadCorridor, setActiveCorridorLabel } from "./loader.js";
import { renderScopeAndFeatured, setActiveCorridorButton } from "./panel.js";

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
  if (exploration.context.getSnapshot().allFeatures.length > 0) {
    exploration.context.setVisualization({
      kind: "categorical",
      field: "jurisdiction",
      categories: jurisdictionColorsFor(next),
    });
  }
  renderScopeAndFeatured(exploration);
}

function wireThemeToggle(exploration: HonuaExplorationElement | null): void {
  const btn = document.querySelector<HTMLButtonElement>("[data-theme-toggle]");
  if (!btn || !exploration) return;
  btn.addEventListener("click", () => {
    const current = exploration.getAttribute("theme") === "dark" ? "dark" : "light";
    applyTheme(exploration, btn, current === "dark" ? "light" : "dark");
  });
}

function wireCorridorButtons(exploration: HonuaExplorationElement | null): void {
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-area-btn]")) {
    btn.addEventListener("click", () => {
      const preset = CORRIDORS.find((c) => c.id === btn.dataset.areaBtn);
      if (!preset) return;
      setActiveCorridorLabel(preset.label);
      setActiveCorridorButton(preset.id, preset.label);
      void loadCorridorAndFrame({ exploration, bbox: preset.bbox, label: preset.label });
    });
  }
}

function wireExtentAndRetry(exploration: HonuaExplorationElement | null): void {
  document.querySelector<HTMLButtonElement>("[data-query-extent-btn]")?.addEventListener("click", () => {
    const ext = exploration?.context.getSnapshot().extent;
    if (!ext) return;
    setActiveCorridorLabel("Visible map area");
    setActiveCorridorButton(null, "Visible map area");
    void reloadCorridor({ exploration, bbox: ext, label: "Visible map area" });
  });
  const retry = () => {
    const current = getActiveCorridorState();
    void reloadCorridor({ exploration, bbox: current.bbox, label: current.label });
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
  wireDockToggle();

  const exploration = document.querySelector<HonuaExplorationElement>("honua-exploration");
  wireThemeToggle(exploration);
  if (exploration) {
    exploration.context.subscribe(() => renderScopeAndFeatured(exploration));
  }
  wireCorridorButtons(exploration);
  wireExtentAndRetry(exploration);
  void loadCorridorAndFrame({ exploration, bbox: CORRIDORS[0].bbox, label: CORRIDORS[0].label });
}

init();
