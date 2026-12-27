import type { HonuaExplorationElement } from "@honua/ui";
import {
  type DoorId,
  type DoorLoadResult,
  type DoorSpec,
  type EnrichedZoningData,
  type Tone,
  formatDoorMetrics,
  zoningVizFor,
} from "./data.js";
import { renderScopeAndFeatured } from "./featured.js";

export interface DoorStateUpdate {
  readonly id: DoorId;
  readonly badge: string;
  readonly tone: Tone;
  readonly metrics: string;
  readonly sub?: string;
}

export interface VerificationUpdate {
  readonly tone: Tone;
  readonly text: string;
  readonly pillLabel?: string;
}

export interface DataNoteOptions {
  readonly totalCount: number | null;
  readonly loaded: number;
  readonly districtCount: number;
  readonly nullGeomCount: number;
}

export function getLoadElements() {
  return {
    loadingOverlay: document.querySelector<HTMLElement>("[data-loading-overlay]"),
    errorOverlay: document.querySelector<HTMLElement>("[data-error-overlay]"),
    errorDetail: document.querySelector<HTMLElement>("[data-error-detail]"),
    fallbackToast: document.querySelector<HTMLElement>("[data-fallback-toast]"),
    fallbackText: document.querySelector<HTMLElement>("[data-fallback-text]"),
    refreshBtn: document.querySelector<HTMLButtonElement>("[data-refresh-btn]"),
    queryBtn: document.querySelector<HTMLButtonElement>("[data-query-extent-btn]"),
    areaLabelEl: document.querySelector<HTMLElement>("[data-area-label]"),
  };
}

function buildDoorMetricsNodes(primary: string, detail?: string): Node[] {
  if (!detail) return [document.createTextNode(primary)];
  const head = document.createElement("span");
  head.textContent = primary;
  const sub = document.createElement("span");
  sub.className = "door-metrics-sub";
  sub.textContent = detail;
  return [head, sub];
}

export function setDoorState(update: DoorStateUpdate): void {
  const badge = document.querySelector<HTMLElement>(`[data-door-badge="${update.id}"]`);
  if (badge) {
    badge.dataset.tone = update.tone;
    badge.textContent = update.badge;
  }
  const cell = document.querySelector<HTMLElement>(`[data-door="${update.id}"]`);
  cell?.replaceChildren(...buildDoorMetricsNodes(update.metrics, update.sub));
}

export function setVerificationState(update: VerificationUpdate): void {
  const banner = document.querySelector<HTMLElement>("[data-verify-banner]");
  const label = document.querySelector<HTMLElement>("[data-verify-text]");
  const topDot = document.querySelector<HTMLElement>("[data-overall-dot]");
  const pill = document.querySelector<HTMLElement>("[data-provenance-label]");
  if (banner) banner.dataset.tone = update.tone;
  if (label) label.textContent = update.text;
  if (topDot) topDot.dataset.tone = update.tone;
  if (pill && update.pillLabel) pill.textContent = update.pillLabel;
}

export function setLoadingDetail(title: string, detail: string): void {
  const titleEl = document.querySelector<HTMLElement>("[data-loading-title]");
  const detailEl = document.querySelector<HTMLElement>("[data-loading-detail]");
  if (titleEl) titleEl.textContent = title;
  if (detailEl) detailEl.textContent = detail;
}

export function syncServerLinks(server: string, doors: readonly DoorSpec[]): void {
  const host = new URL(server).host;
  const serverLink = document.querySelector<HTMLAnchorElement>("[data-server-link]");
  if (serverLink) {
    serverLink.href = server;
    serverLink.textContent = host;
  }
  for (const door of doors) {
    const link = document.querySelector<HTMLAnchorElement>(`[data-door-link="${door.id}"]`);
    if (link) link.href = door.inspectUrl;
  }
  const errorLink = document.querySelector<HTMLAnchorElement>("[data-error-link]");
  if (errorLink) errorLink.href = doors[0].inspectUrl;
}

