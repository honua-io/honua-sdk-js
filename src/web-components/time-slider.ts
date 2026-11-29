/**
 * `<honua-time-slider>` — the time-slider UI over the existing temporal
 * playback controller (issue #959, epic #486 "Esri Widget Cliff").
 *
 * Temporal playback has been headless since issue #497: `createTemporalPlayback`
 * (`@honua/sdk-js/map`) owns the window, the frame timer, and the filter sinks
 * that drive the map. This element is the missing *view* over that controller —
 * it introduces no second temporal model, keeps no window state of its own, and
 * never fetches or caches data. Every user gesture becomes one controller call,
 * and every rendered value comes back from the controller's own `tick` /
 * `play` / `pause` / `end` events. Layered over a realtime feed the controller
 * keeps issue #393's snapshot-plus-delta semantics untouched, because the
 * element adds nothing between the controller and its sinks.
 *
 * ## Wiring
 * ```ts doc-test=skip reason="wiring snippet requires an application host"
 * import { createTemporalPlayback } from "@honua/sdk-js/map";
 * import "@honua/app-platform/web-components";
 *
 * const playback = createTemporalPlayback({ handle: mounted, timeField: "event_time", ... });
 * document.querySelector("honua-time-slider").playback = playback;
 * ```
 *
 * The `playback` property (or the equivalent {@link HonuaTimeSliderElement.connect})
 * accepts anything shaped like {@link HonuaTimeSliderPlayback}; the element
 * never imports the controller module, so the component kit's bundle does not
 * gain the `/map` entrypoint's closure.
 *
 * ## Attributes
 * - `label` — accessible name and heading of the panel.
 * - `unavailable-reason` — honest degraded state: set this when the mounted
 *   source has no usable temporal metadata. The panel still renders, names the
 *   reason, and disables every transport control rather than offering a
 *   scrubber that cannot move anything.
 * - `speeds` — comma-separated playback rate multipliers for the speed control
 *   (default `0.5,1,2,4`). The control is hidden entirely when the bound
 *   controller exposes no `setSpeed`.
 * - `window-presets` — comma-separated window lengths offered by a preset
 *   control, each a number with an optional unit (`ms`, `s`, `m`, `h`, `d`,
 *   `w`; a bare number is milliseconds), plus `all` for one window spanning
 *   the whole extent, e.g. `1d,7d,all`. No presets render without the
 *   attribute, or when the bound controller exposes no `setWindow`. While
 *   `all` is active, step and play are disabled: there is nowhere to move.
 * - `histogram-buckets` — how many equal-width buckets the `histogramCounter`
 *   is asked to count (default 24, at most 240).
 * - `autoplay` — start playback once a controller is bound, unless the user
 *   prefers reduced motion, in which case playback waits for an explicit Play.
 *
 * ## Histogram
 * Assign `histogram` (precomputed bins) or `histogramCounter` (a callback
 * given equal buckets over the extent) to draw feature counts behind the
 * track. Bars overlapping the current window are highlighted, and the
 * scrubber's accessible description names the count in those bars.
 *
 * ## Events
 * - `honua-time-change` — `CustomEvent<HonuaTimeChangeDetail>` whenever the
 *   window moves (controller tick, scrub, step, keyboard, or preset).
 * - `honua-time-playback-change` — `CustomEvent<HonuaTimePlaybackChangeDetail>`
 *   whenever transport or rate changes (play, pause, end, speed, binding), when
 *   the controller reports an apply error, and when `autoplay` is declined.
 * - `honua-time-histogram-change` — `CustomEvent<HonuaTimeHistogramChangeDetail>`
 *   when the `histogramCounter` resolves or fails.
 *
 * ## Accessibility
 * The scrubber follows the WAI-ARIA slider pattern: `role="slider"` with
 * `aria-valuemin` / `aria-valuemax` / `aria-valuenow` in epoch milliseconds,
 * a human-readable `aria-valuetext` naming the window, `aria-orientation`, and
 * an accessible name derived from the panel label. It is a single tab stop
 * (`tabindex="0"`, pinned to `-1` while degraded) and is operable from the
 * keyboard alone: ArrowRight/ArrowUp step forward, ArrowLeft/ArrowDown step
 * back (mirrored on the inline axis under `dir="rtl"`), PageUp/PageDown move
 * ten steps, Home/End jump to the first/last window. Transport is a
 * `role="group"` of buttons with `aria-pressed` on the play/pause toggle, and
 * the window readout is a `role="status"` live region.
 *
 * Rendering is CSP-safe (`renderCspSafeShadowHtml`) and the shadow tree is
 * built exactly once: state updates mutate the existing nodes in place, so
 * handlers never accumulate, an active drag is never torn out from under the
 * pointer, and the focused control is never replaced. Theme via the shared
 * `--honua-ui-*` custom properties.
 *
 * @module
 */

import { renderCspSafeShadowHtml } from "./csp-styles.js";
import type {
  HonuaComponentStatus,
  HonuaTimeChangeDetail,
  HonuaTimeHistogramChangeDetail,
  HonuaTimePlaybackChangeDetail,
  HonuaTimeSliderHistogramBin,
  HonuaTimeSliderHistogramCounter,
  HonuaTimeSliderMessages,
  HonuaTimeSliderPlayback,
  HonuaTimeSliderWindow,
  HonuaTimeSliderWindowPreset,
} from "./types.js";

const globalDom = globalThis as typeof globalThis & {
  HTMLElement?: typeof HTMLElement;
  CustomEvent?: typeof CustomEvent;
  customElements?: CustomElementRegistry;
  getComputedStyle?: (element: Element) => { direction?: string };
  matchMedia?: (query: string) => { matches: boolean };
};

const HTMLElementBase: typeof HTMLElement = globalDom.HTMLElement ?? (class {} as unknown as typeof HTMLElement);

