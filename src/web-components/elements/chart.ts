import { type HistogramStats, histogramBins, histogramRangeFilter } from "../../widget-capabilities.js";
import {
  HONUA_CHART_SELECT_EVENT,
  type HonuaChartSelectDetail,
  type HonuaChartSelection,
  chartBarStyles,
  chartMarksHtml,
  chartSelectDetail,
  chartSelectionAnnouncement,
  chartSelectionAt,
  chartSelectionMatches,
  chartStyles,
} from "../chart-selection.js";
import type { HonuaChartStatisticSource } from "../chart-statistic.js";
import type { HonuaChartMessages, HonuaChartModel } from "../types.js";
import { HonuaElementBase, escapeAttribute, escapeHtml } from "./base.js";
import { baseStyles } from "./styles.js";

type HonuaHistogramRangeLayer = {
  definitionExpression?: string;
  setDefinitionExpression?: (expression: string) => void;
};

type HonuaHistogramArgs = [
  values: readonly number[],
  stats: HistogramStats,
  classes: number,
  method: "equal-interval" | "quantile",
];

function defaultChartModel(title: string): HonuaChartModel {
  return {
    id: "placeholder",
    title,
    kind: "placeholder",
    status: "idle",
    message: "No chart data",
  };
}

export class HonuaChartElement<T = Record<string, unknown>> extends HonuaElementBase<T, HonuaChartMessages> {
  static get observedAttributes(): string[] {
    return ["for", "label"];
  }

  #model: HonuaChartModel | undefined;
  #selection: HonuaChartSelection | undefined;
  #histogramBins: ReturnType<typeof histogramBins> | undefined;
  #rangeLayer: HonuaHistogramRangeLayer | undefined;
  /** Queried by the exploration context this chart is bound to, in the batch its other panels share. */
  public statisticSource: HonuaChartStatisticSource | undefined;

  public get chartModel(): HonuaChartModel | undefined {
    return this.#model ?? this.state?.chart;
  }

  public set chartModel(model: HonuaChartModel | undefined) {
    this.#model = model;
    this.render();
  }

  /** Draws equal-interval or quantile bins. No color ramp and no predominance. */
  public showHistogram(...args: HonuaHistogramArgs): ReturnType<typeof histogramBins> {
    const [values, stats, classes, method] = args;
    const bins = histogramBins(values, stats, classes, method);
    this.#histogramBins = bins;
    this.chartModel = {
      id: "histogram",
      title: this.getAttribute("label") ?? "Histogram",
      kind: "bar",
      status: "ready",
      data: bins.map((bin) => ({ label: bin.label, value: bin.value })),
    };
    return bins;
  }

  public set rangeLayer(layer: HonuaHistogramRangeLayer | undefined) {
    this.#rangeLayer = layer;
  }

