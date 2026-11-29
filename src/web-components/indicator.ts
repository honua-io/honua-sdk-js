/**
 * `<honua-indicator>`: one headline figure from an aggregate statistic, with an
 * optional comparison figure, bound to the same watched statistics that feed
 * the linked charts.
 */

import {
  type AnalyticsStatistic,
  type AnalyticsStatisticsMode,
  watchAnalyticsStatistic,
} from "../analytics/statistics.js";
import type { WidgetSource } from "../contract/widget-source.js";
import { escapeHtml } from "../controls/element-utils.js";
import { HOST_TEXT_TOKEN } from "../controls/theme-tokens.js";
import type { ExplorationViewController } from "../exploration/types.js";
import { renderCspSafeShadowHtml } from "./csp-styles.js";
import { localeNumberFormat } from "./number-format.js";
import {
  type HonuaPanelStatisticLease,
  type HonuaPanelStatisticSource,
  PanelStatisticsPool,
  isPanelStatisticSource,
  unappliedFilterText,
} from "./panel-statistics.js";
import { PoliteAnnouncer } from "./polite-announcer.js";

const HTMLElementBase: typeof HTMLElement =
  (globalThis as { HTMLElement?: typeof HTMLElement }).HTMLElement ?? (class {} as unknown as typeof HTMLElement);

/** The parts of an analytics artifact the indicator reads. An `AnalyticsArtifact` satisfies it. */
export interface HonuaIndicatorArtifact {
  readonly kind: string;
  readonly title?: string;
  readonly measure: { readonly label?: string; readonly precision?: number };
  readonly marks: readonly { readonly value: number | null }[];
}

/** A statistic's current state. An `HonuaIndicatorSnapshot` satisfies it. */
export interface HonuaIndicatorSnapshot {
  readonly status: "loading" | "ready" | "error" | "disposed";
  readonly artifact?: HonuaIndicatorArtifact;
  readonly error?: unknown;
}

/** A watched statistic. `watchAnalyticsStatistic()` from `@honua/sdk-js/analytics` returns one. */
export interface HonuaIndicatorStatistic extends HonuaIndicatorSnapshot {
  subscribe(listener: () => void): () => void;
}

/**
 * The statistic a `<honua-exploration>` context watches for this indicator
 * when the indicator names it in its `exploration` attribute.
 */
export interface HonuaIndicatorStatisticSource {
  readonly widgets: WidgetSource;
  readonly statistic: AnalyticsStatistic;
  /** Stable lineage id of the watched figure. */
  readonly artifactId: string;
  /** @default "whole-layer" */
  readonly mode?: AnalyticsStatisticsMode;
}

/** What the indicator is showing. */
export type HonuaIndicatorState = "unbound" | "loading" | "empty" | "error" | "ready";

/** Replaceable user-visible text. */
export interface HonuaIndicatorMessages {
  readonly label?: string;
  readonly unbound?: string;
  readonly loading?: string;
  readonly empty?: string;
  readonly error?: (error: unknown) => string;
  /** Comparison line, given the formatted share and reference values. */
  readonly comparison?: (share: string, reference: string) => string;
}

const STYLES = `
:host { display: block; ${HOST_TEXT_TOKEN} }
section { display: grid; gap: 0.25rem; padding-block: 0.5rem; padding-inline: 0.75rem; }
h3 { margin: 0; font-size: 0.875rem; font-weight: 600; }
[part="value"] { margin: 0; font-size: 2rem; font-variant-numeric: tabular-nums; line-height: 1.1; }
[part="comparison"], [part="status"] { margin: 0; font-size: 0.875rem; }
[part="announcement"] { block-size: 1px; clip-path: inset(50%); inline-size: 1px; margin: 0; overflow: hidden; position: absolute; white-space: nowrap; }
`;