const DEFAULT_SPEEDS: readonly number[] = [0.5, 1, 2, 4];
/** Steps moved by PageUp / PageDown, per the WAI-ARIA slider pattern. */
const LARGE_STEP = 10;
const DEFAULT_HISTOGRAM_BUCKETS = 24;
const MAX_HISTOGRAM_BUCKETS = 240;
const WHOLE_EXTENT_PRESET = "all";
const HISTOGRAM_SUMMARY_ID = "honua-time-slider-histogram-summary";

const DURATION_UNITS_MS: Readonly<Record<string, number>> = {
  ms: 1,
  s: 1000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
  w: 604_800_000,
};

/** Largest unit first, so a preset is named in the coarsest unit that divides it evenly. */
const DURATION_NAMES: readonly (readonly [number, string])[] = [
  [604_800_000, "week"],
  [86_400_000, "day"],
  [3_600_000, "hour"],
  [60_000, "minute"],
  [1000, "second"],
];

type TimeChangeSource = HonuaTimeChangeDetail["source"];

interface PlaybackChangeExtra {
  readonly ended?: true;
  readonly error?: unknown;
  readonly autoplaySuppressed?: true;
}

export class HonuaTimeSliderElement extends HTMLElementBase {
  public static get observedAttributes(): string[] {
    return ["label", "unavailable-reason", "speeds", "window-presets", "histogram-buckets", "autoplay"];
  }

  #playback: HonuaTimeSliderPlayback | undefined;
  #subscriptions: { remove(): void }[] = [];
  #messages: HonuaTimeSliderMessages = {};
  #connected = false;
  #shape = "";
  #dragging = false;
  #disposeDrag: (() => void) | undefined;
  #suppliedHistogram: readonly HonuaTimeSliderHistogramBin[] | undefined;
  #histogramCounter: HonuaTimeSliderHistogramCounter | undefined;
  #countedHistogram: readonly HonuaTimeSliderHistogramBin[] = [];
  #histogramRequest: AbortController | undefined;
  #renderedHistogram: readonly HonuaTimeSliderHistogramBin[] | undefined;
  #renderedHistogramExtent: HonuaTimeSliderWindow | undefined;
  #autoplayConsidered = false;

  // ── binding ────────────────────────────────────────────────

  /** The temporal playback controller this slider drives and reflects. */
  public get playback(): HonuaTimeSliderPlayback | undefined {
    return this.#playback;
  }