  /** Writes the chosen histogram range back as a layer filter. */
  public applyHistogramRange(min: number, max: number): string {
    const expression = histogramRangeFilter(min, max);
    if (this.#rangeLayer?.setDefinitionExpression) this.#rangeLayer.setDefinitionExpression(expression);
    else if (this.#rangeLayer) this.#rangeLayer.definitionExpression = expression;
    return expression;
  }

  /** The selected bar, slice or point, if any. */
  public get selection(): HonuaChartSelection | undefined {
    return this.#selection;
  }

  /** Select the mark at `index`; selecting the selected mark again clears the selection. */
  public toggleMark(index: number): void {
    const model = this.chartModel;
    if (!model) return;
    this.#setSelection(this.#selection?.index === index ? undefined : chartSelectionAt(model, index));
  }

  public clearSelection(): void {
    if (this.#selection) this.#setSelection(undefined);
  }

  public connectedCallback(): void {
    super.connectedCallback();
    this.shadowRoot?.addEventListener("click", this.#onClick);
    this.shadowRoot?.addEventListener("keydown", this.#onKeyDown);
  }

  public disconnectedCallback(): void {
    super.disconnectedCallback();
    this.shadowRoot?.removeEventListener("click", this.#onClick);
    this.shadowRoot?.removeEventListener("keydown", this.#onKeyDown);
  }

  readonly #onClick = (event: Event): void => {
    const mark = (event.target as Element | null)?.closest?.("[data-chart-mark], [data-chart-shape]");
    if (mark) this.toggleMark(Number(mark.getAttribute("data-chart-mark") ?? mark.getAttribute("data-chart-shape")));
  };

  readonly #onKeyDown = (event: Event): void => {
    if ((event as KeyboardEvent).key !== "Escape" || !this.#selection) return;
    event.preventDefault();
    this.clearSelection();
  };

  #setSelection(selection: HonuaChartSelection | undefined): void {
    this.#selection = selection;
    this.#syncSelection(chartSelectionAnnouncement(this.messages, selection));
    const chartId = this.chartModel?.id ?? "chart";
    this.dispatchTypedEvent<HonuaChartSelectDetail>(HONUA_CHART_SELECT_EVENT, chartSelectDetail(chartId, selection));
  }

  /** Keep the selected mark, reading its value and bin from the current model. */
  #refreshSelection(model: HonuaChartModel): void {
    const refreshed = this.#selection ? chartSelectionAt(model, this.#selection.index) : undefined;
    const binMoved = JSON.stringify(refreshed?.bin) !== JSON.stringify(this.#selection?.bin);
    if (refreshed && binMoved) {
      this.#setSelection(refreshed);
      return;
    }
    this.#selection = refreshed;
    this.#syncSelection("");
  }

  #syncSelection(announcement: string): void {
    const root = this.shadowRoot;
    if (!root) return;
    for (const mark of root.querySelectorAll<HTMLElement>("[data-chart-mark]")) {
      const selected = Number(mark.dataset.chartMark) === this.#selection?.index;
      mark.setAttribute("aria-pressed", String(selected));
      mark.querySelector<HTMLElement>(".mark-selected")?.toggleAttribute("hidden", !selected);
    }
    for (const shape of root.querySelectorAll("[data-chart-shape]")) {
      shape.toggleAttribute("data-selected", Number(shape.getAttribute("data-chart-shape")) === this.#selection?.index);
    }
    const live = root.querySelector("[data-chart-announcement]");
    if (live) live.textContent = announcement;
  }

  protected render(): void {
    const model = this.chartModel ?? defaultChartModel(this.messages.label ?? this.getAttribute("label") ?? "Chart");
    const title = this.messages.label ?? model.title;
    const rangeHtml = this.#histogramBins
      ? `<label>Range <input data-range-min type="number" value="${this.#histogramBins[0]?.min ?? 0}" /><input data-range-max type="number" value="${this.#histogramBins.at(-1)?.max ?? 0}" /></label>`
      : "";
    this.setShadowHtml(`
      <style>${baseStyles()}${chartStyles()}${chartBarStyles(model, escapeAttribute)}</style>
      <section class="chart" part="panel" aria-label="${escapeHtml(title)}">
        <h2>${escapeHtml(title)}</h2>
        ${chartMarksHtml({ model, selection: this.#selection, messages: this.messages, escape: escapeHtml })}
        <p class="sr-only" role="status" aria-live="polite" data-chart-announcement></p>
        ${rangeHtml}
      </section>
    `);
    if (this.#selection && !chartSelectionMatches(model, this.#selection)) this.#setSelection(undefined);
    else this.#refreshSelection(model);
    if (this.#histogramBins) this.#bindHistogramRangeInputs();
  }

  #bindHistogramRangeInputs(): void {
    const commit = () => {
      const min = Number(this.shadowRoot?.querySelector<HTMLInputElement>("[data-range-min]")?.value);
      const max = Number(this.shadowRoot?.querySelector<HTMLInputElement>("[data-range-max]")?.value);
      if (Number.isFinite(min) && Number.isFinite(max)) this.applyHistogramRange(min, max);
    };
    this.shadowRoot?.querySelector("[data-range-min]")?.addEventListener("change", commit);
    this.shadowRoot?.querySelector("[data-range-max]")?.addEventListener("change", commit);
  }
}
