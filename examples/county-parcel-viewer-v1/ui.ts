import type { HonuaExplorationElement } from "@honua/ui";
import { type DoorId, type DoorSpec, type ParcelProperties, type Tone, safeHttpsUrl, tierColorsFor } from "./data.js";

export interface DoorStateUpdate {
  readonly id: DoorId;
  readonly badge: string;
  readonly tone: Tone;
  readonly metrics: string;
  readonly sub?: string;
}

export interface DataNoteOptions {
  readonly totalCount: number | null;
  readonly loaded: number;
  readonly zeroTax: number;
  readonly nullGeom: number;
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

function setDoorBadge(id: DoorId, badge: string, tone: Tone): void {
  const el = document.querySelector<HTMLElement>(`[data-door-badge="${id}"]`);
  if (!el) return;
  el.textContent = badge;
  el.dataset.tone = tone;
}

function setDoorMetrics(id: DoorId, primary: string, detail?: string): void {
  const el = document.querySelector<HTMLElement>(`[data-door="${id}"]`);
  if (!el) return;
  if (!detail) {
    el.textContent = primary;
    return;
  }
  const primarySpan = document.createElement("span");
  primarySpan.textContent = primary;
  const detailSpan = document.createElement("span");
  detailSpan.className = "door-metrics-sub";
  detailSpan.textContent = detail;
  el.replaceChildren(primarySpan, detailSpan);
}

export function setDoorState(update: DoorStateUpdate): void {
  setDoorBadge(update.id, update.badge, update.tone);
  setDoorMetrics(update.id, update.metrics, update.sub);
}

export function setVerificationState(tone: Tone, text: string): void {
  const banner = document.querySelector<HTMLElement>("[data-verify-banner]");
  const label = document.querySelector<HTMLElement>("[data-verify-text]");
  const topDot = document.querySelector<HTMLElement>("[data-overall-dot]");
  if (banner) banner.dataset.tone = tone;
  if (label) label.textContent = text;
  if (topDot) topDot.dataset.tone = tone;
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

function createZoneBarRow(
  group: { readonly category: string; readonly count: number },
  maxCount: number,
): HTMLLIElement {
  const li = document.createElement("li");
  li.className = "zone-bar-row";

  const label = document.createElement("span");
  label.className = "zone-bar-label";
  label.textContent = group.category ? `Zone ${group.category}` : "Unassigned";

  const track = document.createElement("span");
  track.className = "zone-bar-track";
  const fill = document.createElement("span");
  fill.className = "zone-bar-fill";
  fill.style.width = `${Math.max(2, Math.round((group.count / maxCount) * 100))}%`;
  track.append(fill);

  const count = document.createElement("span");
  count.className = "zone-bar-count";
  count.textContent = group.count.toLocaleString();
  li.append(label, track, count);
  return li;
}

export function renderZoneSummary(
  total: number,
  groups: readonly { readonly category: string; readonly count: number }[],
): void {
  const totalEl = document.querySelector<HTMLElement>("[data-county-total]");
  const listEl = document.querySelector<HTMLUListElement>("[data-zone-bars]");
  if (totalEl) totalEl.textContent = `${total.toLocaleString()} total`;
  if (!listEl) return;

  const sorted = [...groups].sort((a, b) => a.category.localeCompare(b.category, undefined, { numeric: true }));
  const maxCount = Math.max(1, ...sorted.map((g) => g.count));
  listEl.replaceChildren();
  for (const group of sorted) {
    listEl.append(createZoneBarRow(group, maxCount));
  }
}

export function renderZoneEmptyMessage(listEl: HTMLUListElement, message: string): void {
  listEl.replaceChildren();
  const li = document.createElement("li");
  li.className = "zone-empty";
  li.textContent = message;
  listEl.append(li);
}

export function updateSelectedParcelCard(exploration: HonuaExplorationElement): void {
  const card = document.querySelector<HTMLElement>("[data-selected-card]");
  const tmkEl = document.querySelector<HTMLElement>("[data-selected-tmk]");
  const detailEl = document.querySelector<HTMLElement>("[data-selected-detail]");
  const linkEl = document.querySelector<HTMLAnchorElement>("[data-selected-link]");
  if (!card || !tmkEl || !detailEl || !linkEl) return;

  const feature = exploration.context.getSnapshot().selectedFeature;
  if (!feature) {
    card.hidden = true;
    return;
  }

  const props = (feature.properties ?? {}) as Partial<ParcelProperties>;
  tmkEl.textContent = `TMK ${props.tmk_label ?? "—"}`;
  detailEl.textContent = `${props.gisacres_label ?? "—"} · ${props.zone_label ?? "—"}`;
  const url = safeHttpsUrl(props.qpub_link);
  if (url) {
    linkEl.href = url;
    linkEl.hidden = false;
  } else {
    linkEl.hidden = true;
  }
  card.hidden = false;
}

export function setActiveAreaButton(activeId: string | null, label: string): void {
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-area-btn]")) {
    btn.setAttribute("aria-pressed", String(btn.dataset.areaBtn === activeId));
  }
  const labelEl = document.querySelector<HTMLElement>("[data-area-label]");
  if (labelEl) labelEl.textContent = label;
}