  public set playback(playback: HonuaTimeSliderPlayback | undefined) {
    if (this.#playback === playback) return;
    this.#unsubscribe();
    this.#playback = playback;
    this.#autoplayConsidered = false;
    if (playback) this.#subscribe(playback);
    this.render();
    this.#dispatchPlaybackChange({});
    this.#refreshHistogramCounts();
    this.#considerAutoplay();
  }

  /** Binds a playback controller. Equivalent to assigning `.playback`. */
  public connect(playback: HonuaTimeSliderPlayback): void {
    this.playback = playback;
  }

  /** Caller-supplied message source; assigning re-renders the panel text. */
  public get messages(): HonuaTimeSliderMessages {
    return this.#messages;
  }

  public set messages(messages: HonuaTimeSliderMessages | undefined) {
    this.#messages = messages ?? {};
    this.render();
  }

  /**
   * Why playback is unavailable, e.g. the mounted source exposes no temporal
   * field. Reflects the `unavailable-reason` attribute.
   */
  public get unavailableReason(): string | undefined {
    return this.#attr("unavailable-reason") ?? undefined;
  }

  public set unavailableReason(reason: string | undefined) {
    if (typeof this.setAttribute !== "function") return;
    if (reason === undefined || reason === "") this.removeAttribute?.("unavailable-reason");
    else this.setAttribute("unavailable-reason", reason);
  }

  /** Playback rate multipliers offered by the speed control. */
  public get speeds(): readonly number[] {
    const declared = this.#attr("speeds");
    if (!declared) return DEFAULT_SPEEDS;
    const parsed = declared
      .split(",")
      .map((entry) => Number(entry.trim()))
      .filter((entry) => Number.isFinite(entry) && entry > 0);
    return parsed.length > 0 ? parsed : DEFAULT_SPEEDS;
  }

  public set speeds(values: readonly number[] | undefined) {
    if (typeof this.setAttribute !== "function") return;
    if (!values || values.length === 0) this.removeAttribute?.("speeds");
    else this.setAttribute("speeds", values.join(","));
  }

  /** Window lengths offered by the preset control. Reflects the `window-presets` attribute. */
  public get windowPresets(): readonly HonuaTimeSliderWindowPreset[] {
    const declared = this.#attr("window-presets");
    if (!declared) return [];
    const presets: HonuaTimeSliderWindowPreset[] = [];
    for (const token of declared.split(",")) {
      const preset = parseWindowPreset(token);
      if (preset !== undefined && !presets.includes(preset)) presets.push(preset);
    }
    return presets;
  }

  public set windowPresets(presets: readonly HonuaTimeSliderWindowPreset[] | undefined) {
    if (typeof this.setAttribute !== "function") return;
    if (!presets || presets.length === 0) this.removeAttribute?.("window-presets");
    else this.setAttribute("window-presets", presets.join(","));
  }

  /** Precomputed histogram bins drawn behind the track; takes precedence over `histogramCounter`. */
  public get histogram(): readonly HonuaTimeSliderHistogramBin[] | undefined {
    return this.#suppliedHistogram;
  }

  public set histogram(bins: readonly HonuaTimeSliderHistogramBin[] | undefined) {
    this.#suppliedHistogram = bins ? bins.filter(isUsableBin) : undefined;
    this.#refreshHistogramCounts();
    this.#sync();
  }

  /** Count callback used to build the histogram when no bins are supplied. */
  public get histogramCounter(): HonuaTimeSliderHistogramCounter | undefined {
    return this.#histogramCounter;
  }

  public set histogramCounter(counter: HonuaTimeSliderHistogramCounter | undefined) {
    if (this.#histogramCounter === counter) return;
    this.#histogramCounter = counter;
    this.#refreshHistogramCounts();
  }

  /** Bucket count requested from `histogramCounter`. Reflects the `histogram-buckets` attribute. */
  public get histogramBuckets(): number {
    const declared = Number(this.#attr("histogram-buckets"));
    if (!Number.isFinite(declared) || declared < 1) return DEFAULT_HISTOGRAM_BUCKETS;
    return Math.min(MAX_HISTOGRAM_BUCKETS, Math.trunc(declared));
  }

  public set histogramBuckets(count: number | undefined) {
    if (typeof this.setAttribute !== "function") return;
    if (count === undefined) this.removeAttribute?.("histogram-buckets");
    else this.setAttribute("histogram-buckets", String(count));
  }

  /** The bins currently drawn: the supplied ones, else the last counted ones. */
  public get histogramBins(): readonly HonuaTimeSliderHistogramBin[] {
    return this.#suppliedHistogram ?? this.#countedHistogram;
  }

  // ── derived state ──────────────────────────────────────────

  /** `unsupported` when a reason is declared, `ready` when bound, else `idle`. */
  public get status(): HonuaComponentStatus {
    if (this.unavailableReason) return "unsupported";
    return this.#playback ? "ready" : "idle";
  }

  /** The controller's current window, when one is bound. */
  public get window(): HonuaTimeSliderWindow | undefined {
    return this.#playback?.window;
  }

  /** The controller's full playable extent, when one is bound. */
  public get extent(): HonuaTimeSliderWindow | undefined {
    return this.#playback?.extent;
  }

  public get playing(): boolean {
    return this.#playback?.playing ?? false;
  }

  public get speed(): number {
    return this.#playback?.speed ?? 1;
  }

  /**
   * The configured preset matching the controller's current window: `"all"`
   * when the window spans the whole extent, else the preset of equal length.
   */
  public get windowPreset(): HonuaTimeSliderWindowPreset | undefined {
    const playback = this.#playback;
    if (!playback) return undefined;
    const presets = this.windowPresets;
    if (presets.includes(WHOLE_EXTENT_PRESET) && spansExtent(playback)) return WHOLE_EXTENT_PRESET;
    const windowMs = playback.window.end - playback.window.start;
    return presets.find((preset) => preset === windowMs);
  }

  /** Window-start position within the scrubbable range, 0..1. */
  public get progress(): number {
    const min = this.#min();
    const max = this.#max();
    const now = this.#playback?.window.start;
    if (min === undefined || max === undefined || now === undefined || max <= min) return 0;
    return Math.min(1, Math.max(0, (now - min) / (max - min)));
  }

  // ── commands ───────────────────────────────────────────────

  public play(): void {
    if (!this.#movable()) return;
    this.#playback?.play();
  }

  public pause(): void {
    this.#playback?.pause();
  }

  /** Play when paused, pause when playing. */
  public toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  /** Moves the window `count` steps forward (positive) or back (negative). */
  public step(direction: 1 | -1 = 1, count = 1): void {
    if (!this.#movable()) return;
    this.#stepBy(direction, count, "step");
  }

  /** Jumps the window start to `epochMs`, clamped by the controller. */
  public scrubTo(epochMs: number): void {
    const playback = this.#playback;
    if (!playback || !this.#movable() || !Number.isFinite(epochMs)) return;
    playback.scrub(epochMs);
    this.#afterWindowMove("scrub");
  }

  /**
   * Applies a window preset through the controller's `setWindow`. Choosing
   * `"all"` pauses playback and shows one window over the whole extent.
   */
  public selectWindowPreset(preset: HonuaTimeSliderWindowPreset): void {
    const playback = this.#playback;
    if (!playback || typeof playback.setWindow !== "function" || !this.#operable()) return;
    if (preset !== WHOLE_EXTENT_PRESET && !(Number.isFinite(preset) && preset > 0)) return;
    if (preset === WHOLE_EXTENT_PRESET && playback.playing) playback.pause();
    playback.setWindow(preset === WHOLE_EXTENT_PRESET ? playback.extent.end - playback.extent.start : preset);
    this.#afterWindowMove("preset");
  }

  /** Changes the playback rate multiplier when the controller supports it. */
  public setSpeed(multiplier: number): void {
    const playback = this.#playback;
    if (!playback || typeof playback.setSpeed !== "function") return;
    if (!Number.isFinite(multiplier) || multiplier <= 0) return;
    playback.setSpeed(multiplier);
    this.#sync();
    this.#dispatchPlaybackChange({});
  }

  // ── lifecycle ──────────────────────────────────────────────

  public attributeChangedCallback(name?: string): void {
    this.render();
    if (name === "histogram-buckets") this.#refreshHistogramCounts();
    if (name === "autoplay") this.#considerAutoplay();
  }

  public connectedCallback(): void {
    this.#connected = true;
    this.#ensureShadowRoot();
    // Reconnecting re-takes exactly the subscriptions disconnect released, so
    // a detach/reattach cycle neither strands a listener nor double-binds.
    if (this.#playback && this.#subscriptions.length === 0) this.#subscribe(this.#playback);
    this.render();
    this.#refreshHistogramCounts();
    this.#considerAutoplay();
  }

  public disconnectedCallback(): void {
    this.#connected = false;
    this.#disposeDrag?.();
    this.#disposeDrag = undefined;
    this.#dragging = false;
    this.#histogramRequest?.abort();
    this.#histogramRequest = undefined;
    this.#unsubscribe();
  }

  #considerAutoplay(): void {
    if (this.#autoplayConsidered || !this.#connected || !this.#playback) return;
    if (typeof this.hasAttribute !== "function" || !this.hasAttribute("autoplay")) return;
    this.#autoplayConsidered = true;
    if (prefersReducedMotion()) {
      this.#dispatchPlaybackChange({ autoplaySuppressed: true });
      return;
    }
    this.play();
  }

  #subscribe(playback: HonuaTimeSliderPlayback): void {
    this.#subscriptions = [
      playback.on("tick", () => {
        this.#sync();
        this.#dispatchChange("tick");
      }),
      playback.on("play", () => {
        this.#sync();
        this.#dispatchPlaybackChange({});
      }),
      playback.on("pause", () => {
        this.#sync();
        this.#dispatchPlaybackChange({});
      }),
      playback.on("end", () => {
        this.#sync();
        this.#dispatchPlaybackChange({ ended: true });
      }),
      playback.on("error", (error) => {
        this.#sync();
        this.#dispatchPlaybackChange({ error });
      }),
    ];
  }

  #unsubscribe(): void {
    for (const subscription of this.#subscriptions.splice(0)) subscription.remove();
  }

  // ── histogram counting ─────────────────────────────────────

  /**
   * Asks the counter for one count per equal bucket over the extent. Only the
   * newest request may land: each refresh aborts the one before it, so a slow
   * answer for a stale binding never overwrites a fresh one.
   */
  #refreshHistogramCounts(): void {
    this.#histogramRequest?.abort();
    this.#histogramRequest = undefined;
    // Counts belong to the request that produced them: drop them before asking again.
    if (this.#countedHistogram.length > 0) {
      this.#countedHistogram = [];
      this.#sync();
    }
    const counter = this.#histogramCounter;
    const playback = this.#playback;
    if (!counter || !playback || this.#suppliedHistogram || !this.#connected) return;
    const buckets = equalBuckets(playback.extent, this.histogramBuckets);
    const request = new AbortController();
    this.#histogramRequest = request;
    void Promise.resolve()
      .then(() => counter(buckets, request.signal))
      .then((counts) => {
        if (request.signal.aborted) return;
        this.#landHistogram(binsFromCounts(buckets, counts));
      })
      .catch((error: unknown) => {
        if (request.signal.aborted) return;
        this.#landHistogram([], { error });
      });
  }

  #landHistogram(bins: readonly HonuaTimeSliderHistogramBin[], failure?: { readonly error: unknown }): void {
    this.#histogramRequest = undefined;
    this.#countedHistogram = bins;
    this.#sync();
    if (!globalDom.CustomEvent || typeof this.dispatchEvent !== "function") return;
    const detail: HonuaTimeHistogramChangeDetail = failure ? { bins, error: failure.error } : { bins };
    this.dispatchEvent(
      new globalDom.CustomEvent("honua-time-histogram-change", { bubbles: true, composed: true, detail }),
    );
  }

  // ── rendering ──────────────────────────────────────────────

  #ensureShadowRoot(): void {
    if (!this.shadowRoot && typeof this.attachShadow === "function") {
      this.attachShadow({ mode: "open" });
    }
  }

  /**
   * Builds the shadow tree once per structural shape, then updates it in place.
   * The shape only changes when the speed control appears/disappears or its
   * options change, so a playback tick never replaces a node — which is what
   * keeps handlers from accumulating and the focused control (or an active
   * pointer drag) intact.
   */
  protected render(): void {
    const root = this.shadowRoot;
    if (!root || !this.#connected) return;
    const shape = `${this.#showSpeed() ? this.speeds.join(",") : "none"}|${this.#offeredPresets().join(",")}`;
    if (shape !== this.#shape) {
      this.#shape = shape;
      renderCspSafeShadowHtml(root, this.#template());
      this.#bind(root);
    }
    this.#sync();
  }

  #template(): string {
    const speeds = this.#showSpeed()
      ? `
        <label class="speed" part="speed">
          <span data-time-speed-label></span>
          <select data-time-speed>
            ${this.speeds.map((value) => `<option value="${value}"></option>`).join("")}
          </select>
        </label>`
      : "";
    const presets = this.#offeredPresets();
    const presetControl =
      presets.length > 0
        ? `
        <label class="preset" part="window-preset">
          <span data-time-preset-label></span>
          <select data-time-preset>
            ${presets.map((preset) => `<option value="${preset}"></option>`).join("")}
          </select>
        </label>`
        : "";
    return `
      <style>${structuralStyles()}</style>
      <section class="panel" part="panel">
        <div class="bar">
          <h2 data-time-heading></h2>
          <span class="state" data-time-state></span>
        </div>
        <p class="window" part="window" data-time-window role="status" aria-live="polite"></p>
        ${presetControl}
        <div class="track" part="track">
          <div class="histogram" part="histogram" data-time-histogram aria-hidden="true" hidden></div>
          <span class="visually-hidden" id="${HISTOGRAM_SUMMARY_ID}" data-time-histogram-summary></span>
          <div
            class="slider"
            part="slider"
            data-time-slider
            id="honua-time-slider-scrubber"
            role="slider"
            aria-orientation="horizontal"
          >
            <span class="fill" data-time-fill aria-hidden="true"></span>
            <span class="thumb" part="thumb" data-time-thumb aria-hidden="true"></span>
          </div>
        </div>
        <div class="transport" role="group" data-time-transport>
          <button type="button" part="step" data-time-step="-1"></button>
          <button type="button" part="toggle" data-time-toggle></button>
          <button type="button" part="step" data-time-step="1"></button>
        </div>
        ${speeds}
        <p class="hint" data-time-hint></p>
      </section>
    `;
  }

  #bind(root: ShadowRoot): void {
    const slider = root.querySelector<HTMLElement>("[data-time-slider]");
    slider?.addEventListener("keydown", (event) => this.#onKeyDown(event as KeyboardEvent));
    slider?.addEventListener("pointerdown", (event) => this.#onPointerDown(event as PointerEvent));
    root.querySelector<HTMLButtonElement>("[data-time-toggle]")?.addEventListener("click", () => this.toggle());
    for (const button of root.querySelectorAll<HTMLButtonElement>("[data-time-step]")) {
      button.addEventListener("click", () => {
        this.step(button.getAttribute("data-time-step") === "-1" ? -1 : 1);
      });
    }
    const speed = root.querySelector<HTMLSelectElement>("[data-time-speed]");
    speed?.addEventListener("change", () => this.setSpeed(Number(speed.value)));
    const preset = root.querySelector<HTMLSelectElement>("[data-time-preset]");
    preset?.addEventListener("change", () => {
      const chosen = parseWindowPreset(preset.value);
      if (chosen !== undefined) this.selectWindowPreset(chosen);
    });
    this.#renderedHistogram = undefined;
    this.#renderedHistogramExtent = undefined;
  }

  /** Updates every rendered value in place. Never replaces a node. */
  #sync(): void {
    const root = this.shadowRoot;
    if (!root || typeof root.querySelector !== "function") return;
    const messages = this.#messages;
    const label = this.#label();
    const status = this.status;
    const operable = this.#operable();
    const movable = this.#movable();
    const playing = this.playing;

    root.querySelector("section")?.setAttribute("aria-label", label);
    setText(root.querySelector("[data-time-heading]"), label);
    setText(root.querySelector("[data-time-state]"), this.#statusText(status));
    setText(root.querySelector("[data-time-window]"), this.#windowText());

    const slider = root.querySelector<HTMLElement>("[data-time-slider]");
    if (slider) {
      const min = this.#min();
      const max = this.#max();
      const now = this.#playback?.window.start;
      slider.setAttribute("aria-label", messages.sliderLabel?.(label) ?? `${label} window start`);
      slider.setAttribute("aria-valuemin", String(min ?? 0));
      slider.setAttribute("aria-valuemax", String(max ?? 0));
      slider.setAttribute("aria-valuenow", String(now ?? min ?? 0));
      slider.setAttribute("aria-valuetext", this.#windowText());
      slider.setAttribute("aria-disabled", String(!movable));
      slider.setAttribute("tabindex", movable ? "0" : "-1");
      const fill = root.querySelector<HTMLElement>("[data-time-fill]");
      const thumb = root.querySelector<HTMLElement>("[data-time-thumb]");
      const percent = `${(this.progress * 100).toFixed(2)}%`;
      if (fill?.style) fill.style.inlineSize = percent;
      if (thumb?.style) thumb.style.insetInlineStart = percent;
    }

    const transport = root.querySelector("[data-time-transport]");
    transport?.setAttribute("aria-label", messages.transportGroupLabel?.(label) ?? `${label} playback`);
    const toggle = root.querySelector<HTMLButtonElement>("[data-time-toggle]");
    if (toggle) {
      setText(toggle, playing ? (messages.pause ?? "Pause") : (messages.play ?? "Play"));
      toggle.setAttribute("aria-pressed", String(playing));
      toggle.disabled = !movable;
    }
    for (const button of root.querySelectorAll<HTMLButtonElement>("[data-time-step]")) {
      const backward = button.getAttribute("data-time-step") === "-1";
      setText(button, backward ? (messages.stepBackward ?? "Step back") : (messages.stepForward ?? "Step forward"));
      button.disabled = !movable;
    }

    setText(root.querySelector("[data-time-preset-label]"), messages.windowPresetLabel ?? "Window");
    const preset = root.querySelector<HTMLSelectElement>("[data-time-preset]");
    if (preset) {
      for (const option of preset.querySelectorAll<HTMLOptionElement>("option")) {
        const value = parseWindowPreset(option.value);
        if (value !== undefined) setText(option, messages.windowPresetOption?.(value) ?? describeWindowPreset(value));
      }
      const active = this.windowPreset;
      if (active === undefined) preset.selectedIndex = -1;
      else if (preset.value !== String(active)) preset.value = String(active);
      preset.disabled = !operable;
    }

    this.#syncHistogram(root, slider);

    setText(root.querySelector("[data-time-speed-label]"), messages.speedLabel ?? "Speed");
    const speed = root.querySelector<HTMLSelectElement>("[data-time-speed]");
    if (speed) {
      for (const option of speed.querySelectorAll<HTMLOptionElement>("option")) {
        const multiplier = Number(option.value);
        setText(option, messages.speedOption?.(multiplier) ?? `${multiplier}x`);
      }
      const current = String(this.speed);
      if (speed.value !== current && this.speeds.some((value) => String(value) === current)) speed.value = current;
      speed.disabled = !operable;
    }

    setText(
      root.querySelector("[data-time-hint]"),
      messages.hint ??
        "Arrow keys step the window, Page Up and Page Down move ten steps, Home and End jump to the ends.",
    );
  }

  /** Rebuilds the bars only when the bins change; a tick just re-marks which bars the window covers. */
  #syncHistogram(root: ShadowRoot, slider: HTMLElement | null): void {
    const container = root.querySelector<HTMLElement>("[data-time-histogram]");
    const summary = root.querySelector("[data-time-histogram-summary]");
    const playback = this.#playback;
    if (!container) return;
    const bins = playback ? this.histogramBins : [];
    const extent = playback?.extent;
    if (bins !== this.#renderedHistogram || !sameWindow(extent, this.#renderedHistogramExtent)) {
      this.#renderedHistogram = bins;
      this.#renderedHistogramExtent = extent;
      container.replaceChildren(...histogramBars(container.ownerDocument, bins, extent));
    }
    container.hidden = bins.length === 0;
    if (bins.length === 0 || !playback) {
      setText(summary, "");
      slider?.removeAttribute("aria-describedby");
      return;
    }
    const window = playback.window;
    let windowCount = 0;
    let totalCount = 0;
    for (const [index, bar] of [...container.children].entries()) {
      const bin = bins[index];
      if (!bin) continue;
      const inWindow = bin.start < window.end && bin.end > window.start;
      totalCount += bin.count;
      if (inWindow) windowCount += bin.count;
      bar.toggleAttribute("data-in-window", inWindow);
    }
    setText(
      summary,
      this.#messages.histogramSummary?.(windowCount, totalCount) ??
        `${windowCount} of ${totalCount} features in the periods this window overlaps`,
    );
    slider?.setAttribute("aria-describedby", HISTOGRAM_SUMMARY_ID);
  }

  #statusText(status: HonuaComponentStatus): string {
    const declared = this.#messages.status?.[status];
    if (declared) return declared;
    if (status === "unsupported") return "unavailable";
    if (status === "idle") return "no playback";
    return "ready";
  }

  #windowText(): string {
    const reason = this.unavailableReason;
    if (reason) return this.#messages.unavailable?.(reason) ?? reason;
    const window = this.#playback?.window;
    if (!window) return this.#messages.noPlayback ?? "Bind a temporal playback controller to scrub time.";
    const format = this.#messages.instant ?? formatInstant;
    const start = format(window.start);
    const end = format(window.end);
    return this.#messages.window?.(start, end) ?? `${start} to ${end}`;
  }

  // ── interaction ────────────────────────────────────────────

  #onKeyDown(event: KeyboardEvent): void {
    if (!this.#movable()) return;
    const mirrored = this.#isRtl();
    let handled = true;
    switch (event.key) {
      case "ArrowRight":
        this.#keyboardStep(mirrored ? -1 : 1, 1);
        break;
      case "ArrowUp":
        this.#keyboardStep(1, 1);
        break;
      case "ArrowLeft":
        this.#keyboardStep(mirrored ? 1 : -1, 1);
        break;
      case "ArrowDown":
        this.#keyboardStep(-1, 1);
        break;
      case "PageUp":
        this.#keyboardStep(1, LARGE_STEP);
        break;
      case "PageDown":
        this.#keyboardStep(-1, LARGE_STEP);
        break;
      case "Home":
        this.#keyboardScrub(this.#min());
        break;
      case "End":
        this.#keyboardScrub(this.#max());
        break;
      default:
        handled = false;
        break;
    }
    if (handled) event.preventDefault?.();
  }

  #keyboardStep(direction: 1 | -1, count: number): void {
    this.#stepBy(direction, count, "keyboard");
  }

  #stepBy(direction: 1 | -1, count: number, source: TimeChangeSource): void {
    const playback = this.#playback;
    if (!playback) return;
    const repeats = Math.max(1, Math.trunc(count));
    if (typeof playback.step === "function") {
      for (let index = 0; index < repeats; index += 1) playback.step(direction);
    } else {
      playback.scrub(playback.window.start + direction * this.#stepMs() * repeats);
    }
    this.#afterWindowMove(source);
  }

  #keyboardScrub(time: number | undefined): void {
    if (time === undefined || !this.#playback) return;
    this.#playback.scrub(time);
    this.#afterWindowMove("keyboard");
  }

  #onPointerDown(event: PointerEvent): void {
    if (!this.#movable() || typeof this.getBoundingClientRect !== "function") return;
    const slider = this.shadowRoot?.querySelector<HTMLElement>("[data-time-slider]");
    if (!slider) return;
    this.#dragging = true;
    slider.setPointerCapture?.(event.pointerId);
    event.preventDefault?.();
    const move = (moveEvent: Event): void => {
      if (this.#dragging) this.#scrubFromPointer(slider, moveEvent as PointerEvent);
    };
    const up = (upEvent: Event): void => {
      this.#dragging = false;
      slider.releasePointerCapture?.((upEvent as PointerEvent).pointerId);
      this.#disposeDrag?.();
      this.#disposeDrag = undefined;
    };
    slider.addEventListener("pointermove", move as EventListener);
    slider.addEventListener("pointerup", up as EventListener);
    slider.addEventListener("pointercancel", up as EventListener);
    this.#disposeDrag = () => {
      slider.removeEventListener("pointermove", move as EventListener);
      slider.removeEventListener("pointerup", up as EventListener);
      slider.removeEventListener("pointercancel", up as EventListener);
    };
    this.#scrubFromPointer(slider, event);
  }

  #scrubFromPointer(slider: HTMLElement, event: PointerEvent): void {
    const rect = slider.getBoundingClientRect?.();
    const min = this.#min();
    const max = this.#max();
    if (!rect || !rect.width || min === undefined || max === undefined) return;
    const raw = (event.clientX - rect.left) / rect.width;
    const fraction = Math.min(1, Math.max(0, this.#isRtl() ? 1 - raw : raw));
    this.#playback?.scrub(min + fraction * (max - min));
    this.#afterWindowMove("scrub");
  }

  // ── helpers ────────────────────────────────────────────────

  /**
   * Controller sinks are asynchronous, so `tick` lands a turn later. Sync now
   * so the rendered value tracks the gesture, and report the gesture's own
   * source rather than letting it surface as an anonymous `tick`.
   */
  #afterWindowMove(source: TimeChangeSource): void {
    this.#sync();
    this.#dispatchChange(source);
  }

  #operable(): boolean {
    return this.#playback !== undefined && !this.unavailableReason;
  }

  /** Whether the window can move: operable and not showing the whole extent. */
  #movable(): boolean {
    return this.#operable() && this.windowPreset !== WHOLE_EXTENT_PRESET;
  }

  #showSpeed(): boolean {
    return typeof this.#playback?.setSpeed === "function";
  }

  /** The configured presets, offered only when the controller can change the window length. */
  #offeredPresets(): readonly HonuaTimeSliderWindowPreset[] {
    return typeof this.#playback?.setWindow === "function" ? this.windowPresets : [];
  }

