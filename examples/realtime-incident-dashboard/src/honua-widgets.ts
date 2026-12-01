import "@honua/app-platform/web-components";
import type { HonuaChartElement, HonuaIndicatorElement } from "@honua/app-platform/web-components";
import type * as maplibregl from "maplibre-gl";

import { mountHonuaMapControls } from "../../shared/honua-controls.js";
import { attachMapErrorStatus } from "../../shared/map-error-status.js";
import { bindViewportQuery } from "../../shared/viewport-query.js";
import { HONOLULU_CENTER } from "./fixtures.js";
import type { IncidentSummary } from "./types.js";

export interface IncidentWidgetsOptions {
  readonly onViewportRefresh: (signal: AbortSignal) => void | Promise<void>;
  readonly onError: (message: string) => void;
}

export interface IncidentWidgetsHandle {
  readonly syncSummary: (summary: IncidentSummary, visibleCount: number) => void;
  readonly viewportQueryCount: () => number;
  readonly getCamera: () => { lng: number; lat: number; zoom: number };
  readonly dispose: () => void;
}

function createSummaryWidgets(): {
  container: HTMLElement;
  indicator: HonuaIndicatorElement;
  chart: HonuaChartElement;
} {
  const container = document.createElement("section");
  container.className = "hn-panel honua-incident-widgets";
  container.setAttribute("aria-label", "Incident telemetry widgets");
  container.style.cssText = "display:grid;gap:10px;padding:12px;";

  const indicator = document.createElement("honua-indicator") as HonuaIndicatorElement;
  indicator.setAttribute("label", "Visible incidents");
  indicator.setAttribute("value", "0");

  const chart = document.createElement("honua-chart") as HonuaChartElement;
  chart.setAttribute("label", "Incident breakdown");

  container.append(indicator, chart);
  const anchor = document.querySelector(".summary-grid");
  anchor?.insertAdjacentElement("afterend", container);
  return { container, indicator, chart };
}

function updateChartModel(chart: HonuaChartElement, summary: IncidentSummary, visibleCount: number): void {
  const nonCritical = Math.max(0, summary.active - summary.critical);
  chart.chartModel = {
    id: "incident-breakdown",
    title: "Incident breakdown",
    kind: "bar",
    status: "ready",
    data: [
      { key: "critical", label: "Critical", value: summary.critical },
      { key: "active", label: "Other active", value: nonCritical },
      { key: "visible", label: "In viewport", value: visibleCount },
    ],
  };
}

/** Mount Honua Web Components chrome, telemetry widgets, error status, and moveend refresh. */
export function mountIncidentWidgets(map: maplibregl.Map, options: IncidentWidgetsOptions): IncidentWidgetsHandle {
  const controls = mountHonuaMapControls(map, {
    container: map.getContainer(),
    attribution: "Honua Incident Command",
    initialCenter: HONOLULU_CENTER,
    initialZoom: 11,
    onMapError: (targetMap) =>
      attachMapErrorStatus(targetMap, {
        onError: options.onError,
      }),
  });

  const { container, indicator, chart } = createSummaryWidgets();
  const viewport = bindViewportQuery(map, {
    debounceMs: 200,
    onViewport: ({ signal }) => options.onViewportRefresh(signal),
  });

  return {
    syncSummary: (summary, visibleCount) => {
      indicator.setAttribute("value", String(visibleCount));
      updateChartModel(chart, summary, visibleCount);
    },
    viewportQueryCount: () => viewport.queryCount(),
    getCamera: () => {
      const center = map.getCenter();
      return { lng: center.lng, lat: center.lat, zoom: map.getZoom() };
    },
    dispose: () => {
      viewport.dispose();
      controls.dispose();
      container.remove();
    },
  };
}
