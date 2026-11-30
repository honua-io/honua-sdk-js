/**
 * `<honua-feature-table-records>`: the related records and attachments of
 * the feature selected in a `<honua-feature-table>`. Bind both to one
 * `<honua-exploration>` and the panel follows the shared selection; nothing
 * calls the table.
 *
 * ```html
 * <honua-exploration id="parcels-view" sources="parcels"></honua-exploration>
 * <honua-feature-table id="parcel-table" exploration="parcels-view"></honua-feature-table>
 * <honua-feature-table-records exploration="parcels-view"></honua-feature-table-records>
 * ```
 *
 * Assign `records` from `createHonuaFeatureRecords()`.
 *
 * @module
 */

import { HTMLElementBase, globalDom } from "../controls/element-utils.js";
import { isSourceQualifiedSelectionTarget } from "../exploration/selection.js";
import type { FeatureSelectionTarget } from "../exploration/types.js";
import { renderCspSafeShadowHtml } from "./csp-styles.js";
import {
  FEATURE_TABLE_RECORDS_STYLES,
  type HonuaFeatureTableRecordsMessages,
  featureTableRecordsHtml,
} from "./feature-table-records-view.js";
import type { HonuaFeatureRecordsController } from "./feature-table-records.js";

export type { HonuaFeatureTableRecordsMessages } from "./feature-table-records-view.js";

type AnyRecords = HonuaFeatureRecordsController<Record<string, unknown>>;

export class HonuaFeatureTableRecordsElement extends HTMLElementBase {
  public static get observedAttributes(): string[] {
    return ["label"];
  }

  #records: AnyRecords | undefined;
  #unsubscribe: (() => void) | undefined;
  #messages: HonuaFeatureTableRecordsMessages = {};
  #confirming: string | undefined;
  #pendingFocus: string | undefined;
  /** Held here because a re-render (progress, a page loading) replaces the file input and clears it. */
  #chosenFile: File | undefined;

  public get records(): AnyRecords | undefined {
    return this.#records;
  }

  public set records(records: AnyRecords | undefined) {
    if (records === this.#records) return;
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
    this.#records = records;
    this.#subscribe();
    this.render();
  }

  public get messages(): HonuaFeatureTableRecordsMessages {
    return this.#messages;
  }

  public set messages(messages: HonuaFeatureTableRecordsMessages | undefined) {
    this.#messages = messages ?? {};
    this.render();
  }

  /** Show the first selected feature of the records' source; a selection without one clears the panel. */
  public followSelection(selection: readonly FeatureSelectionTarget[]): Promise<void> {
    const records = this.#records;
    if (!records) return Promise.resolve();
    const target = selection
      .filter(isSourceQualifiedSelectionTarget)
      .find((candidate) => candidate.sourceId === records.sourceId);
    this.#confirming = undefined;
    return records.open(target);
  }

  public connectedCallback(): void {
    this.#subscribe();
    this.render();
  }

  public disconnectedCallback(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
    this.#records?.cancelTransfer();
  }

  public attributeChangedCallback(): void {
    this.render();
  }

  #subscribe(): void {
    if (!this.#records || this.#unsubscribe || !this.isConnected) return;
    this.#unsubscribe = this.#records.subscribe(() => this.render());
  }

  public render(): void {
    if (!this.isConnected) return;
    const root = this.shadowRoot ?? this.#attachRoot();
    const focused = (root.activeElement as HTMLElement | null)?.dataset?.focus ?? this.#strandedFocus();
    const snapshot = this.#records?.snapshot ?? {
      related: [],
      attachments: { status: "idle", items: [], truncated: false },
    };
    const html = featureTableRecordsHtml({
      ...(this.#chosenFile ? { chosenFile: this.#chosenFile.name } : {}),
      label: this.#messages.label ?? this.getAttribute("label") ?? "Related records and attachments",
      snapshot,
      messages: this.#messages,
      ...(this.#confirming === undefined ? {} : { confirming: this.#confirming }),
    });
    renderCspSafeShadowHtml(root, `<style>${FEATURE_TABLE_RECORDS_STYLES}</style>${html}`);
    if (focused) this.#focus(focused);
  }

  #attachRoot(): ShadowRoot {
    const root = this.attachShadow({ mode: "open" });
    root.addEventListener("click", (event) => this.#onClick(event));
    root.addEventListener("change", (event) => {
      const input = event.target as HTMLInputElement | null;
      if (input?.dataset?.file !== undefined) this.#chosenFile = input.files?.[0];
      this.render();
    });
    return root;
  }

  /** Focus the control with `key`; one disabled for now (a pager while its page loads) gets focus back once it is enabled. */
  #focus(key: string): void {
    const controls = this.shadowRoot?.querySelectorAll<HTMLElement>("[data-focus]") ?? [];
    const control = [...controls].find((candidate) => candidate.dataset.focus === key);
    this.#pendingFocus = control && !(control as HTMLButtonElement).disabled ? undefined : key;
    control?.focus();
  }

  /** The control focus fell off when it was disabled, while focus has not moved anywhere else since. */
  #strandedFocus(): string | undefined {
    const active = globalDom.document?.activeElement;
    return active === globalDom.document?.body || active === this ? this.#pendingFocus : undefined;
  }

  #onClick(event: Event): void {
    const button = (event.target as Element | null)?.closest?.("button");
    const records = this.#records;
    if (!button || !records) return;
    const data = (button as HTMLButtonElement).dataset;
    if (data.relatedPage) {
      const [id, page] = data.relatedPage.split(":").map(Number);
      void records.showRelatedPage(id ?? -1, page ?? -1);
    } else if (data.upload !== undefined) {
      const file = this.#chosenFile;
      this.#chosenFile = undefined;
      if (file) void records.addAttachment(file);
    } else if (data.cancel !== undefined) records.cancelTransfer();
    else if (data.undo) void records.undoAttachment(this.#attachmentId(data.undo));
    else this.#onDeleteStep(data, records);
  }

  #onDeleteStep(data: DOMStringMap, records: AnyRecords): void {
    if (data.delete) this.#confirming = data.delete;
    else if (data.keep) this.#confirming = undefined;
    else if (data.confirmDelete) {
      this.#confirming = undefined;
      void records.deleteAttachment(this.#attachmentId(data.confirmDelete));
    }
    this.render();
    const focus = data.delete ? `keep-${data.delete}` : data.keep ? `delete-${data.keep}` : undefined;
    if (focus) this.#focus(focus);
  }

  /** The attachment id as the list holds it, so numeric ids stay numbers. */
  #attachmentId(text: string) {
    const entry = this.#records?.snapshot.attachments.items.find((item) => String(item.info.id) === text);
    return entry?.info.id ?? text;
  }
}

/** Register `<honua-feature-table-records>` once. */
export function defineHonuaFeatureTableRecords(registry = globalDom.customElements): void {
  if (registry && !registry.get("honua-feature-table-records")) {
    registry.define("honua-feature-table-records", HonuaFeatureTableRecordsElement);
  }
}