  #stepMs(): number {
    const playback = this.#playback;
    if (!playback) return 0;
    const declared = playback.stepMs;
    if (typeof declared === "number" && Number.isFinite(declared) && declared > 0) return declared;
    return Math.max(1, playback.window.end - playback.window.start);
  }

  #min(): number | undefined {
    return this.#playback?.extent.start;
  }

  /** The last window start that still fits inside the extent. */
  #max(): number | undefined {
    const playback = this.#playback;
    if (!playback) return undefined;
    const windowMs = playback.window.end - playback.window.start;
    return Math.max(playback.extent.start, playback.extent.end - windowMs);
  }

  #label(): string {
    return this.#messages.label ?? this.#attr("label") ?? "Time";
  }

  #attr(name: string): string | null {
    return typeof this.getAttribute === "function" ? this.getAttribute(name) : null;
  }

  #isRtl(): boolean {
    const explicit = this.#attr("dir")?.toLowerCase();
    if (explicit === "rtl") return true;
    if (explicit === "ltr") return false;
    return globalDom.getComputedStyle?.(this as unknown as Element)?.direction === "rtl";
  }

  #dispatchChange(source: TimeChangeSource): void {
    const window = this.#playback?.window;
    if (!window || !globalDom.CustomEvent || typeof this.dispatchEvent !== "function") return;
    const preset = this.windowPreset;
    const detail: HonuaTimeChangeDetail = {
      window,
      progress: this.progress,
      playing: this.playing,
      speed: this.speed,
      status: this.status,
      source,
      ...(preset === undefined ? {} : { preset }),
    };
    this.dispatchEvent(new globalDom.CustomEvent("honua-time-change", { bubbles: true, composed: true, detail }));
  }

  #dispatchPlaybackChange(extra: PlaybackChangeExtra): void {
    if (!globalDom.CustomEvent || typeof this.dispatchEvent !== "function") return;
    const reason = this.unavailableReason;
    const detail: HonuaTimePlaybackChangeDetail = {
      playing: this.playing,
      speed: this.speed,
      status: this.status,
      ...extra,
      ...(reason ? { reason } : {}),
    };
    this.dispatchEvent(
      new globalDom.CustomEvent("honua-time-playback-change", { bubbles: true, composed: true, detail }),
    );
  }
}