const PANEL_SIDES = ["left", "right"] as const;

function refreshPanelButtons(exploration: HonuaExplorationElement): void {
  for (const side of PANEL_SIDES) {
    const button = document.querySelector<HTMLButtonElement>(`[data-panel-btn="${side}"]`);
    const expanded = !exploration.hasAttribute(`data-collapsed-${side}`);
    button?.setAttribute("aria-expanded", String(expanded));
  }
}

export function wirePanelToggleState(exploration: HonuaExplorationElement | null): void {
  if (!exploration) return;
  refreshPanelButtons(exploration);
  const observer = new MutationObserver(() => refreshPanelButtons(exploration));
  observer.observe(exploration, {
    attributes: true,
    attributeFilter: PANEL_SIDES.map((side) => `data-collapsed-${side}`),
  });
}

function updateThemeButtonVisuals(button: HTMLButtonElement, theme: "light" | "dark"): void {
  const isDark = theme === "dark";
  button.setAttribute("aria-pressed", String(isDark));
  button.setAttribute("aria-label", isDark ? "Switch to light theme" : "Switch to dark theme");
  button.querySelector<SVGElement>('[data-theme-icon="moon"]')?.toggleAttribute("hidden", isDark);
  button.querySelector<SVGElement>('[data-theme-icon="sun"]')?.toggleAttribute("hidden", !isDark);
}

function syncBasemapForTheme(theme: "light" | "dark"): void {
  const mapEl = document.querySelector("honua-map");
  const basemap = mapEl?.getAttribute("basemap");
  if (basemap === "paper" || basemap === "daylight" || basemap === "dark") {
    mapEl?.setAttribute("basemap", theme === "dark" ? "dark" : "paper");
  }
}

function applyTheme(exploration: HonuaExplorationElement, btn: HTMLButtonElement, next: "light" | "dark"): void {
  exploration.setAttribute("theme", next);
  document.documentElement.setAttribute("data-honua-theme", next);
  syncBasemapForTheme(next);
  updateThemeButtonVisuals(btn, next);
  if (exploration.context.getSnapshot().allFeatures.length > 0) {
    exploration.context.setVisualization({ kind: "categorical", field: "size_tier", categories: tierColorsFor(next) });
  }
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
  if (parts.length > 0) {
    noteEl.textContent = parts.join(" ");
    noteEl.hidden = false;
  } else {
    noteEl.hidden = true;
  }
}

function collectParcelNoteDetails(opts: DataNoteOptions): string[] {
  const parts: string[] = [];
  if (opts.zeroTax > 0) {
    parts.push(`${opts.zeroTax.toLocaleString()} parcels have no tax acreage recorded.`);
  }
  if (opts.nullGeom > 0) {
    parts.push(`${opts.nullGeom.toLocaleString()} records lack geometry.`);
  }
  return parts;
}

export function renderParcelDataNote(opts: DataNoteOptions): void {
  writeDataNote(collectParcelNoteDetails(opts));
}

export function renderCappedParcelDataNote(opts: DataNoteOptions): void {
  const totalLabel = opts.totalCount !== null ? ` of ${opts.totalCount.toLocaleString()}` : "";
  const capNote = `Capped at ${opts.loaded.toLocaleString()}${totalLabel} parcels. Zoom in for full coverage.`;
  writeDataNote([capNote, ...collectParcelNoteDetails(opts)]);
}
