import { filter } from "@honua/sdk";
import type { HonuaExplorationElement } from "@honua/ui";
import type { Feature, Geometry } from "geojson";
import {
  CHAPTERS,
  type ChapterSpec,
  FAMILY_FILTER_OWNER,
  type LandformFamily,
  MAUKA_TO_MAKAI_ORDER,
  type PlaceProperties,
  SEARCH_FILTER_OWNER,
  familyColorsFor,
} from "./config.js";
import { normalizeSearchText } from "./data.js";
import { hasSelectedCard, renderFieldCard } from "./field-card.js";

let activeChapter: ChapterSpec = CHAPTERS[0];
let activeChapterTitle = CHAPTERS[0].label;
let activeFamily: LandformFamily | null = null;
let activeSearchText = "";

export function getActiveChapterState(): { readonly chapter: ChapterSpec; readonly title: string } {
  return { chapter: activeChapter, title: activeChapterTitle };
}

export function setActiveChapter(chapter: ChapterSpec): void {
  activeChapter = chapter;
  activeChapterTitle = chapter.label;
}

export function setActiveChapterTitle(title: string): void {
  activeChapterTitle = title;
}

export function resetGazetteerFilters(): void {
  activeFamily = null;
  activeSearchText = "";
  const searchInput = document.querySelector<HTMLInputElement>("[data-gazetteer-search]");
  const searchClear = document.querySelector<HTMLButtonElement>("[data-search-clear]");
  if (searchInput) searchInput.value = "";
  if (searchClear) searchClear.hidden = true;
}

function updateScopeReadouts(exploration: HonuaExplorationElement, visible: readonly Feature<Geometry | null>[]): void {
  const snapshot = exploration.context.getSnapshot();
  const total = snapshot.allFeatures.length;
  const inViewCount = snapshot.extent ? snapshot.extentFeatures.length : snapshot.features.length;
  const distinctClasses = new Set<string>();
  for (const feat of visible) {
    const fc = String(feat.properties?.feature_class ?? "");
    if (fc) distinctClasses.add(fc);
  }
  const countPart =
    inViewCount !== total
      ? `${inViewCount.toLocaleString()} of ${total.toLocaleString()} in view`
      : `${total.toLocaleString()} loaded`;
  const scopeText = snapshot.loading ? "Loading place names…" : `${countPart} · ${distinctClasses.size} classes`;
  const scopeEl = document.querySelector<HTMLElement>("[data-scope-summary]");
  const mapScopeChapterEl = document.querySelector<HTMLElement>("[data-map-scope-chapter]");
  const mapScopeCountEl = document.querySelector<HTMLElement>("[data-map-scope-count]");
  const mapResetBtn = document.querySelector<HTMLButtonElement>("[data-map-reset-filter]");
  const clearFamilyBtn = document.querySelector<HTMLButtonElement>("[data-clear-family-filter]");
  if (scopeEl) scopeEl.textContent = scopeText;
  if (mapScopeChapterEl) mapScopeChapterEl.textContent = activeChapterTitle;
  if (mapScopeCountEl) mapScopeCountEl.textContent = scopeText;
  if (mapResetBtn) mapResetBtn.hidden = activeFamily === null && activeSearchText.length === 0;
  if (clearFamilyBtn) clearFamilyBtn.hidden = activeFamily === null;
}

interface MaukaBarOptions {
  readonly exploration: HonuaExplorationElement;
  readonly family: LandformFamily;
  readonly count: number;
}

function createMaukaBarHead(family: LandformFamily, count: number, color: string): HTMLSpanElement {
  const head = document.createElement("span");
  head.className = "mauka-bar-head";
  const lbl = document.createElement("span");
  lbl.className = "mauka-bar-label";
  const sw = document.createElement("span");
  sw.className = "mauka-swatch";
  sw.style.background = color;
  sw.setAttribute("aria-hidden", "true");
  const txt = document.createElement("span");
  txt.textContent = family;
  lbl.append(sw, txt);
  const cnt = document.createElement("span");
  cnt.className = "mauka-bar-count";
  cnt.textContent = count.toLocaleString();
  head.append(lbl, cnt);
  return head;
}