/** Registers `<honua-time-slider>`; skipped when the tag is already defined. */
export function defineHonuaTimeSlider(registry = globalDom.customElements): void {
  if (!registry) return;
  if (!registry.get("honua-time-slider")) {
    registry.define("honua-time-slider", HonuaTimeSliderElement);
  }
}

function setText(node: Element | null | undefined, value: string): void {
  if (node && node.textContent !== value) node.textContent = value;
}

/** Parses one `window-presets` token: `all`, or a positive number with an optional duration unit. */
function parseWindowPreset(token: string): HonuaTimeSliderWindowPreset | undefined {
  const trimmed = token.trim().toLowerCase();
  if (trimmed === WHOLE_EXTENT_PRESET) return WHOLE_EXTENT_PRESET;
  const match = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d|w)?$/.exec(trimmed);
  if (!match) return undefined;
  const windowMs = Number(match[1]) * (DURATION_UNITS_MS[match[2] ?? "ms"] ?? 1);
  return Number.isFinite(windowMs) && windowMs > 0 ? windowMs : undefined;
}

/** English default name of a preset, in the coarsest unit that divides it evenly. */
function describeWindowPreset(preset: HonuaTimeSliderWindowPreset): string {
  if (preset === WHOLE_EXTENT_PRESET) return "All";
  for (const [unitMs, name] of DURATION_NAMES) {
    if (preset >= unitMs && preset % unitMs === 0) {
      const count = preset / unitMs;
      return `${count} ${name}${count === 1 ? "" : "s"}`;
    }
  }
  return `${preset} ms`;
}

