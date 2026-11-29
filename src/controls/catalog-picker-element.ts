import type { HonuaOgcRecordResponse } from "../core/types.js";
import type { HonuaCatalogFacet } from "./catalog-picker-facets.js";
import { CATALOG_PICKER_MESSAGES, type HonuaCatalogPickerMessages } from "./catalog-picker-messages.js";
import type { HonuaCatalogPicker, HonuaCatalogPickerState, HonuaCatalogSelection } from "./catalog-picker.js";
import { HTMLElementBase, escapeHtml, globalDom, renderShadowRoot } from "./element-utils.js";
import { HOST_TEXT_TOKEN } from "./theme-tokens.js";

export type HonuaCatalogPickerMessageOverrides = Partial<
  Omit<HonuaCatalogPickerMessages, "status" | "facetLegends">
> & {
  readonly status?: Partial<HonuaCatalogPickerMessages["status"]>;
  readonly facetLegends?: Partial<HonuaCatalogPickerMessages["facetLegends"]>;
};

const DEFAULT_SEARCH_DELAY_MS = 300;
const MAX_SEARCH_DELAY_MS = 5_000;

export const CATALOG_PICKER_CSS = `:host{display:block;font:inherit;${HOST_TEXT_TOKEN}max-inline-size:100%;container-type:inline-size}
*{box-sizing:border-box}form{display:flex;flex-wrap:wrap;gap:.5rem;align-items:end}
label{display:grid;gap:.25rem;flex:1;min-inline-size:min(12rem,100%)}
input,button{font:inherit;min-block-size:2.75rem}input{inline-size:100%;min-inline-size:0;color:FieldText;background:Field}
button{cursor:pointer;color:ButtonText;background:ButtonFace}button:focus-visible,input:focus-visible{outline:2px solid currentColor;outline-offset:2px}
ul{list-style:none;padding:0;display:grid;gap:.5rem}li button{inline-size:100%;text-align:start;padding:.5rem;overflow-wrap:anywhere}
li button[aria-current="true"]{border:2px solid currentColor;font-weight:600}
.marker{display:inline-block;margin-inline-start:.5rem;padding-inline:.25rem;border:1px solid currentColor;font-size:.875em}
.facets{display:flex;flex-wrap:wrap;gap:.5rem}.facets fieldset{flex:1 1 10rem;min-inline-size:0;margin:0;padding:.5rem}
.facets label{display:flex;align-items:center;gap:.5rem;min-inline-size:0;overflow-wrap:anywhere}.facets input{inline-size:auto;min-block-size:1.5rem}
small{display:block;margin-block-start:.25rem}p{overflow-wrap:anywhere}
@media (forced-colors: active), (prefers-contrast: more){
input,button,.facets fieldset{border:1px solid CanvasText}
button{color:ButtonText;background:ButtonFace;border-color:ButtonText}
li button[aria-current="true"]{border:3px solid Highlight}
.marker{border-color:CanvasText;color:CanvasText}
button:focus-visible,input:focus-visible{outline-color:Highlight}
button:disabled,input:disabled{color:GrayText;border-color:GrayText}
}
@container (max-width: 320px){form,.facets{flex-direction:column;align-items:stretch}form button,label{inline-size:100%;min-inline-size:0}}`;

function mergeMessages(overrides: HonuaCatalogPickerMessageOverrides | undefined): HonuaCatalogPickerMessages {
  return Object.freeze({
    ...CATALOG_PICKER_MESSAGES,
    ...overrides,
    status: Object.freeze({ ...CATALOG_PICKER_MESSAGES.status, ...overrides?.status }),
    facetLegends: Object.freeze({ ...CATALOG_PICKER_MESSAGES.facetLegends, ...overrides?.facetLegends }),
  });
}

function isSelectedRecord(record: HonuaOgcRecordResponse, selection: HonuaCatalogSelection | undefined): boolean {
  if (!selection) return false;
  return selection.record === record || (record.id !== undefined && selection.record.id === record.id);
}