function createMaukaBarTrack(count: number, maxCount: number, color: string): HTMLSpanElement {
  const track = document.createElement("span");
  track.className = "mauka-bar-track";
  const fill = document.createElement("span");
  fill.className = "mauka-bar-fill";
  fill.style.width = count > 0 ? `${Math.max(4, Math.round((count / maxCount) * 100))}%` : "0%";
  fill.style.background = color;
  track.append(fill);
  return track;
}

function createMaukaBarButton(options: MaukaBarOptions, maxCount: number): HTMLButtonElement {
  const color = familyColorsFor(options.exploration.getAttribute("theme"))[options.family];
  const isActive = activeFamily === options.family;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = `mauka-bar-btn${activeFamily !== null && !isActive ? " is-dimmed" : ""}`;
  btn.dataset.familyKey = options.family;
  btn.setAttribute("aria-pressed", String(isActive));
  btn.disabled = options.count === 0 && !isActive;
  btn.append(
    createMaukaBarHead(options.family, options.count, color),
    createMaukaBarTrack(options.count, maxCount, color),
  );
  btn.addEventListener("click", () => {
    const next = activeFamily === options.family ? null : options.family;
    activeFamily = next;
    options.exploration.context.setFilter(FAMILY_FILTER_OWNER, next ? filter.eq("landform_family", next) : null, {
      label: next ? `Landform: ${next}` : undefined,
    });
  });
  return btn;
}

function renderMaukaBars(exploration: HonuaExplorationElement): void {
  const barsEl = document.querySelector<HTMLElement>("[data-mauka-bars]");
  if (!barsEl) return;
  if (exploration.context.getSnapshot().loading) {
    const empty = document.createElement("div");
    empty.className = "bars-empty";
    empty.textContent = "Loading landform taxonomy…";
    barsEl.replaceChildren(empty);
    return;
  }
  const barScope = [
    ...exploration.context.getVisibleFeatures({ followExtent: true, excludeOwnerId: FAMILY_FILTER_OWNER }),
  ];
  const counts = new Map<LandformFamily, number>(MAUKA_TO_MAKAI_ORDER.map((f) => [f, 0]));
  for (const feat of barScope) {
    const fam = String(feat.properties?.landform_family ?? "") as LandformFamily;
    if (counts.has(fam)) counts.set(fam, (counts.get(fam) ?? 0) + 1);
  }
  const maxCount = Math.max(1, ...counts.values());
  barsEl.replaceChildren(
    ...MAUKA_TO_MAKAI_ORDER.map((family) =>
      createMaukaBarButton({ exploration, family, count: counts.get(family) ?? 0 }, maxCount),
    ),
  );
}

function createGazetteerItemMain(label: string, color: string): HTMLSpanElement {
  const main = document.createElement("span");
  main.className = "gazetteer-item-main";
  const dot = document.createElement("span");
  dot.className = "mauka-swatch";
  dot.style.background = color;
  dot.setAttribute("aria-hidden", "true");
  const name = document.createElement("span");
  name.className = "gazetteer-item-name";
  name.textContent = label;
  main.append(dot, name);
  return main;
}

function createGazetteerItem(exploration: HonuaExplorationElement, feature: Feature<Geometry | null>): HTMLLIElement {
  const p = (feature.properties ?? {}) as Partial<PlaceProperties>;
  const snapshot = exploration.context.getSnapshot();
  const selectedId = snapshot.selectedFeature?.properties?.id ?? snapshot.selectedFeature?.id;
  const family = (p.landform_family ?? "Civic & Settlements") as LandformFamily;
  const color = familyColorsFor(exploration.getAttribute("theme"))[family];
  const li = document.createElement("li");
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "gazetteer-item";
  if (selectedId !== undefined && (p.id ?? feature.id) === selectedId) btn.setAttribute("aria-current", "true");
  const cls = document.createElement("span");
  cls.className = "gazetteer-item-class";
  cls.textContent = String(p.feature_class ?? "—");
  btn.append(createGazetteerItemMain(String(p.name ?? "Unnamed"), color), cls);
  btn.addEventListener("click", () => {
    exploration.context.flyToFeature(feature, { zoom: 13.4, duration: 460 });
    exploration.context.selectFeature(feature, { openDrawer: false });
  });
  li.append(btn);
  return li;
}