function sameWindow(left: HonuaTimeSliderWindow | undefined, right: HonuaTimeSliderWindow | undefined): boolean {
  return left?.start === right?.start && left?.end === right?.end;
}

function spansExtent(playback: HonuaTimeSliderPlayback): boolean {
  return playback.window.start <= playback.extent.start && playback.window.end >= playback.extent.end;
}

function prefersReducedMotion(): boolean {
  return globalDom.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true;
}

function isUsableBin(bin: HonuaTimeSliderHistogramBin): boolean {
  return Number.isFinite(bin.start) && Number.isFinite(bin.end) && bin.end > bin.start && bin.count >= 0;
}

function equalBuckets(extent: HonuaTimeSliderWindow, count: number): HonuaTimeSliderWindow[] {
  const width = (extent.end - extent.start) / count;
  return Array.from({ length: count }, (_, index) => ({
    start: extent.start + index * width,
    end: index === count - 1 ? extent.end : extent.start + (index + 1) * width,
  }));
}

function binsFromCounts(
  buckets: readonly HonuaTimeSliderWindow[],
  counts: readonly number[],
): HonuaTimeSliderHistogramBin[] {
  if (
    !Array.isArray(counts) ||
    counts.length !== buckets.length ||
    !counts.every((count) => Number.isFinite(count) && count >= 0)
  ) {
    throw new TypeError("The histogram counter must return one non-negative count per bucket.");
  }
  return buckets.map((bucket, index) => ({ ...bucket, count: counts[index] ?? 0 }));
}

