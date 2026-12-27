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
  readonly classCount: number;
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

function writeDataNote(parts: readonly string[]): void {
  const noteEl = document.querySelector<HTMLElement>("[data-data-note]");
  if (!noteEl) return;
  noteEl.textContent = parts.join(" ");
  noteEl.hidden = false;
}

export function renderFullDataNote(options: DataNoteOptions): void {
  const parts: string[] = [`${options.classCount} distinct landform classes loaded in this chapter.`];
  if (options.nullGeomCount > 0) parts.push(`${options.nullGeomCount.toLocaleString()} records lack coordinates.`);
  writeDataNote(parts);
}

export function renderCappedDataNote(options: CappedDataNoteOptions): void {
  const totalLabel = options.totalCount !== null ? ` of ${options.totalCount.toLocaleString()}` : "";
  const parts: string[] = [
    `${options.classCount} distinct landform classes loaded in this chapter.`,
    `Capped at ${options.loaded.toLocaleString()}${totalLabel} places.`,
  ];
  if (options.nullGeomCount > 0) parts.push(`${options.nullGeomCount.toLocaleString()} records lack coordinates.`);
  writeDataNote(parts);
}
