import "maplibre-gl/dist/maplibre-gl.css";
import { type HonuaExplorationElement, defineHonuaElements, ensureHonuaTheme } from "@honua/ui";
import { CHAPTERS, gazetteerVizFor } from "./config.js";
import { syncServerLinks, wireProvenancePopover } from "./dom.js";
import { getActiveBBox, loadChapterAndFrame, reloadChapter } from "./loader.js";
import {
  getActiveChapterState,
  renderGazetteer,
  setActiveChapter,
  setActiveChapterUI,
  wireSearchAndReset,
} from "./panel.js";

function applyTheme(exploration: HonuaExplorationElement, btn: HTMLButtonElement, next: "light" | "dark"): void {
  const mapEl = document.querySelector("honua-map");
  const moonIcon = btn.querySelector<SVGElement>('[data-theme-icon="moon"]');
  const sunIcon = btn.querySelector<SVGElement>('[data-theme-icon="sun"]');
  exploration.setAttribute("theme", next);
  document.documentElement.setAttribute("data-honua-theme", next);
  const currentBasemap = mapEl?.getAttribute("basemap");
  if (
    currentBasemap === "paper" ||
    currentBasemap === "daylight" ||
    currentBasemap === "dark" ||
    currentBasemap === "terrain"
  ) {
    mapEl?.setAttribute("basemap", next === "dark" ? "dark" : "paper");
  }
  const isDark = next === "dark";
  btn.setAttribute("aria-pressed", String(isDark));
  btn.setAttribute("aria-label", isDark ? "Switch to light theme" : "Switch to dark theme");
  moonIcon?.toggleAttribute("hidden", isDark);
  sunIcon?.toggleAttribute("hidden", !isDark);
  if (exploration.context.getSnapshot().allFeatures.length > 0) {
    exploration.context.setVisualization(gazetteerVizFor(next));
  }
  renderGazetteer(exploration);
}

function wireThemeToggle(exploration: HonuaExplorationElement | null): void {
  const btn = document.querySelector<HTMLButtonElement>("[data-theme-toggle]");
  if (!btn || !exploration) return;
  btn.addEventListener("click", () => {
    const current = exploration.getAttribute("theme") === "dark" ? "dark" : "light";
    applyTheme(exploration, btn, current === "dark" ? "light" : "dark");
  });
}

function wireChapterButtons(exploration: HonuaExplorationElement | null): void {
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-chapter-btn]")) {
    btn.addEventListener("click", () => {
      const chapter = CHAPTERS.find((c) => c.id === btn.dataset.chapterBtn);
      if (!chapter) return;
      setActiveChapter(chapter);
      setActiveChapterUI(chapter);
      void loadChapterAndFrame({ exploration, bbox: chapter.bbox, title: chapter.label });
    });
  }
}

function wireExtentAndRetry(exploration: HonuaExplorationElement | null): void {
  document.querySelector<HTMLButtonElement>("[data-query-extent-btn]")?.addEventListener("click", () => {
    const ext = exploration?.context.getSnapshot().extent;
    if (!ext) return;
    setActiveChapterUI(null, "Visible map area");
    void reloadChapter({ exploration, bbox: ext, title: "Visible map area" });
  });
  const retry = () => {
    const { title } = getActiveChapterState();
    void reloadChapter({ exploration, bbox: getActiveBBox(), title });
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

  const exploration = document.querySelector<HonuaExplorationElement>("honua-exploration");
  wireSearchAndReset(exploration);
  wireThemeToggle(exploration);
  if (exploration) {
    exploration.context.subscribe(() => renderGazetteer(exploration));
  }
  wireChapterButtons(exploration);
  wireExtentAndRetry(exploration);

  const { chapter } = getActiveChapterState();
  setActiveChapterUI(chapter);
  void loadChapterAndFrame({ exploration, bbox: chapter.bbox, title: chapter.label });
}

init();
