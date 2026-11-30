/**
 * Markup of `<honua-feature-table-records>`: one labelled section per
 * relationship with a server-paged table, and an attachments section with
 * add, undo and confirmed delete, and a progress bar with cancel.
 *
 * @module
 */

import { escapeHtml } from "../controls/element-utils.js";
import { themedCss } from "../controls/theme-tokens.js";
import type { HonuaTypedFeature } from "../core/types.js";
import type {
  HonuaFeatureRecordsAttachment,
  HonuaFeatureRecordsAttachmentSection,
  HonuaFeatureRecordsRelatedSection,
  HonuaFeatureRecordsSnapshot,
  HonuaFeatureRecordsTransfer,
} from "./feature-table-records.js";

/** Replaceable user-visible text. */
export interface HonuaFeatureTableRecordsMessages {
  readonly label?: string;
  readonly empty?: string;
  readonly loading?: string;
  readonly noRelated?: string;
  readonly previous?: string;
  readonly next?: string;
  readonly page?: (page: number) => string;
  readonly attachments?: string;
  readonly noAttachments?: string;
  readonly addAttachment?: string;
  readonly upload?: string;
  readonly undoLabel?: (name: string) => string;
  readonly deleteLabel?: (name: string) => string;
  readonly confirmDeleteLabel?: (name: string) => string;
  readonly keep?: string;
  readonly cancel?: string;
  readonly transferring?: (name: string) => string;
  readonly chosen?: (name: string) => string;
}

export interface FeatureTableRecordsView<T> {
  readonly label: string;
  readonly snapshot: HonuaFeatureRecordsSnapshot<T>;
  readonly confirming?: string;
  /** Name of the file waiting for Upload. */
  readonly chosenFile?: string;
  readonly messages: HonuaFeatureTableRecordsMessages;
}

const MAX_COLUMNS = 6;

export const FEATURE_TABLE_RECORDS_STYLES = themedCss`
  :host { display: block; color: var(--honua-ui-fg); font: 14px/1.4 system-ui, sans-serif; }
  section { display: grid; gap: 0.5rem; }
  h3, h4, p { margin: 0; }
  table { border-collapse: collapse; }
  th, td { border: 1px solid var(--honua-ui-border); padding: 2px 6px; text-align: start; }
  .row { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; }
  ul { margin: 0; padding-inline-start: 1.25rem; display: grid; gap: 0.25rem; }
  button, input { font: inherit; color: inherit; }
  button {
    min-height: 32px; padding-inline: 10px; cursor: pointer;
    background: var(--honua-ui-bg); border: 1px solid var(--honua-ui-muted); border-radius: 6px;
  }
  button:disabled { cursor: not-allowed; opacity: 0.6; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--honua-ui-accent); outline-offset: 2px; }
  [role="alert"] { color: var(--honua-ui-danger); }
`;

function columns<T>(section: HonuaFeatureRecordsRelatedSection<T>): readonly string[] {
  const named = section.fields.map((field) => field.name);
  const first = section.items[0]?.attributes as Record<string, unknown> | undefined;
  return (named.length > 0 ? named : Object.keys(first ?? {})).slice(0, MAX_COLUMNS);
}

function cell(feature: HonuaTypedFeature<unknown>, field: string): string {
  const value = (feature.attributes as Record<string, unknown> | null)?.[field];
  return escapeHtml(value === null || value === undefined ? "" : String(value));
}

function relatedTable<T>(section: HonuaFeatureRecordsRelatedSection<T>): string {
  const fields = columns(section);
  const head = fields.map((field) => `<th scope="col">${escapeHtml(field)}</th>`).join("");
  const rows = section.items
    .map(
      (item) =>
        `<tr>${fields.map((field) => `<td>${cell(item as HonuaTypedFeature<unknown>, field)}</td>`).join("")}</tr>`,
    )
    .join("");
  return `<table><caption>${escapeHtml(section.label)}</caption><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`;
}

function relatedSection<T>(section: HonuaFeatureRecordsRelatedSection<T>, messages: HonuaFeatureTableRecordsMessages) {
  const heading = `<h4 id="related-${section.id}">${escapeHtml(section.label)}</h4>`;
  const body =
    section.status === "error"
      ? `<p role="alert">${escapeHtml(section.message ?? "")}</p>`
      : section.status === "loading"
        ? `<p>${escapeHtml(messages.loading ?? "Loading…")}</p>`
        : section.items.length === 0
          ? `<p>${escapeHtml(messages.noRelated ?? "No related records.")}</p>`
          : relatedTable(section);
  const pager = `<div class="row"><button type="button" data-focus="prev-${section.id}" data-related-page="${section.id}:${section.page - 1}"${section.page === 0 ? " disabled" : ""}>${escapeHtml(messages.previous ?? "Previous")}</button><span>${escapeHtml(messages.page?.(section.page + 1) ?? `Page ${section.page + 1}`)}</span><button type="button" data-focus="next-${section.id}" data-related-page="${section.id}:${section.page + 1}"${section.hasMore ? "" : " disabled"}>${escapeHtml(messages.next ?? "Next")}</button></div>`;
  return `<section aria-labelledby="related-${section.id}" aria-busy="${String(section.status === "loading")}">${heading}${body}${pager}</section>`;
}