function resultMarkup(
  record: HonuaOgcRecordResponse,
  index: number,
  { state, messages }: { readonly state: HonuaCatalogPickerState; readonly messages: HonuaCatalogPickerMessages },
): string {
  const title =
    typeof record.properties?.title === "string"
      ? record.properties.title
      : String(record.id ?? messages.untitledResult(index + 1));
  const description = typeof record.properties?.description === "string" ? record.properties.description : "";
  const selected = isSelectedRecord(record, state.selection);
  const marker = selected
    ? `<span class="marker" aria-hidden="true">${escapeHtml(messages.selectedMarker)}</span>`
    : "";
  return `<li><button type="button" data-result="${index}" data-focus="result-${index}"${selected ? ' aria-current="true"' : ""}>${escapeHtml(title)}${marker}${description ? `<small>${escapeHtml(description)}</small>` : ""}</button></li>`;
}

function facetMarkup(facet: HonuaCatalogFacet, messages: HonuaCatalogPickerMessages): string {
  if (!facet.values.length) return "";
  const values = facet.values
    .map(
      (entry, index) =>
        `<label><input type="checkbox" data-facet="${facet.kind}" data-facet-index="${index}" data-focus="facet-${facet.kind}-${index}"${entry.selected ? " checked" : ""}>${escapeHtml(messages.facetValue(entry.value, entry.count))}</label>`,
    )
    .join("");
  return `<fieldset><legend>${escapeHtml(messages.facetLegends[facet.kind])}</legend>${values}</fieldset>`;
}

const EMPTY_STATE: HonuaCatalogPickerState = Object.freeze({ status: "idle", records: Object.freeze([]) });

/** Facet groups, the no-match notice and the results the selected facets leave visible. */
function resultsMarkup(state: HonuaCatalogPickerState, messages: HonuaCatalogPickerMessages): string {
  const visible = state.matching ?? state.records.map((_, index) => index);
  const results = visible.map((index) => resultMarkup(state.records[index]!, index, { state, messages })).join("");
  const facets = state.facets?.map((facet) => facetMarkup(facet, messages)).join("") ?? "";
  const facetGroups = facets
    ? `<div part="facets" class="facets" role="group" aria-label="${escapeHtml(messages.facetsLabel)}">${facets}</div>`
    : "";
  const facetMiss =
    state.records.length > 0 && visible.length === 0
      ? `<p part="facet-empty">${escapeHtml(messages.noFacetMatches)}</p>`
      : "";
  return `${facetGroups}${facetMiss}<ul part="results" aria-label="${escapeHtml(messages.resultsLabel)}">${results}</ul>`;
}

/** Native search form and result buttons. The caller owns and disposes `.picker`. */
export class HonuaCatalogPickerElement extends HTMLElementBase {
  public static get observedAttributes(): string[] {
    return ["label", "search-as-you-type", "search-delay"];
  }

  public attributeChangedCallback(): void {
    this.render();
  }

  #picker: HonuaCatalogPicker | undefined;
  #unsubscribe: (() => void) | undefined;
  #connected = false;
  #query = "";
  #selection: HonuaCatalogSelection | undefined;
  #messages: HonuaCatalogPickerMessages = CATALOG_PICKER_MESSAGES;
  #searchTimer: ReturnType<typeof setTimeout> | undefined;