function createAreaBarRow(
  group: { readonly category: string; readonly count: number },
  maxCount: number,
): HTMLLIElement {
  const li = document.createElement("li");
  li.className = "stat-bar-row";
  const label = document.createElement("span");
  label.className = "stat-bar-label";
  label.textContent = group.category || "Unassigned";
  label.title = group.category || "Unassigned";

  const track = document.createElement("span");
  track.className = "stat-bar-track";
  const fill = document.createElement("span");
  fill.className = "stat-bar-fill";
  fill.style.width = `${Math.max(3, Math.round((group.count / maxCount) * 100))}%`;
  track.append(fill);

  const count = document.createElement("span");
  count.className = "stat-bar-count";
  count.textContent = group.count.toLocaleString();
  li.append(label, track, count);
  return li;
}

export function renderAreaSummary(
  total: number,
  groups: readonly { readonly category: string; readonly count: number }[],
): void {
  const totalEl = document.querySelector<HTMLElement>("[data-county-total]");
  const listEl = document.querySelector<HTMLUListElement>("[data-area-bars]");
  if (totalEl) totalEl.textContent = `${total.toLocaleString()} total`;
  if (!listEl) return;

  const sorted = [...groups].sort((a, b) => b.count - a.count);
  const maxCount = Math.max(1, ...sorted.map((g) => g.count));
  listEl.replaceChildren();
  for (const group of sorted) {
    listEl.append(createAreaBarRow(group, maxCount));
  }
}

export function renderAreaEmptyMessage(listEl: HTMLUListElement, message: string): void {
  listEl.replaceChildren();
  const li = document.createElement("li");
  li.className = "stat-empty";
  li.textContent = message;
  listEl.append(li);
}

export function setActiveRegionButton(activeId: string | null, label: string): void {
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-area-btn]")) {
    btn.setAttribute("aria-pressed", String(btn.dataset.areaBtn === activeId));
  }
  const labelEl = document.querySelector<HTMLElement>("[data-area-label]");
  if (labelEl) labelEl.textContent = label;
}

export function wireProvenancePopover(): void {
  const trigger = document.querySelector<HTMLButtonElement>("[data-provenance-btn]");
  const popover = document.querySelector<HTMLElement>("[data-provenance-popover]");
  const closeBtn = document.querySelector<HTMLButtonElement>("[data-provenance-close]");
  if (!trigger || !popover) return;

  const openPopover = () => {
    popover.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
  };
  const closePopover = () => {
    popover.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
  };
  trigger.addEventListener("click", (e) => {
    e.stopPropagation();
    if (popover.hidden) openPopover();
    else closePopover();
  });
  closeBtn?.addEventListener("click", closePopover);
  document.addEventListener("click", (e) => {
    if (!popover.hidden && !popover.contains(e.target as Node) && !trigger.contains(e.target as Node)) {
      closePopover();
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !popover.hidden) {
      closePopover();
      trigger.focus();
    }
  });
}

export function wirePanelToggleState(exploration: HonuaExplorationElement | null): void {
  if (!exploration) return;
  const sync = () => {
    const btn = document.querySelector<HTMLButtonElement>('[data-panel-btn="right"]');
    if (btn) btn.setAttribute("aria-expanded", String(!exploration.hasAttribute("data-collapsed-right")));
  };
  sync();
  const observer = new MutationObserver(sync);
  observer.observe(exploration, { attributes: true, attributeFilter: ["data-collapsed-right"] });
}

function updateThemeToggleButton(btn: HTMLButtonElement, mode: "light" | "dark"): void {
  const dark = mode === "dark";
  btn.setAttribute("aria-pressed", String(dark));
  btn.setAttribute("aria-label", dark ? "Switch to light theme" : "Switch to dark theme");
  btn.querySelector<SVGElement>('[data-theme-icon="moon"]')?.toggleAttribute("hidden", dark);
  btn.querySelector<SVGElement>('[data-theme-icon="sun"]')?.toggleAttribute("hidden", !dark);
}

function applyTheme(exploration: HonuaExplorationElement, btn: HTMLButtonElement, next: "light" | "dark"): void {
  exploration.setAttribute("theme", next);
  document.documentElement.setAttribute("data-honua-theme", next);
  const mapEl = document.querySelector("honua-map");
  const basemap = mapEl?.getAttribute("basemap");
  if (basemap === "paper" || basemap === "daylight" || basemap === "dark") {
    mapEl?.setAttribute("basemap", next === "dark" ? "dark" : "paper");
  }
  updateThemeToggleButton(btn, next);
  if (exploration.context.getSnapshot().allFeatures.length > 0) {
    exploration.context.setVisualization(zoningVizFor(next));
  }
  renderScopeAndFeatured(exploration);
}

