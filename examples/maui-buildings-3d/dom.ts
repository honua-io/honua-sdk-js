import {
  type DoorStateOptions,
  type VerificationStateOptions,
  setDoorState,
  setLoadingDetail,
  setVerificationState,
  wireProvenancePopover,
} from "../maui-roads-network/dom.js";
import { DOORS, SERVER } from "./config.js";

export {
  type DoorStateOptions,
  type VerificationStateOptions,
  setDoorState,
  setLoadingDetail,
  setVerificationState,
  wireProvenancePopover,
};

export interface DataNoteOptions {
  readonly namedCount: number;
  readonly measuredCount: number;
  readonly nullGeomCount: number;
}

export interface CappedDataNoteOptions extends DataNoteOptions {
  readonly totalCount: number | null;
  readonly loaded: number;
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