  public get picker(): HonuaCatalogPicker | undefined {
    return this.#picker;
  }
  public set picker(value: HonuaCatalogPicker | undefined) {
    if (value === this.#picker) return;
    this.#cancelPendingSearch();
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
    this.#picker = value;
    this.#selection = value?.state.selection;
    this.#subscribe();
    this.render();
  }

  public get messages(): HonuaCatalogPickerMessages {
    return this.#messages;
  }
  public set messages(value: HonuaCatalogPickerMessageOverrides | undefined) {
    this.#messages = mergeMessages(value);
    this.render();
  }

  public connectedCallback(): void {
    this.#connected = true;
    if (!this.shadowRoot && typeof this.attachShadow === "function") this.attachShadow({ mode: "open" });
    this.#subscribe();
    this.render();
  }

  public disconnectedCallback(): void {
    this.#connected = false;
    this.#cancelPendingSearch();
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
  }

  #subscribe(): void {
    if (!this.#connected || !this.#picker || this.#unsubscribe) return;
    this.#unsubscribe = this.#picker.subscribe((state) => {
      this.render();
      if (state.selection && state.selection !== this.#selection) {
        this.#selection = state.selection;
        const Event = globalDom.CustomEvent;
        if (Event && typeof this.dispatchEvent === "function") {
          this.dispatchEvent(
            new Event<HonuaCatalogSelection>("honua-catalog-select", {
              detail: state.selection,
              bubbles: true,
              composed: true,
            }),
          );
        }
      }
    });
  }

  public render(): void {
    const root = this.shadowRoot;
    if (!root) return;
    const messages = this.#messages;
    const active = root.activeElement as HTMLElement | null;
    const focus = active?.getAttribute("data-focus");
    const editing = focus === "query" ? (active as HTMLInputElement) : undefined;
    const caret = editing
      ? ([editing.selectionStart, editing.selectionEnd, editing.selectionDirection] as const)
      : undefined;
    const state = this.#picker?.state;
    const busy = state?.status === "loading" || state?.status === "selecting";
    renderShadowRoot(
      root,
      CATALOG_PICKER_CSS,
      `<section part="root" aria-label="${escapeHtml(this.getAttribute?.("label") ?? messages.label)}" aria-busy="${busy}">
      <form part="search"><label for="catalog-query">${escapeHtml(messages.searchLabel)}<input id="catalog-query" data-focus="query" type="search" maxlength="256" value="${escapeHtml(this.#query)}" ${this.#picker ? "" : "disabled"}></label>
      <button type="submit" data-focus="search" ${this.#picker ? "" : "disabled"}>${escapeHtml(messages.searchAction)}</button></form>
      <p part="status" role="status" aria-live="polite">${escapeHtml(state ? messages.status[state.status] : messages.noCatalog)}</p>
      ${resultsMarkup(state ?? EMPTY_STATE, messages)}</section>`,
    );
    this.#bind(root);
    // State changes replace the markup; restore the native keyboard position.
    if (focus) root.querySelector<HTMLElement>(`[data-focus="${focus}"]`)?.focus();
    if (caret && caret[0] !== null && caret[1] !== null)
      root
        .querySelector<HTMLInputElement>("#catalog-query")
        ?.setSelectionRange(caret[0], caret[1], caret[2] ?? undefined);
  }

  #bind(root: ShadowRoot): void {
    const input = root.querySelector<HTMLInputElement>("#catalog-query");
    input?.addEventListener("input", () => {
      this.#query = input.value;
      if (this.hasAttribute("search-as-you-type")) this.#scheduleSearch();
    });
    root.querySelector("form")?.addEventListener("submit", (event) => {
      event.preventDefault();
      if (input) this.#query = input.value;
      this.#search();
    });
    for (const button of root.querySelectorAll<HTMLButtonElement>("[data-result]")) {
      button.addEventListener("click", () => {
        this.#cancelPendingSearch();
        void this.#picker?.select(Number(button.dataset.result)).catch(() => {});
      });
    }
    for (const checkbox of root.querySelectorAll<HTMLInputElement>("[data-facet]")) {
      checkbox.addEventListener("change", () => this.#toggleFacet(checkbox));
    }
  }

  #toggleFacet(checkbox: HTMLInputElement): void {
    const facet = this.#picker?.state.facets?.find((candidate) => candidate.kind === checkbox.dataset.facet);
    const entry = facet?.values[Number(checkbox.dataset.facetIndex)];
    if (facet && entry) this.#picker?.toggleFacet(facet.kind, entry.value);
  }

  #searchDelay(): number {
    const delay = Number(this.getAttribute("search-delay") ?? DEFAULT_SEARCH_DELAY_MS);
    return Number.isFinite(delay) ? Math.min(Math.max(delay, 0), MAX_SEARCH_DELAY_MS) : DEFAULT_SEARCH_DELAY_MS;
  }

  #scheduleSearch(): void {
    this.#cancelPendingSearch();
    this.#searchTimer = setTimeout(() => this.#search(), this.#searchDelay());
  }

  #search(): void {
    this.#cancelPendingSearch();
    void this.#picker?.search(this.#query).catch(() => {
      /* Native maxlength bounds user input. */
    });
  }

  #cancelPendingSearch(): void {
    clearTimeout(this.#searchTimer);
    this.#searchTimer = undefined;
  }
}

export function defineHonuaCatalogPicker(registry: CustomElementRegistry | undefined = globalDom.customElements): void {
  if (registry && !registry.get("honua-catalog-picker"))
    registry.define("honua-catalog-picker", HonuaCatalogPickerElement);
}
