/** Markup and control wiring of `<honua-add-data>`. */

import { escapeHtml } from "../controls/element-utils.js";
import { HOST_TEXT_TOKEN } from "../controls/theme-tokens.js";
import type { HonuaSessionLayer } from "./add-data-layers.js";
import { renderCspSafeShadowHtml } from "./csp-styles.js";
import type { HonuaSessionDataError, HonuaSessionFile } from "./session-data-types.js";

export type HonuaAddDataStatus = "idle" | "reading" | "added" | "removed" | "error";

/** Replaceable user-visible text. */
export interface HonuaAddDataMessages {
  readonly label?: string;
  readonly fileLabel?: string;
  readonly urlLabel?: string;
  readonly addUrl?: string;
  readonly remove?: (layerName: string) => string;
  readonly idle?: string;
  readonly reading?: string;
  readonly added?: (layer: HonuaSessionLayer) => string;
  readonly removed?: (layerName: string) => string;
  /** Text for a failure; defaults to the error message. */
  readonly error?: (error: HonuaSessionDataError) => string;
  readonly noMap?: string;
}

export interface AddDataView {
  readonly label: string;
  readonly status: HonuaAddDataStatus;
  readonly statusText: string;
  readonly layers: readonly HonuaSessionLayer[];
  readonly messages: HonuaAddDataMessages;
}

export interface AddDataControls {
  addFile(file: HonuaSessionFile): void;
  addUrl(url: string): void;
  removeLayer(layerId: string): void;
}

const ACCEPTED_FILES = ".geojson,.json,.csv,.parquet,.geoparquet,.pmtiles";

const STYLES = `
:host { display: block; ${HOST_TEXT_TOKEN} }
section { display: grid; gap: 0.5rem; }
h3, p { margin: 0; }
[part="dropzone"] { display: grid; gap: 0.25rem; padding-block: 0.75rem; padding-inline: 0.75rem; border: 1px dashed currentColor; }
form { display: flex; gap: 0.25rem; flex-wrap: wrap; }
input[type="url"] { flex: 1 1 12rem; min-inline-size: 0; }
ul { margin: 0; padding-inline-start: 1.25rem; }
`;

/** Render the panel and bind its controls to freshly rendered nodes. */
export function renderAddDataPanel(root: ShadowRoot, view: AddDataView, controls: AddDataControls): void {
  const { label, messages } = view;
  const status =
    view.status === "idle" ? (messages.idle ?? "Drop a GeoJSON, CSV, GeoParquet or PMTiles file.") : view.statusText;
  const role = view.status === "error" ? "alert" : "status";
  renderCspSafeShadowHtml(
    root,
    `<style>${STYLES}</style><section part="add-data" aria-label="${escapeHtml(label)}" aria-busy="${String(
      view.status === "reading",
    )}"><h3 part="label">${escapeHtml(label)}</h3>${inputsHtml(messages)}<p part="status" role="${role}" aria-live="polite">${escapeHtml(
      status,
    )}</p>${layerListHtml(view.layers, messages)}</section>`,
  );
  bindControls(root, controls);
}

function inputsHtml(messages: HonuaAddDataMessages): string {
  const file = escapeHtml(messages.fileLabel ?? "Choose a file");
  const url = escapeHtml(messages.urlLabel ?? "Data URL");
  const add = escapeHtml(messages.addUrl ?? "Add");
  return `<div part="dropzone" data-dropzone><label>${file} <input type="file" name="file" accept="${ACCEPTED_FILES}" /></label></div><form part="url-form"><label for="honua-add-data-url">${url}</label><input id="honua-add-data-url" type="url" name="url" inputmode="url" /><button type="submit">${add}</button></form>`;
}

function layerListHtml(layers: readonly HonuaSessionLayer[], messages: HonuaAddDataMessages): string {
  const items = layers
    .map((layer) => {
      const removeLabel = messages.remove?.(layer.name) ?? `Remove ${layer.name}`;
      return `<li><span part="layer-name">${escapeHtml(layer.name)}</span> <button type="button" part="remove" data-remove="${escapeHtml(layer.id)}">${escapeHtml(removeLabel)}</button></li>`;
    })
    .join("");
  return items ? `<ul part="layers">${items}</ul>` : "";
}

function bindControls(root: ShadowRoot, controls: AddDataControls): void {
  const dropzone = root.querySelector<HTMLElement>("[data-dropzone]");
  dropzone?.addEventListener("dragover", (event) => event.preventDefault());
  dropzone?.addEventListener("drop", (event) => {
    event.preventDefault();
    const file = event.dataTransfer?.files?.[0];
    if (file) controls.addFile(file);
  });
  root.querySelector<HTMLInputElement>("input[type=file]")?.addEventListener("change", (event) => {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (file) controls.addFile(file);
  });
  root.querySelector("form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    controls.addUrl(root.querySelector<HTMLInputElement>("input[type=url]")?.value ?? "");
  });
  root.querySelectorAll<HTMLButtonElement>("button[data-remove]").forEach((button) => {
    button.addEventListener("click", () => controls.removeLayer(button.dataset.remove ?? ""));
  });
}

/** The default status line after a layer was added. */
export function addedText(layer: HonuaSessionLayer): string {
  const features = layer.featureCount === 1 ? "feature" : "features";
  const skipped = layer.skippedRows ? `, ${layer.skippedRows.toLocaleString()} rows without coordinates skipped` : "";
  const count =
    layer.featureCount === undefined ? "" : ` (${layer.featureCount.toLocaleString()} ${features}${skipped})`;
  return `Added ${layer.name}${count} for this session.`;
}