function attachmentItem(
  item: HonuaFeatureRecordsAttachment,
  confirming: string | undefined,
  messages: HonuaFeatureTableRecordsMessages,
) {
  const id = escapeHtml(String(item.info.id));
  const name = item.info.name ?? String(item.info.id);
  const size = item.info.size === undefined ? "" : ` (${item.info.size} bytes)`;
  const label = `<span>${escapeHtml(name + size)}</span>`;
  if (confirming === String(item.info.id)) {
    return `<li class="row">${label}<button type="button" data-focus="confirm-${id}" data-confirm-delete="${id}">${escapeHtml(messages.confirmDeleteLabel?.(name) ?? `Delete ${name}; this cannot be undone`)}</button><button type="button" data-focus="keep-${id}" data-keep="${id}">${escapeHtml(messages.keep ?? "Keep")}</button></li>`;
  }
  const undo = item.addedHere
    ? `<button type="button" data-focus="undo-${id}" data-undo="${id}">${escapeHtml(messages.undoLabel?.(name) ?? `Undo add of ${name}`)}</button>`
    : "";
  return `<li class="row">${label}${undo}<button type="button" data-focus="delete-${id}" data-delete="${id}">${escapeHtml(messages.deleteLabel?.(name) ?? `Delete ${name}`)}</button></li>`;
}

function transferRow(transfer: HonuaFeatureRecordsTransfer | undefined, messages: HonuaFeatureTableRecordsMessages) {
  if (!transfer) return "";
  const label = escapeHtml(messages.transferring?.(transfer.name) ?? `Transferring ${transfer.name}`);
  const value =
    transfer.determinate && transfer.totalBytes ? ` max="${transfer.totalBytes}" value="${transfer.loadedBytes}"` : "";
  return `<div class="row"><progress aria-label="${label}"${value}></progress><button type="button" data-focus="cancel" data-cancel>${escapeHtml(messages.cancel ?? "Cancel")}</button></div>`;
}

function uploadRow(
  section: HonuaFeatureRecordsAttachmentSection,
  transfer: HonuaFeatureRecordsTransfer | undefined,
  messages: HonuaFeatureTableRecordsMessages,
) {
  const blocked = section.uploadUnavailable;
  const disabled = blocked || transfer ? " disabled" : "";
  const reason = blocked ? `<p id="upload-unavailable">${escapeHtml(blocked)}</p>` : "";
  const described = blocked ? ` aria-describedby="upload-unavailable"` : "";
  return `<div class="row"><label for="attachment-file">${escapeHtml(messages.addAttachment ?? "Add attachment")}</label><input type="file" id="attachment-file" data-file${disabled}${described}><button type="button" data-focus="upload" data-upload${disabled}${described}>${escapeHtml(messages.upload ?? "Upload")}</button></div>${reason}`;
}

function chosenLine<T>(view: FeatureTableRecordsView<T>): string {
  const name = view.chosenFile;
  return name ? `<p data-chosen>${escapeHtml(view.messages.chosen?.(name) ?? `Ready to upload: ${name}`)}</p>` : "";
}

function attachmentsSection<T>(view: FeatureTableRecordsView<T>): string {
  const { attachments, transfer } = view.snapshot;
  const { messages } = view;
  const message = attachments.message
    ? `<p${attachments.status === "error" ? ' role="alert"' : ""}>${escapeHtml(attachments.message)}</p>`
    : "";
  const items = attachments.items.map((item) => attachmentItem(item, view.confirming, messages)).join("");
  const list =
    items === "" && attachments.status === "ready"
      ? `<p>${escapeHtml(messages.noAttachments ?? "No attachments.")}</p>`
      : `<ul>${items}</ul>`;
  return `<section aria-labelledby="attachments-heading"><h4 id="attachments-heading">${escapeHtml(messages.attachments ?? "Attachments")}</h4>${message}${list}${uploadRow(attachments, transfer, messages)}${chosenLine(view)}${transferRow(transfer, messages)}</section>`;
}

/** The panel's body markup, without its stylesheet. */
export function featureTableRecordsHtml<T>(view: FeatureTableRecordsView<T>): string {
  const { snapshot, messages } = view;
  const notice = snapshot.notice;
  const status = `<p data-notice role="${notice?.kind === "error" ? "alert" : "status"}" aria-live="polite">${escapeHtml(notice?.text ?? "")}</p>`;
  const body = snapshot.target
    ? `${snapshot.related.map((section) => relatedSection(section, messages)).join("")}${attachmentsSection(view)}`
    : `<p>${escapeHtml(messages.empty ?? "Select a feature in the table to see its related records and attachments.")}</p>`;
  const label = escapeHtml(view.label);
  return `<section aria-label="${label}"><h3>${label}</h3>${status}${body}</section>`;
}
