import type {
  HonuaBasemapControlElement,
  HonuaChartElement,
  HonuaExportAdapter,
  HonuaFeatureTableElement,
  HonuaIndicatorElement,
  HonuaIndicatorStatistic,
  HonuaLayerListElement,
  HonuaLegendElement,
  HonuaPrintExportElement,
  HonuaSearchElement,
  HonuaWebComponentController,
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

function buildPlatformBasemapState(active: PlatformBasemapId): Record<string, unknown> {
  return {
    status: "ready",
    layers: [
      { id: "dark", title: "Dark Matter", type: "background", visible: active === "dark", metadata: { basemap: true } },
      {
        id: "positron",
        title: "Positron Light",
        type: "background",
        visible: active === "positron",
        metadata: { basemap: true },
      },
      {
        id: "satellite",
        title: "Sentinel-2",
        type: "background",
        visible: active === "satellite",
        metadata: { basemap: true },
      },
    ],
    filters: {},
    bookmarks: [],
  };
}

function createBasemapController(
  map: maplibregl.Map,
  reapplyOverlays: () => void,
): HonuaWebComponentController<Record<string, unknown>> {
  const listeners = new Set<() => void>();
  let active: PlatformBasemapId = "dark";
  return {
    getState: () => buildPlatformBasemapState(active),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setLayerVisibility: (id: string, visible: unknown) => {
      if (visible !== true || (id !== "dark" && id !== "positron" && id !== "satellite")) return;
      active = id;
      if (isOfflineDemoMode()) {
        if (map.getLayer("background")) {
          map.setPaintProperty("background", "background-color", id === "positron" ? "#e2e8f0" : "#071725");
        }
      } else {
        const nextStyle = id === "satellite" ? createSentinel2ImageryStyle("2024") : OPEN_BASEMAP_STYLES[id];
        map.once("style.load", reapplyOverlays);
        map.setStyle(nextStyle);
      }
      for (const listener of listeners) listener();
    },
  } as unknown as HonuaWebComponentController<Record<string, unknown>>;
}

function bindBasemapAndLayers(map: maplibregl.Map, reapplyOverlays: () => void): void {
  const basemap = document.getElementById("platform-basemap") as HonuaBasemapControlElement | null;
  if (basemap) basemap.controller = createBasemapController(map, reapplyOverlays);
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

function createTableController(
  getRows: () => readonly { readonly h3Index: string; readonly sector: string; readonly observations: number }[],
): HonuaWebComponentController<Record<string, unknown>> {
  const listeners = new Set<() => void>();
  return {
    getState: () => ({ status: "ready", layers: [], filters: {}, bookmarks: [] }),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    queryFeatures: async () => {
      const rows = getRows();
      return {
        sourceId: "oahu-h3",
        status: "ready" as const,
        fields: ["sector", "observations", "h3Index"],
        rows: rows.map((row) => ({ id: row.h3Index, sourceId: "oahu-h3", attributes: { ...row } })),
        totalCount: rows.length,
        exceededTransferLimit: false,
      };
    },
  } as unknown as HonuaWebComponentController<Record<string, unknown>>;
}

function createBranchSyncer(setTotal: (value: number) => void): (branch: "default" | "coastal") => void {
  const chart = document.getElementById("platform-chart") as HonuaChartElement | null;
  const table = document.getElementById("platform-table") as HonuaFeatureTableElement | null;
  let currentRows: readonly { readonly h3Index: string; readonly sector: string; readonly observations: number }[] = [];
  if (table) table.controller = createTableController(() => currentRows);
  return (branch) => {
    currentRows = OAHU_HEX_CELLS.map((cell) => ({
      h3Index: cell.h3Index,
      sector: cell.sector,
      observations: branch === "coastal" ? cell.branchCount : cell.defaultCount,
    }));
    setTotal(currentRows.reduce((sum, row) => sum + row.observations, 0));
    if (chart) {
      chart.chartModel = {
        id: "oahu-sectors",
        title: "Top Oʻahu sectors",
        kind: "bar",
        status: "ready",
        data: currentRows.slice(0, 6).map((row, index) => ({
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