/** One bar per bin, placed along the extent and scaled against the tallest bin. */
function histogramBars(
  document: Document,
  bins: readonly HonuaTimeSliderHistogramBin[],
  extent: HonuaTimeSliderWindow | undefined,
): HTMLElement[] {
  if (!extent || extent.end <= extent.start) return [];
  const span = extent.end - extent.start;
  const tallest = Math.max(1, ...bins.map((bin) => bin.count));
  return bins.map((bin) => {
    const bar = document.createElement("span");
    bar.className = "histogram-bar";
    bar.setAttribute("part", "histogram-bar");
    const start = Math.max(bin.start, extent.start);
    const end = Math.min(bin.end, extent.end);
    bar.style.insetInlineStart = `${(((start - extent.start) / span) * 100).toFixed(3)}%`;
    bar.style.inlineSize = `${((Math.max(0, end - start) / span) * 100).toFixed(3)}%`;
    bar.style.blockSize = `${((bin.count / tallest) * 100).toFixed(1)}%`;
    return bar;
  });
}

/** Locale-neutral default instant format; override with `messages.instant`. */
function formatInstant(epochMs: number): string {
  if (!Number.isFinite(epochMs)) return "";
  return new Date(epochMs).toISOString().slice(0, 16).replace("T", " ");
}

