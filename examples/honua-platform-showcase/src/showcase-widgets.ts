import {
  type HonuaBasemapControlElement,
  type HonuaChartElement,
  type HonuaExportAdapter,
  type HonuaFeatureTableElement,
  type HonuaIndicatorElement,
  type HonuaIndicatorStatistic,
  type HonuaLayerListElement,
  type HonuaLegendElement,
  type HonuaPrintExportElement,
  type HonuaSearchElement,
  type HonuaWebComponentController,
  createHonuaWebComponentController,
} from "@honua/app-platform/web-components";
import { StaticMapClient } from "@honua/sdk-js/honua";
import type * as maplibregl from "maplibre-gl";
import { bindLayerListToMap, captureMapPngBytes } from "../../shared/honua-controls.js";
import { OPEN_BASEMAP_STYLES, createSentinel2ImageryStyle, isOfflineDemoMode } from "../../shared/live-open-basemap.js";
import { OAHU_HEX_CELLS } from "./showcase-data.js";

function createCountStatistic(): {
  readonly statistic: HonuaIndicatorStatistic;
  readonly setTotal: (value: number) => void;
} {
  let total = OAHU_HEX_CELLS.reduce((acc, cell) => acc + cell.defaultCount, 0);
  const listeners = new Set<() => void>();
  return {
    statistic: {
      status: "ready",
      get artifact() {
        return {
          kind: "aggregate",
          title: "Total H3 Observations",
          measure: { label: "obs", precision: 0 },
          marks: [{ value: total }],
        };
      },
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    setTotal: (value: number) => {
      total = value;
      for (const listener of listeners) listener();
    },
  };
}

function createExportAdapter(map: maplibregl.Map): HonuaExportAdapter {
  return {
    id: "oahu-platform-export",
    describeCapabilities: () => ({
      adapterId: "oahu-platform-export",
      kinds: ["print", "snapshot", "state"],
      cancellable: false,
    }),
    snapshot: async () => ({
      filename: "oahu-h3-snapshot.png",
      mediaType: "image/png",
      bytes: await captureMapPngBytes(map),
    }),
    exportState: async () => {
      const center = map.getCenter();
      const json = JSON.stringify(
        { center: [center.lng, center.lat], zoom: map.getZoom(), cells: OAHU_HEX_CELLS.length },
        null,
        2,
      );
      return {
        filename: "oahu-h3-state.json",
        mediaType: "application/json",
        bytes: new TextEncoder().encode(json),
      };
    },
  };
}

type PlatformBasemapId = "dark" | "positron" | "satellite";

function applyBasemapStyle(map: maplibregl.Map, id: PlatformBasemapId, reapplyOverlays: () => void): void {
  if (isOfflineDemoMode()) {
    if (map.getLayer("background")) {
      map.setPaintProperty("background", "background-color", id === "positron" ? "#e2e8f0" : "#071725");
    }
    return;
  }
  const nextStyle = id === "satellite" ? createSentinel2ImageryStyle("2024") : OPEN_BASEMAP_STYLES[id];
  map.once("style.load", reapplyOverlays);
  map.setStyle(nextStyle);
}

function createBasemapController(
  map: maplibregl.Map,
  reapplyOverlays: () => void,
): HonuaWebComponentController<Record<string, unknown>> {
  let active: PlatformBasemapId = "dark";
  const controller = createHonuaWebComponentController({
    layers: [
      { id: "dark", title: "Dark Matter", type: "background", visible: true, metadata: { basemap: true } },
      { id: "positron", title: "Positron Light", type: "background", visible: false, metadata: { basemap: true } },
      { id: "satellite", title: "Sentinel-2", type: "background", visible: false, metadata: { basemap: true } },
    ],
  });
  controller.subscribe((state) => {
    const selected = state.layers.find(
      (layer) => layer.visible && (layer.id === "dark" || layer.id === "positron" || layer.id === "satellite"),
    );
    if (!selected || selected.id === active) return;
    active = selected.id as PlatformBasemapId;
    applyBasemapStyle(map, active, reapplyOverlays);
  });
  return controller;
}

const BASEMAP_SHADOW_CSS = `
.segmented { display: flex; flex-wrap: wrap; gap: 6px; }
.segmented button { flex: 1 1 auto; min-width: 0; padding: 6px 8px; font-size: 0.78rem; white-space: nowrap; }
`;

function styleBasemapControl(element: HonuaBasemapControlElement): void {
  const root = element.shadowRoot;
  if (!root || typeof CSSStyleSheet === "undefined" || !("adoptedStyleSheets" in root)) return;
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(BASEMAP_SHADOW_CSS);
  root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
}

function bindBasemapAndLayers(map: maplibregl.Map, reapplyOverlays: () => void): void {
  const basemap = document.getElementById("platform-basemap") as HonuaBasemapControlElement | null;
  if (basemap) {
    basemap.controller = createBasemapController(map, reapplyOverlays);
    styleBasemapControl(basemap);
  }
  const layerList = document.getElementById("platform-layers") as HonuaLayerListElement | null;
  if (layerList) {
    bindLayerListToMap(layerList, map, [
      { id: "oahu-h3-fill", title: "OGC /h3 Density Grid", visible: true },
      { id: "oahu-buoys-circle", title: "Geo-CSV Coastal Buoys", visible: true },
    ]);
  }
}

function bindSearchAndLegend(map: maplibregl.Map): void {
  const legend = document.getElementById("platform-legend") as HonuaLegendElement | null;
  if (legend) {
    legend.items = [
      { id: "low", label: "20–32 observations / hex", color: "#0ea5e9" },
      { id: "med", label: "33–45 observations / hex", color: "#38bdf8" },
      { id: "high", label: "46+ observations / hex", color: "#f59e0b" },
    ];
  }
  const search = document.getElementById("platform-search") as HonuaSearchElement | null;
  search?.addEventListener("honua-search", (event) => {
    const query = String((event as CustomEvent<{ query?: string }>).detail?.query ?? "").toLowerCase();
    const match = OAHU_HEX_CELLS.find((cell) => cell.sector.toLowerCase().includes(query));
    if (match) map.flyTo({ center: [match.lon, match.lat], zoom: 13.2, duration: 500 });
  });
}

function createStaticUrlRefresher(map: maplibregl.Map): () => void {
  const staticClient = new StaticMapClient({ baseUrl: "https://demo.honua.io" });
  return () => {
    const c = map.getCenter();
    const url = staticClient.buildUrl({
      serviceId: "oahu-coastal",
      center: [Number(c.lng.toFixed(4)), Number(c.lat.toFixed(4))],
      zoom: Math.round(map.getZoom()),
      width: 960,
      height: 540,
      format: "png",
    });
    const out = document.getElementById("static-url-readout");
    if (out) out.textContent = url;
  };
}

const SHORT_SECTOR_LABELS: readonly string[] = ["Downtown", "Kakaʻako", "Ala Moana", "Waikīkī", "Lēʻahi", "Kaimukī"];

function createBranchSyncer(setTotal: (value: number) => void): (branch: "default" | "coastal") => void {
  const chart = document.getElementById("platform-chart") as HonuaChartElement | null;
  const table = document.getElementById("platform-table") as HonuaFeatureTableElement | null;
  const tableController = createHonuaWebComponentController({
    fieldsBySource: { "oahu-h3": ["sector", "observations", "h3Index"] },
    featuresBySource: { "oahu-h3": [] },
  });
  if (table) table.controller = tableController;
  return (branch) => {
    const rows = OAHU_HEX_CELLS.map((cell) => ({
      h3Index: cell.h3Index,
      sector: cell.sector,
      observations: branch === "coastal" ? cell.branchCount : cell.defaultCount,
    }));
    tableController.updateFeatures?.(
      "oahu-h3",
      rows.map((row) => ({ id: row.h3Index, sourceId: "oahu-h3", attributes: { ...row } })),
    );
    setTotal(rows.reduce((sum, row) => sum + row.observations, 0));
    if (chart) {
      chart.chartModel = {
        id: "oahu-sectors",
        title: "Top Oʻahu sectors",
        kind: "bar",
        status: "ready",
        data: rows.slice(0, 6).map((row, index) => ({
          key: row.h3Index,
          label: SHORT_SECTOR_LABELS[index] ?? row.sector.slice(0, 9),
          value: row.observations,
        })),
      };
    }
    if (table) void table.refresh();
  };
}

export function bindShowcaseWidgets(
  map: maplibregl.Map,
  reapplyOverlays: () => void = () => {},
): {
  readonly syncBranchData: (branch: "default" | "coastal") => void;
  readonly refreshStaticUrl: () => void;
} {
  const stat = createCountStatistic();
  const indicator = document.getElementById("platform-indicator") as HonuaIndicatorElement | null;
  if (indicator) indicator.statistic = stat.statistic;
  const printEl = document.getElementById("platform-print") as HonuaPrintExportElement | null;
  if (printEl) printEl.exportAdapter = createExportAdapter(map);
  bindSearchAndLegend(map);
  bindBasemapAndLayers(map, reapplyOverlays);
  return {
    syncBranchData: createBranchSyncer(stat.setTotal),
    refreshStaticUrl: createStaticUrlRefresher(map),
  };
}
