import type { HonuaExplorationElement } from "@honua/ui";
import type { Feature, GeoJsonProperties, Geometry } from "geojson";
import {
  type DoorId,
  type DoorSpec,
  type EnrichedInspectionData,
  type InspectionProperties,
  type Tone,
  compareInspectionsByPriority,
  formatReportDate,
  statusColorsFor,
  statusToneKey,
} from "./data.js";

export interface DoorStateUpdate {
  readonly id: DoorId;
  readonly badge: string;
  readonly tone: Tone;
  readonly metrics: string;
  readonly sub?: string;
}

export function getLoadElements() {
  return {
    loadingOverlay: document.querySelector<HTMLElement>("[data-loading-overlay]"),
    errorOverlay: document.querySelector<HTMLElement>("[data-error-overlay]"),
    errorDetail: document.querySelector<HTMLElement>("[data-error-detail]"),
    fallbackToast: document.querySelector<HTMLElement>("[data-fallback-toast]"),
    fallbackText: document.querySelector<HTMLElement>("[data-fallback-text]"),
    refreshBtn: document.querySelector<HTMLButtonElement>("[data-refresh-btn]"),
  };
}

function buildMetricsNodes(primary: string, detail?: string): Node[] {
  if (!detail) return [document.createTextNode(primary)];
  const primarySpan = document.createElement("span");
  primarySpan.textContent = primary;
  const subSpan = document.createElement("span");
  subSpan.className = "door-metrics-sub";
  subSpan.textContent = detail;
  return [primarySpan, subSpan];
}

export function setDoorState(update: DoorStateUpdate): void {
  const badge = document.querySelector<HTMLElement>(`[data-door-badge="${update.id}"]`);
  if (badge) {
    badge.dataset.tone = update.tone;
    badge.textContent = update.badge;
  }
  const cell = document.querySelector<HTMLElement>(`[data-door="${update.id}"]`);
  cell?.replaceChildren(...buildMetricsNodes(update.metrics, update.sub));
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

function appendQueueMessage(listEl: HTMLUListElement, className: string, text: string): void {
  const li = document.createElement("li");
  li.className = className;
  li.textContent = text;
  listEl.append(li);
}

function createQueueItemHead(props: Partial<InspectionProperties>): HTMLDivElement {
  const head = document.createElement("div");
  head.className = "queue-item-head";
  const dot = document.createElement("span");
  dot.className = `queue-dot queue-dot-${statusToneKey(String(props.status_label ?? "OK"))}`;
  dot.setAttribute("aria-hidden", "true");
  const name = document.createElement("span");
  name.className = "queue-item-name";
  name.textContent = String(props.name ?? "Unnamed site");
  head.append(dot, name);
  return head;
}

function createQueueItem(
  exploration: HonuaExplorationElement,
  feature: Feature<Geometry | null, GeoJsonProperties>,
  selectedId: unknown,
): HTMLLIElement {
  const props = (feature.properties ?? {}) as Partial<InspectionProperties>;
  const li = document.createElement("li");
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "queue-item";
  if (selectedId !== undefined && props.id === selectedId) {
    btn.setAttribute("aria-current", "true");
  }
  const meta = document.createElement("div");
  meta.className = "queue-item-meta";
  meta.textContent = `${props.status_label ?? "OK"} · ${props.category_label ?? "Site"} · ${props.reported_date ?? "—"}`;
  btn.append(createQueueItemHead(props), meta);
  btn.addEventListener("click", () => {
    exploration.context.flyToFeature(feature, { zoom: 13.5, duration: 450 });
    exploration.context.openDrawer(feature);
  });
  li.append(btn);
  return li;
}

export function renderPriorityQueue(exploration: HonuaExplorationElement): void {
  const listEl = document.querySelector<HTMLUListElement>("[data-queue-list]");
  const countEl = document.querySelector<HTMLElement>("[data-queue-count]");
  if (!listEl || !countEl) return;

  const snapshot = exploration.context.getSnapshot();
  const visible = [...exploration.context.getVisibleFeatures({ followExtent: true })];
  visible.sort(compareInspectionsByPriority);
  countEl.textContent = visible.length.toLocaleString();
  listEl.replaceChildren();

  if (snapshot.loading) {
    appendQueueMessage(listEl, "queue-empty", "Loading live inspection reports…");
    return;
  }
  if (visible.length === 0) {
    appendQueueMessage(listEl, "queue-empty", "No inspections match the current filters or map view.");
    return;
  }
  const selectedId = snapshot.selectedFeature?.properties?.id;
  for (const feature of visible.slice(0, 12)) {
    listEl.append(createQueueItem(exploration, feature, selectedId));
  }
  if (visible.length > 12) {
    const text = `Showing top 12 of ${visible.length.toLocaleString()} reports. Filter or zoom to narrow.`;
    appendQueueMessage(listEl, "queue-more", text);
  }
}

export function wirePanelToggleState(exploration: HonuaExplorationElement | null): void {
  if (!exploration) return;
  const sync = () => {
    for (const side of ["left", "right"] as const) {
      const btn = document.querySelector<HTMLButtonElement>(`[data-panel-btn="${side}"]`);
      if (btn) btn.setAttribute("aria-expanded", String(!exploration.hasAttribute(`data-collapsed-${side}`)));
    }
  };
  sync();
  const observer = new MutationObserver(sync);
  observer.observe(exploration, { attributes: true, attributeFilter: ["data-collapsed-left", "data-collapsed-right"] });
}

function syncThemeButton(btn: HTMLButtonElement, next: "light" | "dark"): void {
  const dark = next === "dark";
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
  syncThemeButton(btn, next);
  if (exploration.context.getSnapshot().allFeatures.length > 0) {
    exploration.context.setVisualization({
      kind: "categorical",
      field: "status_label",
      categories: statusColorsFor(next),
    });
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

export function renderDataNote(data: EnrichedInspectionData): void {
  const noteEl = document.querySelector<HTMLElement>("[data-data-note]");
  if (!noteEl) return;
  const parts: string[] = [];
  if (data.minTs !== null && data.maxTs !== null) {
    parts.push(`Report window: ${formatReportDate(data.minTs)} – ${formatReportDate(data.maxTs)}.`);
  }
  parts.push(`${data.urgentCount} urgent, ${data.attentionCount} needing attention.`);
  if (data.nullGeomCount > 0) {
    parts.push(`${data.nullGeomCount.toLocaleString()} records lack geometry.`);
  }
  noteEl.textContent = parts.join(" ");
  noteEl.hidden = false;
}