/** The headline number of an aggregate artifact; `null` when it has no value. */
export function indicatorValue(artifact: HonuaIndicatorArtifact | undefined): number | null {
  if (artifact?.kind !== "aggregate") return null;
  const value = artifact.marks[0]?.value;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Resolve the indicator state from a primary statistic snapshot. */
export function indicatorState(snapshot: HonuaIndicatorSnapshot | undefined): HonuaIndicatorState {
  if (!snapshot || snapshot.status === "disposed") return "unbound";
  if (snapshot.status === "error") return "error";
  if (snapshot.status === "loading" && !snapshot.artifact) return "loading";
  return indicatorValue(snapshot.artifact) === null ? "empty" : "ready";
}

function singleStatistic(
  view: ExplorationViewController,
  { widgets, statistic, ...options }: HonuaIndicatorStatisticSource,
): HonuaPanelStatisticLease {
  const watch = watchAnalyticsStatistic(widgets, statistic, { ...options, view });
  return { statistic: watch, release: () => watch.dispose() };
}

function ownBatch(view: ExplorationViewController, source: HonuaPanelStatisticSource): HonuaPanelStatisticLease {
  const pool = new PanelStatisticsPool(view);
  const lease = pool.join(source);
  return { statistic: lease.statistic, release: () => pool.dispose() };
}

export class HonuaIndicatorElement extends HTMLElementBase {
  public static get observedAttributes(): string[] {
    return ["label", "unit", "locale"];
  }

  #statistic: HonuaIndicatorStatistic | undefined;
  /**
   * Watched for this indicator by the exploration context it is bound to. A batch figure joins the
   * batch the context shares with its other charts and indicators over the same source.
   */
  public statisticSource: HonuaIndicatorStatisticSource | HonuaPanelStatisticSource | undefined;
  #comparison: HonuaIndicatorStatistic | undefined;
  #messages: HonuaIndicatorMessages = {};
  #unsubscribers: Array<() => void> = [];
  #connected = false;
  readonly #announcer = new PoliteAnnouncer();

  /** Watched aggregate statistic that supplies the headline value. */
  public get statistic(): HonuaIndicatorStatistic | undefined {
    return this.#statistic;
  }

  public set statistic(statistic: HonuaIndicatorStatistic | undefined) {
    this.#statistic = statistic;
    this.#resubscribe();
  }

  /** Optional reference statistic, for example the whole-layer figure beside an in-view one. */
  public get comparison(): HonuaIndicatorStatistic | undefined {
    return this.#comparison;
  }

  public set comparison(comparison: HonuaIndicatorStatistic | undefined) {
    this.#comparison = comparison;
    this.#resubscribe();
  }

  /**
   * Watch `statisticSource` against an exploration view and show it, until
   * the returned release runs. A batch figure joins the batch `join` hands out
   * (by default one of its own). Without a source there is nothing to watch.
   */
  public followExploration(
    view: ExplorationViewController,
    join: (source: HonuaPanelStatisticSource) => HonuaPanelStatisticLease = (source) => ownBatch(view, source),
  ): () => void {
    const source = this.statisticSource;
    if (!source) return () => undefined;
    const lease = isPanelStatisticSource(source) ? join(source) : singleStatistic(view, source);
    this.statistic = lease.statistic;
    return () => {
      if (this.#statistic === lease.statistic) this.statistic = undefined;
      lease.release();
    };
  }

  public get messages(): HonuaIndicatorMessages {
    return this.#messages;
  }

  public set messages(messages: HonuaIndicatorMessages | undefined) {
    this.#messages = messages ?? {};
    this.render();
  }

  public get state(): HonuaIndicatorState {
    return indicatorState(this.#statistic);
  }

  public connectedCallback(): void {
    this.#connected = true;
    this.#resubscribe();
  }

  public disconnectedCallback(): void {
    this.#connected = false;
    this.#announcer.cancel();
    this.#unsubscribeAll();
  }

  public attributeChangedCallback(): void {
    this.render();
  }

  #resubscribe(): void {
    this.#unsubscribeAll();
    const watches = this.#connected ? [this.#statistic, this.#comparison] : [];
    for (const watch of watches.filter((candidate) => candidate !== undefined)) {
      this.#unsubscribers.push(watch.subscribe(() => this.render()));
    }
    this.render();
  }

  #unsubscribeAll(): void {
    const unsubscribers = this.#unsubscribers;
    this.#unsubscribers = [];
    for (const unsubscribe of unsubscribers) unsubscribe();
  }

  private render(): void {
    const root = this.#skeleton();
    if (!root) return;
    const state = this.state;
    const artifact = this.#statistic?.artifact;
    const label = this.getAttribute("label") ?? this.#messages.label ?? measureLabel(artifact) ?? "Indicator";
    const section = root.querySelector("section");
    section?.setAttribute("aria-label", label);
    section?.setAttribute("aria-busy", String(state === "loading"));
    section?.setAttribute("data-state", state);
    const heading = root.querySelector("h3");
    if (heading) heading.textContent = label;
    const body = root.querySelector("[part=body]");
    if (body) body.innerHTML = this.#body(state, artifact);
    if (state === "ready" || state === "empty") this.#announcer.announce(`${label}: ${figureText(body)}`);
    else this.#announcer.cancel();
  }

  /** The shadow root with its persistent section and live region, built once per root. */
  #skeleton(): ShadowRoot | undefined {
    if (!this.#connected) return undefined;
    const root = this.shadowRoot ?? this.attachShadow({ mode: "open" });
    if (root.querySelector("[part=announcement]")) return root;
    renderCspSafeShadowHtml(
      root,
      `<style>${STYLES}</style><section part="indicator"><h3 part="label"></h3><div part="body"></div></section><p part="announcement" role="status" aria-live="polite" aria-atomic="true"></p>`,
    );
    this.#announcer.attach(root.querySelector("[part=announcement]"));
    return root;
  }

  #body(state: HonuaIndicatorState, artifact: HonuaIndicatorArtifact | undefined): string {
    const messages = this.#messages;
    switch (state) {
      case "unbound":
        return status(messages.unbound ?? "No statistic is bound.");
      case "loading":
        return status(messages.loading ?? "Loading…");
      case "error":
        return `<p part="status" role="alert">${escapeHtml(
          messages.error?.(this.#statistic?.error) ??
            unappliedFilterText(this.#statistic?.error) ??
            "The statistic could not be loaded.",
        )}</p>`;
      case "empty":
        return status(messages.empty ?? "No value.");
      case "ready":
        return `<p part="value">${escapeHtml(this.#formatValue(artifact))}</p>${this.#comparisonLine(
          indicatorValue(artifact),
        )}`;
    }
  }

  #formatValue(artifact: HonuaIndicatorArtifact | undefined): string {
    const value = indicatorValue(artifact);
    if (value === null) return "";
    const unit = this.getAttribute("unit");
    const formatted = this.#format(value, artifact?.measure.precision);
    return unit ? `${formatted} ${unit}` : formatted;
  }

  #comparisonLine(value: number | null): string {
    const reference = indicatorValue(this.#comparison?.artifact);
    if (value === null || reference === null) return "";
    const formattedReference = this.#format(reference, this.#comparison?.artifact?.measure.precision);
    const share =
      reference === 0
        ? ""
        : localeNumberFormat(this.getAttribute("locale"), { style: "percent", maximumFractionDigits: 1 }).format(
            value / reference,
          );
    const line = this.#messages.comparison?.(share, formattedReference) ?? `${share} of ${formattedReference}`.trim();
    return `<p part="comparison">${escapeHtml(line)}</p>`;
  }

  #format(value: number, precision: number | undefined): string {
    return localeNumberFormat(this.getAttribute("locale"), {
      maximumFractionDigits: fractionDigits(value, precision),
    }).format(value);
  }
}

const MAX_FRACTION_DIGITS = 20;
const DEFAULT_FRACTION_DIGITS = 2;

/** The artifact's precision when it is a usable digit count, else 0 for integers and 2 otherwise. */
function fractionDigits(value: number, precision: number | undefined): number {
  if (precision !== undefined && Number.isInteger(precision) && precision >= 0 && precision <= MAX_FRACTION_DIGITS) {
    return precision;
  }
  return Number.isInteger(value) ? 0 : DEFAULT_FRACTION_DIGITS;
}

function measureLabel(artifact: HonuaIndicatorArtifact | undefined): string | undefined {
  return artifact?.title ?? artifact?.measure.label;
}

/** The figure and comparison lines, as one announcement. */
function figureText(body: Element | null): string {
  return [...(body?.querySelectorAll("p") ?? [])].map((line) => line.textContent ?? "").join(", ");
}

function status(text: string): string {
  return `<p part="status">${escapeHtml(text)}</p>`;
}