/**
 * Structural styles themable via the shared `--honua-ui-*` custom properties.
 * Deliberately declares no transition, animation, or keyframes: the element
 * owns no motion, so there is nothing for `prefers-reduced-motion` to suppress.
 */
function structuralStyles(): string {
  return `
    :host {
      --honua-ui-bg: #ffffff;
      --honua-ui-fg: #172033;
      --honua-ui-muted: #667085;
      --honua-ui-border: #d0d5dd;
      --honua-ui-accent: #1d4ed8;
      --honua-ui-accent-fg: #ffffff;
      box-sizing: border-box;
      color: var(--honua-ui-fg);
      direction: inherit;
      display: block;
      font: 14px/1.4 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    :host([dir="rtl"]) { direction: rtl; }
    *, *::before, *::after { box-sizing: inherit; }
    button {
      border: 1px solid var(--honua-ui-border);
      background: var(--honua-ui-bg);
      border-radius: 6px;
      color: inherit;
      cursor: pointer;
      font: inherit;
      min-height: 32px;
      padding-block: 0;
      padding-inline: 10px;
    }
    button:disabled { cursor: not-allowed; opacity: 0.55; }
    button[aria-pressed="true"] {
      background: var(--honua-ui-accent);
      border-color: var(--honua-ui-accent);
      color: var(--honua-ui-accent-fg);
    }
    h2 { font-size: 14px; margin: 0; }
    .panel {
      background: var(--honua-ui-bg);
      border: 1px solid var(--honua-ui-border);
      border-radius: 8px;
      display: grid;
      gap: 10px;
      min-width: 200px;
      padding-block: 10px;
      padding-inline: 10px;
      text-align: start;
    }
    .bar { align-items: center; display: flex; gap: 8px; justify-content: space-between; }
    .state { color: var(--honua-ui-muted); font-size: 12px; }
    .window { margin: 0; overflow-wrap: anywhere; }
    .track { display: block; min-width: 0; padding-block: 4px; position: relative; }
    .preset { align-items: center; display: flex; gap: 8px; }
    .preset select { flex: 1 1 auto; font: inherit; min-width: 0; }
    .histogram {
      block-size: 32px;
      inline-size: 100%;
      margin-block-end: 4px;
      position: relative;
    }
    .histogram[hidden] { display: none; }
    .histogram-bar {
      background: var(--honua-ui-border);
      inset-block-end: 0;
      position: absolute;
    }
    .histogram-bar[data-in-window] { background: var(--honua-ui-accent); opacity: 0.6; }
    .visually-hidden {
      block-size: 1px;
      clip-path: inset(50%);
      inline-size: 1px;
      overflow: hidden;
      position: absolute;
      white-space: nowrap;
    }
    .slider {
      background: var(--honua-ui-border);
      block-size: 6px;
      border-radius: 3px;
      cursor: pointer;
      inline-size: 100%;
      max-inline-size: 100%;
      position: relative;
      touch-action: none;
    }
    .slider[aria-disabled="true"] { cursor: not-allowed; opacity: 0.55; }
    .slider:focus-visible { outline: 2px solid var(--honua-ui-accent); outline-offset: 3px; }
    .fill {
      background: var(--honua-ui-accent);
      block-size: 100%;
      border-radius: 3px;
      display: block;
      inline-size: 0%;
      max-inline-size: 100%;
    }
    .thumb {
      background: var(--honua-ui-accent);
      block-size: 16px;
      border: 2px solid var(--honua-ui-bg);
      border-radius: 50%;
      display: block;
      inline-size: 16px;
      inset-block-start: -5px;
      inset-inline-start: 0%;
      position: absolute;
      transform: translateX(-50%);
    }
    :host([dir="rtl"]) .thumb { transform: translateX(50%); }
    .transport { display: grid; gap: 6px; grid-template-columns: repeat(auto-fit, minmax(96px, 1fr)); }
    .transport button { min-width: 0; overflow-wrap: anywhere; white-space: normal; }
    .speed { align-items: center; display: flex; gap: 8px; }
    .speed select { flex: 1 1 auto; font: inherit; min-width: 0; }
    .hint { color: var(--honua-ui-muted); font-size: 12px; margin: 0; overflow-wrap: anywhere; }
    @media (max-width: 320px) {
      .panel { min-width: 0; }
      .bar { align-items: flex-start; flex-direction: column; }
      .transport { grid-template-columns: minmax(0, 1fr); }
      .transport button { inline-size: 100%; }
      .speed { align-items: flex-start; flex-direction: column; }
      .speed select { inline-size: 100%; }
      .preset { align-items: flex-start; flex-direction: column; }
      .preset select { inline-size: 100%; }
    }
    @media (forced-colors: active), (prefers-contrast: more) {
      .panel { background: Canvas; border-color: CanvasText; color: CanvasText; }
      .state, .hint { color: GrayText; }
      button { background: ButtonFace; border-color: ButtonText; color: ButtonText; }
      button[aria-pressed="true"] { background: Highlight; border-color: Highlight; color: HighlightText; }
      button:disabled { color: GrayText; }
      button:focus-visible { outline: 2px solid Highlight; outline-offset: 2px; }
      .slider { background: Canvas; border: 1px solid ButtonText; forced-color-adjust: none; }
      .fill { background: Highlight; }
      .thumb { background: ButtonText; border-color: Canvas; }
      .slider:focus-visible { outline: 2px solid Highlight; outline-offset: 3px; }
      .slider[aria-disabled="true"] { border-color: GrayText; }
      .histogram-bar { background: GrayText; forced-color-adjust: none; }
      .histogram-bar[data-in-window] { background: Highlight; opacity: 1; }
    }
  `;
}
