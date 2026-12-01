import type {
  HonuaGeocodeSelectDetail,
  HonuaSearchDetail,
  HonuaSearchGeocodeCandidate,
  HonuaSearchGeocodeSuggestion,
  HonuaSearchGeocoderLike,
  HonuaSearchMessages,
  HonuaSearchResult,
  HonuaSelectionChangeDetail,
  HonuaViewportState,
} from "../types.js";
import { HonuaElementBase, escapeAttribute, escapeHtml } from "./base.js";
import { searchStyles } from "./styles-elements.js";
import { baseStyles } from "./styles.js";

/**
 * `<honua-search>` — the survival-tier search box (issue #493).
 *
 * Two lanes:
 *
 * - **Feature search** (default) — submitting the form runs
 *   `controller.search` over the shared dataset state and renders selectable
 *   feature results (the pre-existing behavior).
 * - **Geocoding search** — assign the `geocoder` property a provider
 *   satisfying {@link HonuaSearchGeocoderLike} (a `HonuaGeocodingClient` from
 *   the stable `@honua/sdk-js/geocoding` entrypoint fits structurally). The
 *   input becomes an ARIA combobox with debounced typeahead suggestions
 *   (`debounce` attribute, default 250 ms) navigated with ArrowUp / ArrowDown,
 *   accepted with Enter, dismissed with Escape. Selecting a suggestion (or
 *   submitting) forward-geocodes and pans/zooms the map by writing the
 *   controller viewport (`zoom` attribute, default 15), then dispatches
 *   `honua-geocode-select`.
 */
export class HonuaSearchElement<T = Record<string, unknown>> extends HonuaElementBase<T, HonuaSearchMessages> {
  static get observedAttributes(): string[] {
    return ["for", "source", "placeholder", "label", "submit-label", "debounce", "zoom"];
  }

  #query = "";
  #results: readonly HonuaSearchResult<T>[] = [];
  #geocoder: HonuaSearchGeocoderLike | undefined;
  #suggestions: readonly HonuaSearchGeocodeSuggestion[] = [];
  #activeIndex = -1;
  #status = "";
  #suggestTimer: ReturnType<typeof setTimeout> | undefined;
  #suggestToken = 0;
  #geocodeToken = 0;

  /** The geocoding provider powering typeahead + geocode-on-submit. */
  public get geocoder(): HonuaSearchGeocoderLike | undefined {
    return this.#geocoder;
  }

  public set geocoder(geocoder: HonuaSearchGeocoderLike | undefined) {
    this.#geocoder = geocoder;
    this.#clearSuggestTimer();
    this.#suggestions = [];
    this.#activeIndex = -1;
    this.#status = "";
    this.render();
  }

  /**
   * Text rendered in the form's submit button. Defaults to `"Search"` for
   * compatibility with the original markup. The property reflects the
   * `submit-label` attribute so either caller API can supply localized text.
   */
  public get submitLabel(): string {
    return this.readStringAttribute("submit-label", "Search");
  }

  public set submitLabel(value: string | undefined) {
    this.writeStringAttribute("submit-label", value);
  }

  public disconnectedCallback(): void {
    this.#suggestToken += 1;
    this.#clearSuggestTimer();
    super.disconnectedCallback();
  }

  protected render(): void {
    const label = this.messages.label ?? this.getAttribute("label") ?? "Search";
    const placeholder = this.messages.placeholder ?? this.getAttribute("placeholder") ?? "Search";
    const submitLabel = this.messages.submitLabel ?? this.submitLabel;
    this.setShadowHtml(`
      <style>${baseStyles()}${searchStyles()}</style>
      <section class="search" part="panel" aria-label="${escapeHtml(label)}">
        <form>
          <label class="sr-only" for="honua-search-input">${escapeHtml(label)}</label>
          <input id="honua-search-input" name="q" value="${escapeAttribute(this.#query)}" placeholder="${escapeAttribute(
            placeholder,
          )}" autocomplete="off"${this.#comboboxAttributes()} />
          <button type="submit">${escapeHtml(submitLabel)}</button>
        </form>
        ${this.#geocoder ? this.#suggestionsHtml(label) : ""}
        <ul class="results" aria-live="polite">${this.#resultsHtml()}</ul>
      </section>
    `);
    this.#bindFormEvents();
    this.#bindSuggestionEvents();
    this.#bindResultEvents();
  }