function renderGazetteerList(exploration: HonuaExplorationElement, visible: readonly Feature<Geometry | null>[]): void {
  const listEl = document.querySelector<HTMLUListElement>("[data-gazetteer-list]");
  const indexCountEl = document.querySelector<HTMLElement>("[data-index-count]");
  if (!listEl || !indexCountEl) return;
  indexCountEl.textContent = visible.length.toLocaleString();
  const loading = exploration.context.getSnapshot().loading;
  if (loading || visible.length === 0) {
    const li = document.createElement("li");
    li.className = "gazetteer-empty";
    li.textContent = loading ? "Loading place names…" : "No places match the current search, landform, or map extent.";
    listEl.replaceChildren(li);
    return;
  }
  const sorted = [...visible].sort((a, b) =>
    String(a.properties?.search_key ?? "").localeCompare(String(b.properties?.search_key ?? "")),
  );
  listEl.replaceChildren(...sorted.slice(0, 80).map((feature) => createGazetteerItem(exploration, feature)));
}

export function renderGazetteer(exploration: HonuaExplorationElement): void {
  const snapshot = exploration.context.getSnapshot();
  if (!snapshot.filterClauses[FAMILY_FILTER_OWNER]) activeFamily = null;
  const visible = [...exploration.context.getVisibleFeatures({ followExtent: true })];
  updateScopeReadouts(exploration, visible);
  renderMaukaBars(exploration);
  renderGazetteerList(exploration, visible);
  renderFieldCard(exploration, snapshot.selectedFeature);
}

export function setActiveChapterUI(chapter: ChapterSpec | null, customTitle?: string): void {
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-chapter-btn]")) {
    btn.setAttribute("aria-pressed", String(chapter !== null && btn.dataset.chapterBtn === chapter.id));
  }
  const titleEl = document.querySelector<HTMLElement>("[data-chapter-title]");
  const proseEl = document.querySelector<HTMLElement>("[data-chapter-prose]");
  if (titleEl) titleEl.textContent = customTitle ?? chapter?.label ?? activeChapterTitle;
  if (proseEl) {
    proseEl.textContent =
      chapter?.prose ?? "Showing live geographic place names intersecting the current map viewport.";
  }
}

function wireSearchInput(exploration: HonuaExplorationElement | null): void {
  const input = document.querySelector<HTMLInputElement>("[data-gazetteer-search]");
  const clearBtn = document.querySelector<HTMLButtonElement>("[data-search-clear]");
  const applySearch = (raw: string) => {
    activeSearchText = normalizeSearchText(raw);
    if (clearBtn) clearBtn.hidden = raw.length === 0;
    exploration?.context.setFilter(
      SEARCH_FILTER_OWNER,
      activeSearchText ? filter.containsText("search_key", activeSearchText) : null,
      { label: activeSearchText ? `Search: ${raw.trim()}` : undefined },
    );
  };
  input?.addEventListener("input", () => applySearch(input.value));
  clearBtn?.addEventListener("click", () => {
    if (input) input.value = "";
    applySearch("");
    input?.focus();
  });
}

function wireFilterResetAndCardDismiss(exploration: HonuaExplorationElement | null): void {
  document.querySelector<HTMLButtonElement>("[data-clear-family-filter]")?.addEventListener("click", () => {
    activeFamily = null;
    exploration?.context.setFilter(FAMILY_FILTER_OWNER, null);
  });
  document.querySelector<HTMLButtonElement>("[data-map-reset-filter]")?.addEventListener("click", () => {
    resetGazetteerFilters();
    exploration?.context.clearFilters();
  });
  document.querySelector<HTMLButtonElement>("[data-card-close]")?.addEventListener("click", () => {
    exploration?.context.selectFeature(null, { openDrawer: false });
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && hasSelectedCard()) {
      exploration?.context.selectFeature(null, { openDrawer: false });
    }
  });
}

export function wireSearchAndReset(exploration: HonuaExplorationElement | null): void {
  wireSearchInput(exploration);
  wireFilterResetAndCardDismiss(exploration);
}
