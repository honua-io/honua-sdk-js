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
 * - `window-presets` — window lengths for a preset control, e.g. `1d,7d,all`
 *   (grammar in `./time-slider-presets.js`). Shown only when the controller has
 *   `setWindow`; while `all` is active, step and play are disabled.
 * - `histogram-buckets` — buckets asked of `histogramCounter` (default 24, at
 *   most 240); `histogram` / `histogramCounter` draw counts behind the track.
 * - `autoplay` — play once bound, unless the user prefers reduced motion.
 *
 * ## Events
 * - `honua-time-change` — `CustomEvent<HonuaTimeChangeDetail>` whenever the
 *   window moves (controller tick, scrub, step, keyboard, or preset).
 * - `honua-time-playback-change` — `CustomEvent<HonuaTimePlaybackChangeDetail>`
 *   whenever transport or rate changes (play, pause, end, speed, binding), when
 *   the controller reports an apply error, and when `autoplay` is declined.
 * - `honua-time-histogram-change` — when the `histogramCounter` settles.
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
 * the window readout is a `role="status"` live region, silent while playback
 * runs so ticks are not announced one by one, and polite once it stops.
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
import {
  type HonuaTimeHistogramChangeDetail,
  type HonuaTimeSliderHistogramBin,
  type HonuaTimeSliderHistogramCounter,
  TimeSliderHistogram,
  histogramBucketCount,
  histogramTemplate,
} from "./time-slider-histogram.js";
import {
  type HonuaTimeSliderWindowPreset,
  WHOLE_EXTENT_PRESET,
  isWindowPreset,
  matchingWindowPreset,
  parseWindowPreset,
  parseWindowPresets,
  presetWindowMs,
  syncWindowPresetControl,
  windowPresetTemplate,
} from "./time-slider-presets.js";
import { timeSliderStyles } from "./time-slider-styles.js";
import {
  type TemporalHistorySliderBinding,
  type TemporalHistorySliderBindingOptions,
  bindTemporalHistoryToTimeSlider,
} from "./time-slider-temporal.js";
import type {
  HonuaComponentStatus,
  HonuaTimeChangeDetail,
  HonuaTimePlaybackChangeDetail,
  HonuaTimeSliderMessages,
  HonuaTimeSliderPlayback,
  HonuaTimeSliderWindow,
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
const PERCENT = 100;
const WINDOW_PRESETS_ATTRIBUTE = "window-presets";
const HISTOGRAM_BUCKETS_ATTRIBUTE = "histogram-buckets";
const AUTOPLAY_ATTRIBUTE = "autoplay";
type TimeChangeSource = HonuaTimeChangeDetail["source"];

type PlaybackChangeExtra = Pick<HonuaTimePlaybackChangeDetail, "ended" | "error" | "autoplaySuppressed">;

export class HonuaTimeSliderElement extends HTMLElementBase {
  public static get observedAttributes(): string[] {
    return ["label", "unavailable-reason", "speeds", "window-presets", "histogram-buckets", "autoplay"];
  }

  #playback: HonuaTimeSliderPlayback | undefined;
  #temporalBinding: TemporalHistorySliderBinding | undefined;
  #subscriptions: { remove(): void }[] = [];
  #messages: HonuaTimeSliderMessages = {};
  #connected = false;
  #shape = "";
  #dragging = false;
  #disposeDrag: (() => void) | undefined;
  #autoplayConsidered = false;
  readonly #histogram = new TimeSliderHistogram({
    changed: () => this.#sync(),
    counted: (detail) => this.#dispatch<HonuaTimeHistogramChangeDetail>("honua-time-histogram-change", detail),
  });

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
    this.#reflect("unavailable-reason", reason || undefined);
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
    this.#reflect("speeds", values && values.length > 0 ? values.join(",") : undefined);
  }

  /** Window lengths offered by the preset control. Reflects the `window-presets` attribute. */
  public get windowPresets(): readonly HonuaTimeSliderWindowPreset[] {
    return parseWindowPresets(this.#attr(WINDOW_PRESETS_ATTRIBUTE));
  }

  public set windowPresets(presets: readonly HonuaTimeSliderWindowPreset[] | undefined) {
    this.#reflect(WINDOW_PRESETS_ATTRIBUTE, presets && presets.length > 0 ? presets.join(",") : undefined);
  }

  /** Precomputed histogram bins drawn behind the track; takes precedence over `histogramCounter`. */
  public get histogram(): readonly HonuaTimeSliderHistogramBin[] | undefined {
    return this.#histogram.supplied;
  }

  public set histogram(bins: readonly HonuaTimeSliderHistogramBin[] | undefined) {
    this.#histogram.supplied = bins;
    this.#refreshHistogramCounts();
    this.#sync();
  }

  /** Count callback used to build the histogram when no bins are supplied. */
  public get histogramCounter(): HonuaTimeSliderHistogramCounter | undefined {
    return this.#histogram.counter;
  }

  public set histogramCounter(counter: HonuaTimeSliderHistogramCounter | undefined) {
    if (this.#histogram.counter === counter) return;
    this.#histogram.counter = counter;
    this.#refreshHistogramCounts();
  }

  /** Bucket count requested from `histogramCounter`. Reflects the `histogram-buckets` attribute. */
  public get histogramBuckets(): number {
    return histogramBucketCount(this.#attr(HISTOGRAM_BUCKETS_ATTRIBUTE));
  }

  public set histogramBuckets(count: number | undefined) {
    this.#reflect(HISTOGRAM_BUCKETS_ATTRIBUTE, count === undefined ? undefined : String(count));
  }

  /** The bins currently drawn: the supplied ones, else the last counted ones. */
  public get histogramBins(): readonly HonuaTimeSliderHistogramBin[] {
    return this.#histogram.bins;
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

  /** The configured preset matching the controller's window: `"all"` when it spans the extent. */
  public get windowPreset(): HonuaTimeSliderWindowPreset | undefined {
    const playback = this.#playback;
    return playback ? matchingWindowPreset(this.windowPresets, playback.window, playback.extent) : undefined;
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

  /** Applies a preset through the controller's `setWindow`; `"all"` pauses and spans the extent. */
  public selectWindowPreset(preset: HonuaTimeSliderWindowPreset): void {
    const playback = this.#playback;
    if (!playback || typeof playback.setWindow !== "function" || !this.#operable() || !isWindowPreset(preset)) return;
    if (preset === WHOLE_EXTENT_PRESET && playback.playing) playback.pause();
    playback.setWindow(presetWindowMs(preset, playback.extent));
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
    if (name === HISTOGRAM_BUCKETS_ATTRIBUTE) this.#refreshHistogramCounts();
    if (name === AUTOPLAY_ATTRIBUTE) this.#considerAutoplay();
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

  /** Optionally bind `honua-time-change` events to `HonuaTemporalClient.queryAsOf`. */
  public bindTemporalHistory(options: TemporalHistorySliderBindingOptions): TemporalHistorySliderBinding {
    this.#temporalBinding?.dispose();
    const binding = bindTemporalHistoryToTimeSlider(this, options);
    this.#temporalBinding = binding;
    return binding;
  }

  public disconnectedCallback(): void {
    this.#connected = false;
    this.#disposeDrag?.();
    this.#disposeDrag = undefined;
    this.#dragging = false;
    this.#histogram.cancel();
    this.#temporalBinding?.dispose();
    this.#temporalBinding = undefined;
    this.#unsubscribe();
  }

  #considerAutoplay(): void {
    if (this.#autoplayConsidered || !this.#connected || !this.#playback) return;
    if (typeof this.hasAttribute !== "function" || !this.hasAttribute(AUTOPLAY_ATTRIBUTE)) return;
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

  #refreshHistogramCounts(): void {
    this.#histogram.refresh(this.#connected ? this.#playback?.extent : undefined, this.histogramBuckets);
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
    return `
      <style>${timeSliderStyles()}</style>
      <section class="panel" part="panel">
        <div class="bar">
          <h2 data-time-heading></h2>
          <span class="state" data-time-state></span>
        </div>
        <p class="window" part="window" data-time-window role="status" aria-live="polite"></p>
        ${windowPresetTemplate(this.#offeredPresets())}
        <div class="track" part="track">
          ${histogramTemplate()}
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
        ${this.#speedTemplate()}
        <p class="hint" data-time-hint></p>
      </section>
    `;
  }

  #speedTemplate(): string {
    if (!this.#showSpeed()) return "";
    return `
        <label class="speed" part="speed">
          <span data-time-speed-label></span>
          <select data-time-speed>
            ${this.speeds.map((value) => `<option value="${value}"></option>`).join("")}
          </select>
        </label>`;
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
    this.#histogram.forgetRendering();
  }

  /** Updates every rendered value in place. Never replaces a node. */
  #sync(): void {
    const root = this.shadowRoot;
    if (!root || typeof root.querySelector !== "function") return;
    const messages = this.#messages;
    const label = this.#label();
    root.querySelector("section")?.setAttribute("aria-label", label);
    setText(root.querySelector("[data-time-heading]"), label);
    setText(root.querySelector("[data-time-state]"), this.#statusText(this.status));
    this.#syncWindowReadout(root.querySelector("[data-time-window]"));
    this.#syncScrubber(root, label);
    this.#syncTransport(root, label);
    const presetControl = syncWindowPresetControl(root, messages, this.windowPreset);
    if (presetControl) presetControl.disabled = !this.#operable();
    const playback = this.#playback;
    this.#histogram.sync(root, messages, playback && { window: playback.window, extent: playback.extent });
    this.#syncSpeed(root);
    setText(
      root.querySelector("[data-time-hint]"),
      messages.hint ??
        "Arrow keys step the window, Page Up and Page Down move ten steps, Home and End jump to the ends.",
    );
  }

  /**
   * Silent while playing; on stopping, the readout is rewritten so the window
   * playback stopped on is announced even when the last tick already showed it.
   */
  #syncWindowReadout(readout: Element | null): void {
    const live = this.playing ? "off" : "polite";
    const resumed = live === "polite" && readout?.getAttribute("aria-live") === "off";
    readout?.setAttribute("aria-live", live);
    if (!resumed) {
      setText(readout, this.#windowText());
      return;
    }
    setText(readout, "");
    queueMicrotask(() => setText(readout, this.#windowText()));
  }

  #syncScrubber(root: ShadowRoot, label: string): void {
    const slider = root.querySelector<HTMLElement>("[data-time-slider]");
    if (!slider) return;
    const min = this.#min();
    const movable = this.#movable();
    slider.setAttribute("aria-label", this.#messages.sliderLabel?.(label) ?? `${label} window start`);
    slider.setAttribute("aria-valuemin", String(min ?? 0));
    slider.setAttribute("aria-valuemax", String(this.#max() ?? 0));
    slider.setAttribute("aria-valuenow", String(this.#playback?.window.start ?? min ?? 0));
    slider.setAttribute("aria-valuetext", this.#windowText());
    slider.setAttribute("aria-disabled", String(!movable));
    slider.setAttribute("tabindex", movable ? "0" : "-1");
    this.#syncProgress(root);
  }

  #syncProgress(root: ShadowRoot): void {
    const percent = `${(this.progress * PERCENT).toFixed(2)}%`;
    const fill = root.querySelector<HTMLElement>("[data-time-fill]");
    const thumb = root.querySelector<HTMLElement>("[data-time-thumb]");
    if (fill?.style) fill.style.inlineSize = percent;
    if (thumb?.style) thumb.style.insetInlineStart = percent;
  }

  #syncTransport(root: ShadowRoot, label: string): void {
    const messages = this.#messages;
    const movable = this.#movable();
    const playing = this.playing;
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
  }

  #syncSpeed(root: ShadowRoot): void {
    setText(root.querySelector("[data-time-speed-label]"), this.#messages.speedLabel ?? "Speed");
    const speed = root.querySelector<HTMLSelectElement>("[data-time-speed]");
    if (!speed) return;
    for (const option of speed.querySelectorAll<HTMLOptionElement>("option")) {
      const multiplier = Number(option.value);
      setText(option, this.#messages.speedOption?.(multiplier) ?? `${multiplier}x`);
    }
    const current = String(this.speed);
    if (speed.value !== current && this.speeds.some((value) => String(value) === current)) speed.value = current;
    speed.disabled = !this.#operable();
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

  /** Sets the attribute, or removes it for `undefined`. */
  #reflect(name: string, value: string | undefined): void {
    if (typeof this.setAttribute !== "function") return;
    if (value === undefined) this.removeAttribute?.(name);
    else this.setAttribute(name, value);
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
    if (!window) return;
    const preset = this.windowPreset;
    this.#dispatch<HonuaTimeChangeDetail>("honua-time-change", {
      window,
      progress: this.progress,
      playing: this.playing,
      speed: this.speed,
      status: this.status,
      source,
      ...(preset === undefined ? {} : { preset }),
    });
  }

  #dispatchPlaybackChange(extra: PlaybackChangeExtra): void {
    const reason = this.unavailableReason;
    this.#dispatch<HonuaTimePlaybackChangeDetail>("honua-time-playback-change", {
      playing: this.playing,
      speed: this.speed,
      status: this.status,
      ...extra,
      ...(reason ? { reason } : {}),
    });
  }

  #dispatch<D>(type: string, detail: D): void {
    if (!globalDom.CustomEvent || typeof this.dispatchEvent !== "function") return;
    this.dispatchEvent(new globalDom.CustomEvent(type, { bubbles: true, composed: true, detail }));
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

function prefersReducedMotion(): boolean {
  return globalDom.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true;
}

/** Locale-neutral default instant format; override with `messages.instant`. */
function formatInstant(epochMs: number): string {
  if (!Number.isFinite(epochMs)) return "";
  return new Date(epochMs).toISOString().slice(0, 16).replace("T", " ");
}
