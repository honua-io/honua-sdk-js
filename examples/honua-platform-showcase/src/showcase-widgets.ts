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
    snapshot: async () => {
      const center = map.getCenter();
      return {
        filename: "oahu-h3-snapshot.png",
        mediaType: "image/png",
        bytes: new TextEncoder().encode(`HONUA_PNG_SNAPSHOT:${center.lng.toFixed(4)},${center.lat.toFixed(4)}`),
      };
    },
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

function createBasemapController(map: maplibregl.Map): HonuaWebComponentController<Record<string, unknown>> {
  const listeners = new Set<() => void>();
  let active: "ocean" | "slate" = "ocean";
  return {
    getState: () => ({
      status: "ready",
      layers: [
        {
          id: "ocean",
          title: "Pacific Dark",
          type: "background",
          visible: active === "ocean",
          metadata: { basemap: true },
        },
        {
          id: "slate",
          title: "Slate Harbor",
          type: "background",
          visible: active === "slate",
          metadata: { basemap: true },
        },
      ],
      filters: {},
      bookmarks: [],
    }),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setLayerVisibility: (id: string, visible: unknown) => {
      if (visible !== true || (id !== "ocean" && id !== "slate")) return;
      active = id;
      if (map.getLayer("background"))
        map.setPaintProperty("background", "background-color", id === "ocean" ? "#071725" : "#111b2a");
      for (const listener of listeners) listener();
    },
  } as unknown as HonuaWebComponentController<Record<string, unknown>>;
}

function bindBasemapAndLayers(map: maplibregl.Map): void {
  const basemap = document.getElementById("platform-basemap") as HonuaBasemapControlElement | null;
  if (basemap) basemap.controller = createBasemapController(map);
  const layerList = document.getElementById("platform-layers") as HonuaLayerListElement | null;
  if (layerList) {
    layerList.layers = [
      { id: "oahu-h3-fill", title: "OGC /h3 Density Grid", visible: true },
      { id: "oahu-buoys-circle", title: "Geo-CSV Coastal Buoys", visible: true },
    ];
    layerList.addEventListener("honua-layer-visibility-change", (event) => {
      const detail = (event as CustomEvent<{ layerId?: string; visible?: boolean }>).detail;
      if (detail?.layerId && map.getLayer(detail.layerId)) {
        map.setLayoutProperty(detail.layerId, "visibility", detail.visible ? "visible" : "none");
      }
    });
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

function createBranchSyncer(setTotal: (value: number) => void): (branch: "default" | "coastal") => void {
  const chart = document.getElementById("platform-chart") as HonuaChartElement | null;
  const table = document.getElementById("platform-table") as HonuaFeatureTableElement | null;
  return (branch) => {
    const rows = OAHU_HEX_CELLS.map((cell) => ({
      h3Index: cell.h3Index,
      sector: cell.sector,
      observations: branch === "coastal" ? cell.branchCount : cell.defaultCount,
    }));
    setTotal(rows.reduce((sum, row) => sum + row.observations, 0));
    if (chart) {
      chart.chartModel = {
        id: "oahu-sectors",
        title: "Top Oʻahu sectors",
        kind: "bar",
        status: "ready",
        data: rows
          .slice(0, 6)
          .map((row) => ({ key: row.h3Index, label: row.sector.slice(0, 10), value: row.observations })),
      };
    }
    if (table && "features" in table) (table as unknown as { features: unknown[] }).features = rows;
  };
}

export function bindShowcaseWidgets(map: maplibregl.Map): {
  readonly syncBranchData: (branch: "default" | "coastal") => void;
  readonly refreshStaticUrl: () => void;
} {
  const stat = createCountStatistic();
  const indicator = document.getElementById("platform-indicator") as HonuaIndicatorElement | null;
  if (indicator) indicator.statistic = stat.statistic;
  const printEl = document.getElementById("platform-print") as HonuaPrintExportElement | null;
  if (printEl) printEl.exportAdapter = createExportAdapter(map);
  bindSearchAndLegend(map);
  bindBasemapAndLayers(map);
  return {
    syncBranchData: createBranchSyncer(stat.setTotal),
    refreshStaticUrl: createStaticUrlRefresher(map),
  };
}