  #comboboxAttributes(): string {
    if (!this.#geocoder) return "";
    const expanded = this.#suggestions.length > 0;
    const activeDesc =
      this.#activeIndex >= 0 ? ` aria-activedescendant="honua-search-option-${this.#activeIndex}"` : "";
    return ` role="combobox" aria-autocomplete="list" aria-expanded="${String(expanded)}" aria-controls="honua-search-listbox"${activeDesc}`;
  }

  #suggestionsHtml(label: string): string {
    const expanded = this.#suggestions.length > 0;
    const suggestionsLabel =
      typeof this.messages.suggestionsLabel === "function"
        ? this.messages.suggestionsLabel(label)
        : (this.messages.suggestionsLabel ?? `${label} suggestions`);
    const items = this.#suggestions
      .map(
        (suggestion, index) =>
          `<li id="honua-search-option-${index}" role="option" aria-selected="${String(
            index === this.#activeIndex,
          )}" data-suggestion-index="${index}">${escapeHtml(suggestion.text)}</li>`,
      )
      .join("");
    return `<ul class="suggestions" id="honua-search-listbox" role="listbox" aria-label="${escapeAttribute(
      suggestionsLabel,
    )}"${expanded ? "" : " hidden"}>${items}</ul>
      <p class="status" role="status" aria-live="polite">${escapeHtml(this.#status)}</p>`;
  }

  #resultsHtml(): string {
    return this.#results
      .map(
        (result) =>
          `<li><button type="button" data-result-id="${escapeHtml(result.id)}">${escapeHtml(result.label)}</button></li>`,
      )
      .join("");
  }

  #bindFormEvents(): void {
    const input = this.shadowRoot?.querySelector<HTMLInputElement>("input[name='q']");
    this.shadowRoot?.querySelector("form")?.addEventListener("submit", (event) => {
      event.preventDefault();
      const query = input?.value ?? "";
      if (this.#geocoder) void this.runGeocode(query);
      else void this.runSearch(query);
    });
    input?.addEventListener("input", () => {
      this.#query = input.value;
      if (this.#geocoder) this.scheduleSuggest();
    });
    if (this.#geocoder) {
      input?.addEventListener("keydown", (event) => this.onComboboxKeydown(event));
    }
  }

  #bindSuggestionEvents(): void {
    if (!this.#geocoder) return;
    const options = this.shadowRoot?.querySelectorAll<HTMLLIElement>("li[data-suggestion-index]") ?? [];
    for (const option of options) {
      option.addEventListener("click", () => {
        const index = Number(option.dataset.suggestionIndex);
        if (Number.isInteger(index)) void this.selectSuggestion(index);
      });
    }
  }

  #bindResultEvents(): void {
    const buttons = this.shadowRoot?.querySelectorAll<HTMLButtonElement>("button[data-result-id]") ?? [];
    for (const button of buttons) {
      button.addEventListener("click", () => this.#selectResultById(button.dataset.resultId));
    }
  }

  #selectResultById(resultId: string | undefined): void {
    const result = this.#results.find((candidate) => candidate.id === resultId);
    if (!result?.featureId || !result.sourceId) return;
    const detail: HonuaSelectionChangeDetail<T> = {
      sourceId: result.sourceId,
      featureId: result.featureId,
      ...(result.feature ? { feature: result.feature } : {}),
    };
    this.controller?.selectFeature(detail);
    this.dispatchTypedEvent<HonuaSelectionChangeDetail<T>>("honua-selection-change", detail);
  }

  private onComboboxKeydown(event: KeyboardEvent): void {
    if (this.#suggestions.length === 0) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const count = this.#suggestions.length;
      const offset = event.key === "ArrowDown" ? 1 : -1;
      this.#activeIndex = (this.#activeIndex + offset + count) % count;
      this.render();
      return;
    }
    if (event.key === "Enter" && this.#activeIndex >= 0) {
      event.preventDefault();
      void this.selectSuggestion(this.#activeIndex);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      this.#clearSuggestTimer();
      this.#suggestions = [];
      this.#activeIndex = -1;
      this.render();
    }
  }

  private scheduleSuggest(): void {
    this.#clearSuggestTimer();
    if (!this.#geocoder?.suggest) return;
    const text = this.#query.trim();
    if (!text) {
      this.#suggestions = [];
      this.#activeIndex = -1;
      this.render();
      return;
    }
    this.#suggestTimer = setTimeout(() => {
      this.#suggestTimer = undefined;
      void this.runSuggest(text);
    }, this.debounceMs());
  }

  private async runSuggest(text: string): Promise<void> {
    const geocoder = this.#geocoder;
    if (!geocoder?.suggest) return;
    const token = ++this.#suggestToken;
    try {
      const suggestions = await geocoder.suggest(text, { maxSuggestions: 8 });
      if (token !== this.#suggestToken) return;
      this.#suggestions = suggestions;
      this.#activeIndex = -1;
      this.render();
    } catch (error) {
      if (token !== this.#suggestToken) return;
      this.#suggestions = [];
      this.#activeIndex = -1;
      this.#status =
        error instanceof Error ? error.message : (this.messages.suggestionsUnavailable ?? "Suggestions unavailable.");
      this.render();
    }
  }

  private async selectSuggestion(index: number): Promise<void> {
    const suggestion = this.#suggestions[index];
    if (!suggestion) return;
    this.#query = suggestion.text;
    this.#suggestions = [];
    this.#activeIndex = -1;
    await this.runGeocode(suggestion.text);
  }

  private async runGeocode(query: string): Promise<void> {
    const geocoder = this.#geocoder;
    if (!geocoder) return;
    this.#clearSuggestTimer();
    this.#suggestToken += 1;
    const token = ++this.#geocodeToken;
    this.#query = query;
    this.#suggestions = [];
    this.#activeIndex = -1;
    const trimmed = query.trim();
    if (!trimmed) {
      this.#status = "";
      this.render();
      return;
    }
    try {
      const candidates = await geocoder.forwardGeocode(trimmed, { maxResults: 1 });
      if (token !== this.#geocodeToken) return;
      this.#applyGeocodeCandidate(trimmed, candidates[0]);
    } catch (error) {
      if (token !== this.#geocodeToken) return;
      this.#status = this.#formatGeocodeError(error);
      this.render();
    }
  }

  #applyGeocodeCandidate(trimmed: string, candidate: HonuaSearchGeocodeCandidate | undefined): void {
    if (!candidate) {
      this.#status = this.messages.noResults?.(trimmed) ?? `No results for "${trimmed}".`;
      this.render();
      return;
    }
    const viewport: HonuaViewportState = {
      center: [candidate.longitude, candidate.latitude],
      zoom: this.resultZoom(),
    };
    this.controller?.setViewport(viewport);
    this.#status = candidate.address;
    this.dispatchTypedEvent<HonuaGeocodeSelectDetail>("honua-geocode-select", {
      query: trimmed,
      candidate,
      viewport,
    });
    this.render();
  }

  #formatGeocodeError(error: unknown): string {
    if (error instanceof Error) return error.message;
    if (typeof this.messages.geocodingFailed === "function") return this.messages.geocodingFailed(error);
    return this.messages.geocodingFailed ?? "Geocoding failed.";
  }

  private async runSearch(query: string): Promise<void> {
    this.#query = query;
    const sourceId = this.getAttribute("source") ?? undefined;
    this.#results = await (this.controller?.search(query, { sourceId }) ?? []);
    this.dispatchTypedEvent<HonuaSearchDetail<T>>("honua-search", { query, results: this.#results });
    this.render();
  }

  private debounceMs(): number {
    const parsed = Number(this.getAttribute("debounce"));
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 250;
  }

  private resultZoom(): number {
    const parsed = Number(this.getAttribute("zoom"));
    return Number.isFinite(parsed) ? parsed : 15;
  }

  #clearSuggestTimer(): void {
    if (this.#suggestTimer === undefined) return;
    clearTimeout(this.#suggestTimer);
    this.#suggestTimer = undefined;
  }
}
