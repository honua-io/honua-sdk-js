import type { LoadMode } from "@honua/sdk/query";
import type { ExplorationSnapshot, HonuaExplorationElement, HonuaMapElement } from "@honua/ui";
import type { Page } from "@playwright/test";
import type { Map as MapLibreMap } from "maplibre-gl";
import { trafficSettles } from "./open-page.js";
import { LAYER_URL } from "./page-suite.js";
import type {} from "./page.js";

/** The names that the tests use inside the page. */
declare global {
  var dashboard: HonuaExplorationElement;
  var dashboardMap: Omit<HonuaMapElement, "map"> & { readonly map: MapLibreMap };
}

export const WIDGETS = `
  <honua-indicator id="count" stat="count" label="Places" format="number"></honua-indicator>
  <honua-indicator id="sum" stat="sum" field="amount" label="Amount" format="number"></honua-indicator>
  <honua-chart id="zones" type="bar" group-by="zone" label="Zones"></honua-chart>
  <honua-legend field="zone"></honua-legend>
  <honua-time-slider field="rank"></honua-time-slider>
  <honua-feature-table fields="name,zone,rank"></honua-feature-table>
  <honua-layer-list></honua-layer-list>
  <honua-search></honua-search>
  <honua-export formats="csv"></honua-export>
  <honua-alert-banner show-nominal nominal-label="All clear"></honua-alert-banner>`;
export const MAP = '<honua-map style="display: block; width: 800px; height: 400px"></honua-map>';

/** Put the widgets on the page and load the layer into them, without waiting for the outcome. */
export const startDashboard = (page: Page, html: string, load?: LoadMode) =>
  page.evaluate(
    async ([url, widgets, mode]) => {
      document.body.innerHTML = `<honua-exploration>${widgets}</honua-exploration>`;
      globalThis.dashboard = document.querySelector("honua-exploration")!;
      globalThis.dashboardMap = document.querySelector("honua-map") as unknown as typeof dashboardMap;
      const source = await honua.createHonua({ retries: 0 }).open({ url, protocol: "geoservices" });
      void dashboard.context.attachSource(source, { load: mode });
    },
    [LAYER_URL, html, load] as const,
  );

export const openDashboard = (page: Page, html: string, load?: LoadMode) =>
  trafficSettles(page, () => startDashboard(page, html, load));

export const textOf = (page: Page, selector: string) =>
  page.evaluate((one) => document.querySelector(one)?.textContent ?? "", selector);
export const numberIn = async (page: Page, id: string) =>
  Number((await textOf(page, `#${id} .honua-kpi-value`)).replace(/[^\d.-]/g, ""));

/** The bars of the chart, or the entries of the legend: each category with its number. */
export const zoneCounts = (page: Page, row: string) =>
  page.evaluate(
    (selector) =>
      [...document.querySelectorAll(selector)]
        .map((one) => one.textContent?.match(/(zone-\d)\D*?([\d,]+)\s*$/))
        .filter((match) => match != null)
        .map((match): [string, number] => [match[1], Number(match[2].replaceAll(",", ""))])
        .sort(([left], [right]) => left.localeCompare(right)),
    row,
  );

export const snapshotOf = (page: Page): Promise<ExplorationSnapshot> =>
  page.evaluate(() => dashboard.context.getSnapshot());
export const setRank = (page: Page, rank: number | null) =>
  page.evaluate(
    (wanted) => dashboard.context.setFilter("app", wanted === null ? null : honua.filter.eq("rank", wanted)),
    rank,
  );
