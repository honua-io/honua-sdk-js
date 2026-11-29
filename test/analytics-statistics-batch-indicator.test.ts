// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";

import { watchAnalyticsStatistics } from "../src/analytics/index.js";
import { createExplorationContext } from "../src/exploration/context.js";
import { type HonuaIndicatorElement, defineHonuaWebComponents } from "../src/web-components/index.js";
import { parcelSource } from "./analytics-parcel-source.js";

afterEach(() => document.body.replaceChildren());

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function indicatorBoundTo(statistic: HonuaIndicatorElement["statistic"]): HonuaIndicatorElement {
  const element = document.createElement("honua-indicator") as HonuaIndicatorElement;
  element.statistic = statistic;
  document.body.append(element);
  return element;
}

function shownValue(element: HonuaIndicatorElement): string | null | undefined {
  return element.shadowRoot?.querySelector('[part="value"]')?.textContent;
}

it("two indicators bound to one batch show its figures from one request per change", async () => {
  defineHonuaWebComponents();
  const { widgets, calls } = parcelSource({ pushdown: true });
  const ctx = createExplorationContext({ datasetId: "parcels", sourceIds: ["parcels"] });
  const view = ctx.connectView({ id: "dashboard", role: "chart" });
  const watch = watchAnalyticsStatistics(
    widgets,
    { parcels: { kind: "count" }, assessed: { kind: "sum", field: "value" } },
    { view, artifactId: "kpi" },
  );
  const count = indicatorBoundTo(watch.figure("parcels"));
  const assessed = indicatorBoundTo(watch.figure("assessed"));
  await flush();
  expect([shownValue(count), shownValue(assessed)]).toEqual(["3", "1,300"]);
  view.setFilter("status", { field: "status", operator: "=", value: "OPEN" });
  await flush();
  expect(calls).toHaveLength(2);
  expect(watch.requests).toBe(1);
  watch.dispose();
});
