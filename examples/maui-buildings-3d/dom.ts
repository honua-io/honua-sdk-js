import { DOORS, type DoorId, SERVER, type Tone } from "./config.js";

export interface DoorStateOptions {
  readonly id: DoorId;
  readonly badge: string;
  readonly tone: Tone;
  readonly metrics: string;
  readonly sub?: string;
}

export interface VerificationStateOptions {
  readonly tone: Tone;
  readonly text: string;
  readonly pillLabel?: string;
}

export interface DataNoteOptions {
  readonly namedCount: number;
  readonly measuredCount: number;
  readonly nullGeomCount: number;
}

export interface CappedDataNoteOptions extends DataNoteOptions {
  readonly totalCount: number | null;
  readonly loaded: number;
}

export function setDoorState(options: DoorStateOptions): void {
  const badgeEl = document.querySelector<HTMLElement>(`[data-door-badge="${options.id}"]`);
  const metricsEl = document.querySelector<HTMLElement>(`[data-door="${options.id}"]`);
  if (badgeEl) {
    badgeEl.textContent = options.badge;
    badgeEl.dataset.tone = options.tone;
  }
  if (!metricsEl) return;
  metricsEl.replaceChildren();
  if (options.sub) {
    const main = document.createElement("span");
    main.textContent = options.metrics;
    const detail = document.createElement("span");
    detail.className = "door-metrics-sub";
    detail.textContent = options.sub;
    metricsEl.append(main, detail);
    return;
  }
  metricsEl.textContent = options.metrics;
}

export function setVerificationState(options: VerificationStateOptions): void {
  const banner = document.querySelector<HTMLElement>("[data-verify-banner]");
  const label = document.querySelector<HTMLElement>("[data-verify-text]");
  const topDot = document.querySelector<HTMLElement>("[data-overall-dot]");
  const pill = document.querySelector<HTMLElement>("[data-provenance-label]");
  if (banner) banner.dataset.tone = options.tone;
  if (label) label.textContent = options.text;
  if (topDot) topDot.dataset.tone = options.tone;
  if (pill && options.pillLabel) pill.textContent = options.pillLabel;
}

export function setLoadingDetail(title: string, detail: string): void {
  const titleEl = document.querySelector<HTMLElement>("[data-loading-title]");
  const detailEl = document.querySelector<HTMLElement>("[data-loading-detail]");
  if (titleEl) titleEl.textContent = title;
  if (detailEl) detailEl.textContent = detail;
}

export function syncServerLinks(): void {
  const host = new URL(SERVER).host;
  const serverLink = document.querySelector<HTMLAnchorElement>("[data-server-link]");
  if (serverLink) {
    serverLink.href = SERVER;
    serverLink.textContent = host;
  }
  for (const door of DOORS) {
    const link = document.querySelector<HTMLAnchorElement>(`[data-door-link="${door.id}"]`);
    if (link) link.href = door.inspectUrl;
  }
  const errorLink = document.querySelector<HTMLAnchorElement>("[data-error-link]");
  if (errorLink) errorLink.href = DOORS[0].inspectUrl;
}

function openProvenancePopover(): void {
  const trigger = document.querySelector<HTMLButtonElement>("[data-provenance-btn]");
  const popover = document.querySelector<HTMLElement>("[data-provenance-popover]");
  if (!trigger || !popover) return;
  popover.hidden = false;
  trigger.setAttribute("aria-expanded", "true");
}

function closeProvenancePopover(): void {
  const trigger = document.querySelector<HTMLButtonElement>("[data-provenance-btn]");
  const popover = document.querySelector<HTMLElement>("[data-provenance-popover]");
  if (!trigger || !popover) return;
  popover.hidden = true;
  trigger.setAttribute("aria-expanded", "false");
}

export function wireProvenancePopover(): void {
  const trigger = document.querySelector<HTMLButtonElement>("[data-provenance-btn]");
  const popover = document.querySelector<HTMLElement>("[data-provenance-popover]");
  const closeBtn = document.querySelector<HTMLButtonElement>("[data-provenance-close]");
  if (!trigger || !popover) return;

  trigger.addEventListener("click", (e) => {
    e.stopPropagation();
    if (popover.hidden) openProvenancePopover();
    else closeProvenancePopover();
  });
  closeBtn?.addEventListener("click", () => closeProvenancePopover());
  document.addEventListener("click", (e) => {
    if (!popover.hidden && !popover.contains(e.target as Node) && !trigger.contains(e.target as Node)) {
      closeProvenancePopover();
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !popover.hidden) {
      closeProvenancePopover();
      trigger.focus();
    }
  });
}

function wireHudCollapseToggle(): void {
  const hud = document.querySelector<HTMLElement>("[data-structural-hud]");
  const hudBody = document.querySelector<HTMLElement>("[data-hud-body]");
  const hudBtn = document.querySelector<HTMLButtonElement>("[data-hud-collapse]");
  if (!hud || !hudBody || !hudBtn) return;
  hudBtn.addEventListener("click", () => {
    const nextCollapsed = hud.dataset.collapsed !== "true";
    hud.dataset.collapsed = String(nextCollapsed);
    hudBody.hidden = nextCollapsed;
    hudBtn.setAttribute("aria-expanded", String(!nextCollapsed));
    hudBtn.setAttribute("aria-label", nextCollapsed ? "Expand structural lens" : "Collapse structural lens");
  });
}

function wireRegistryToggle(): void {
  const drawer = document.querySelector<HTMLElement>("[data-registry-drawer]");
  const body = document.querySelector<HTMLElement>("[data-registry-body]");
  const toggleBtn = document.querySelector<HTMLButtonElement>("[data-registry-toggle]");
  if (!drawer || !body || !toggleBtn) return;
  toggleBtn.addEventListener("click", () => {
    const nextExpanded = drawer.dataset.expanded !== "true";
    drawer.dataset.expanded = String(nextExpanded);
    body.hidden = !nextExpanded;
    toggleBtn.setAttribute("aria-expanded", String(nextExpanded));
  });
}

export function wireHudAndRegistryToggles(): void {
  wireHudCollapseToggle();
  wireRegistryToggle();
}

function writeDataNote(parts: readonly string[]): void {
  const noteEl = document.querySelector<HTMLElement>("[data-data-note]");
  if (!noteEl) return;
  noteEl.textContent = parts.join(" ");
  noteEl.hidden = false;
}

export function renderFullDataNote(options: DataNoteOptions): void {
  const parts: string[] = [
    `${options.measuredCount.toLocaleString()} measured heights and ${options.namedCount.toLocaleString()} named structures in this view.`,
  ];
  if (options.nullGeomCount > 0) parts.push(`${options.nullGeomCount.toLocaleString()} records lack geometry.`);
  writeDataNote(parts);
}

export function renderCappedDataNote(options: CappedDataNoteOptions): void {
  const totalLabel = options.totalCount !== null ? ` of ${options.totalCount.toLocaleString()}` : "";
  const parts: string[] = [
    `${options.measuredCount.toLocaleString()} measured heights and ${options.namedCount.toLocaleString()} named structures in this view.`,
    `Capped at ${options.loaded.toLocaleString()}${totalLabel} footprints.`,
  ];
  if (options.nullGeomCount > 0) parts.push(`${options.nullGeomCount.toLocaleString()} records lack geometry.`);
  writeDataNote(parts);
}