export function wireThemeToggle(exploration: HonuaExplorationElement | null): void {
  const btn = document.querySelector<HTMLButtonElement>("[data-theme-toggle]");
  if (!btn || !exploration) return;
  btn.addEventListener("click", () => {
    const current = exploration.getAttribute("theme") === "dark" ? "dark" : "light";
    applyTheme(exploration, btn, current === "dark" ? "light" : "dark");
  });
}

function writeDataNote(parts: readonly string[]): void {
  const noteEl = document.querySelector<HTMLElement>("[data-data-note]");
  if (!noteEl) return;
  noteEl.textContent = parts.join(" ");
  noteEl.hidden = false;
}

export function renderZoningDataNote(opts: DataNoteOptions): void {
  const parts: string[] = [`${opts.districtCount} distinct zoning designations loaded.`];
  if (opts.nullGeomCount > 0) {
    parts.push(`${opts.nullGeomCount.toLocaleString()} records lack geometry.`);
  }
  writeDataNote(parts);
}

export function renderCappedZoningDataNote(opts: DataNoteOptions): void {
  const totalLabel = opts.totalCount !== null ? ` of ${opts.totalCount.toLocaleString()}` : "";
  const parts: string[] = [
    `${opts.districtCount} distinct zoning designations loaded.`,
    `Capped at ${opts.loaded.toLocaleString()}${totalLabel} polygons.`,
  ];
  if (opts.nullGeomCount > 0) {
    parts.push(`${opts.nullGeomCount.toLocaleString()} records lack geometry.`);
  }
  writeDataNote(parts);
}

export function applyRegionDataNote(chosen: DoorLoadResult, enriched: EnrichedZoningData): void {
  const opts = {
    totalCount: chosen.totalCount,
    loaded: enriched.features.length,
    districtCount: enriched.districtCount,
    nullGeomCount: enriched.nullGeomCount,
  };
  if (chosen.capped) renderCappedZoningDataNote(opts);
  else renderZoningDataNote(opts);
}

function showRegionFallback(chosen: DoorLoadResult): void {
  const { fallbackToast, fallbackText } = getLoadElements();
  const [countPart, timingPart] = formatDoorMetrics(chosen);
  setDoorState({ id: "geoservices", badge: "Fallback", tone: "warn", metrics: countPart, sub: timingPart });
  setVerificationState({
    tone: "warn",
    text: `OGC unreachable — showing GeoServices REST (${chosen.features.length.toLocaleString()} polygons).`,
    pillLabel: "Fallback",
  });
  if (fallbackToast && fallbackText) {
    fallbackText.textContent = "OGC API Features was unreachable. Showing live GeoServices REST fallback.";
    fallbackToast.hidden = false;
  }
}

function showBothRegionDoors(ogcData: DoorLoadResult, geoData: DoorLoadResult): void {
  const matchLoaded = ogcData.features.length === geoData.features.length;
  const matchTotal =
    ogcData.totalCount === null || geoData.totalCount === null || ogcData.totalCount === geoData.totalCount;
  const matches = matchLoaded && matchTotal;
  const total = (ogcData.totalCount ?? ogcData.features.length).toLocaleString();
  const message = ogcData.capped
    ? `Showing first ${ogcData.features.length.toLocaleString()} of ${total} polygons.`
    : matches
      ? `Verified match: ${ogcData.features.length.toLocaleString()} polygons on both protocols.`
      : `Count mismatch: OGC ${ogcData.features.length.toLocaleString()} vs GeoServices ${geoData.features.length.toLocaleString()}.`;
  setVerificationState({
    tone: ogcData.capped ? "warn" : matches ? "ok" : "warn",
    text: message,
    pillLabel: matches && !ogcData.capped ? "Verified" : "Check",
  });
}

export function showRegionVerification(ogcData: DoorLoadResult | null, geoData: DoorLoadResult | null): boolean {
  const chosen = ogcData ?? geoData;
  if (!chosen) return false;
  if (!ogcData && geoData) {
    showRegionFallback(chosen);
    return true;
  }
  if (ogcData && geoData) {
    showBothRegionDoors(ogcData, geoData);
    return false;
  }
  setVerificationState({
    tone: "warn",
    text: `OGC live (${chosen.features.length.toLocaleString()} polygons). GeoServices REST unreachable.`,
    pillLabel: "Partial",
  });
  return false;
}
