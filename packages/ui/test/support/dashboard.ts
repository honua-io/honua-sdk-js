import type { HonuaExplorationElement, WidgetAggregationProvider } from "@honua/ui";

/** More rows than a dashboard loads whole. */
export const LARGE = 12_000;

export const NUMBERS = `<honua-indicator stat="count"></honua-indicator>
  <honua-chart type="bar" group-by="zone"></honua-chart>
  <honua-chart type="histogram" field="amount"></honua-chart>`;

export const settle = () => new Promise((done) => setTimeout(done, 30));
export const textOf = (selector: string) => document.querySelector(selector)?.textContent ?? "";

export function show(html: string, provider?: WidgetAggregationProvider): HonuaExplorationElement {
  document.body.innerHTML = `<honua-exploration>${html}</honua-exploration>`;
  const dashboard = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
  if (provider) dashboard.context.setAggregationProvider(provider);
  return dashboard;
}
