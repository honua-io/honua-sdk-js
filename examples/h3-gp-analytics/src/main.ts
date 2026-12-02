import "maplibre-gl/dist/maplibre-gl.css";
import "../../shared/maplibre-vite-worker.js";
import "@honua/app-platform/web-components";
import type {
  HonuaChartElement,
  HonuaIndicatorElement,
  HonuaIndicatorStatistic,
} from "@honua/app-platform/web-components";
import * as maplibregl from "maplibre-gl";
import { mountHonuaMapControls } from "../../shared/honua-controls.js";
import {
  OPEN_DATA_ATTRIBUTION,
  installOfflineFallbackOnStyleError,
  resolveDemoMapStyle,
} from "../../shared/live-open-basemap.js";
import { attachMapErrorStatus } from "../../shared/map-error-status.js";
import { type MapCameraSnapshot, bindViewportQuery, readCamera } from "../../shared/viewport-query.js";

type DepthSlice = "surface" | "thermocline" | "deep";
type GpOp = "aggregate" | "hotspot" | "buffer";

interface ZarrH3State {
  ready: boolean;
  depth: DepthSlice;
  gpOp: GpOp;
  transport: "grpc-web" | "rest";
  viewportQueryCount: number;
  getCamera?: () => MapCameraSnapshot;
}

declare global {
  interface Window {
    __HONUA_ZARR_H3_DEMO__?: ZarrH3State;
  }
}

const CENTER: [number, number] = [-157.9, 21.22];
const DEPTH_OFFSET: Record<DepthSlice, number> = { surface: 0, thermocline: -4.2, deep: -11.4 };

function hexPoly(lon: number, lat: number, r: number): [number, number][] {
  const ring: [number, number][] = [];
  for (let i = 0; i <= 6; i += 1) {
    const a = (Math.PI / 3) * i + Math.PI / 6;
    ring.push([Number((lon + Math.cos(a) * r * 1.07).toFixed(5)), Number((lat + Math.sin(a) * r).toFixed(5))]);
  }
  return ring;
}

function buildZarrH3Grid(depth: DepthSlice, gpOp: GpOp): GeoJSON.FeatureCollection<GeoJSON.Polygon> {
  const spacingR = 0.017;
  const drawR = gpOp === "buffer" ? spacingR * 0.99 : spacingR * 0.95;
  const dx = spacingR * Math.sqrt(3) * 1.07;
  const dy = spacingR * 1.5;
  const features: GeoJSON.Feature<GeoJSON.Polygon>[] = [];
  for (let row = 0; row < 4; row += 1) {
    for (let col = 0; col < 5; col += 1) {
      const lon = -157.99 + col * dx + (row % 2) * (dx * 0.5);
      const lat = 21.155 + row * dy;
      const baseTemp = 26.2 + (row - 1.5) * 0.35 - col * 0.18 + DEPTH_OFFSET[depth];
      const tempC = Number((gpOp === "hotspot" ? baseTemp + (row === 2 && col === 2 ? 1.8 : 0) : baseTemp).toFixed(1));
      features.push({
        type: "Feature",
        properties: { h3: `8748112${row}${col}ffffff`, tempC, sector: `O${row + 1}C${col + 1}` },
        geometry: { type: "Polygon", coordinates: [hexPoly(lon, lat, drawR)] },
      });
    }
  }
  return { type: "FeatureCollection", features };
}

function createTempStatistic(): {
  readonly statistic: HonuaIndicatorStatistic;
  readonly setTemp: (temp: number) => void;
} {
  let mean = 26.1;
  const listeners = new Set<() => void>();
  return {
    statistic: {
      status: "ready",
      get artifact() {
        return {
          kind: "aggregate",
          title: "Mean Sea Surface Temp",
          measure: { label: "°C", precision: 1 },
          marks: [{ value: mean }],
        };
      },
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    setTemp: (next: number) => {
      mean = next;
      for (const listener of listeners) listener();
    },
  };
}

function updateVisuals(
  map: maplibregl.Map,
  state: { readonly depth: DepthSlice; readonly gpOp: GpOp; readonly transport: "grpc-web" | "rest" },
  widgets: { readonly setTemp: (temp: number) => void; readonly chart: HonuaChartElement | null },
): void {
  const grid = buildZarrH3Grid(state.depth, state.gpOp);
  const src = map.getSource("zarr-h3") as maplibregl.GeoJSONSource | undefined;
  void src?.setData(grid);
  const temps = grid.features.map((f) => Number(f.properties?.tempC ?? 25));
  const mean = temps.reduce((a, b) => a + b, 0) / temps.length;
  widgets.setTemp(Number(mean.toFixed(1)));
  if (widgets.chart) {
    widgets.chart.chartModel = {
      id: "h3-ocean-chart",
      title: `Ocean ${state.depth} (${state.gpOp})`,
      kind: "bar",
      status: "ready",
      data: grid.features.slice(0, 6).map((f) => ({
        key: String(f.properties?.h3),
        label: String(f.properties?.sector),
        value: Number(f.properties?.tempC),
      })),
    };
  }
  const summary = document.getElementById("zarr-summary");
  const timing = state.transport === "grpc-web" ? "simulated gRPC-Web (11 ms)" : "simulated REST JSON (34 ms)";
  if (summary) summary.textContent = `${state.depth} · ${state.gpOp} · ${timing} · ${grid.features.length} H3 cells`;
  window.__HONUA_ZARR_H3_DEMO__ = {
    ...(window.__HONUA_ZARR_H3_DEMO__ ?? { ready: true, viewportQueryCount: 0 }),
    ...state,
  };
}

function wireZarrControls(
  state: { depth: DepthSlice; gpOp: GpOp; transport: "grpc-web" | "rest" },
  refresh: () => void,
): void {
  document.getElementById("depth-select")?.addEventListener("change", (e) => {
    state.depth = (e.target as HTMLSelectElement).value as DepthSlice;
    refresh();
  });
  document.getElementById("gp-select")?.addEventListener("change", (e) => {
    state.gpOp = (e.target as HTMLSelectElement).value as GpOp;
    refresh();
  });
  const grpcBtn = document.getElementById("transport-grpc");
  const restBtn = document.getElementById("transport-rest");
  grpcBtn?.addEventListener("click", () => {
    state.transport = "grpc-web";
    grpcBtn.setAttribute("aria-pressed", "true");
    restBtn?.setAttribute("aria-pressed", "false");
    refresh();
  });
  restBtn?.addEventListener("click", () => {
    state.transport = "rest";
    restBtn.setAttribute("aria-pressed", "true");
    grpcBtn?.setAttribute("aria-pressed", "false");
    refresh();
  });
}

function addZarrH3Layer(map: maplibregl.Map): void {
  if (map.getSource("zarr-h3")) return;
  map.addSource("zarr-h3", { type: "geojson", data: buildZarrH3Grid("surface", "aggregate") });
  map.addLayer({
    id: "zarr-h3-fill",
    type: "fill",
    source: "zarr-h3",
    paint: {
      "fill-color": [
        "interpolate",
        ["linear"],
        ["get", "tempC"],
        14,
        "#0284c7",
        21,
        "#2dd4bf",
        26,
        "#f59e0b",
        28,
        "#ef4444",
      ],
      "fill-opacity": 0.62,
      "fill-outline-color": "#e0f2fe",
    },
  });
}

function patchZarrState(patch: Partial<ZarrH3State>): void {
  window.__HONUA_ZARR_H3_DEMO__ = {
    ready: true,
    depth: "surface",
    gpOp: "aggregate",
    transport: "grpc-web",
    viewportQueryCount: 0,
    ...(window.__HONUA_ZARR_H3_DEMO__ ?? {}),
    ...patch,
  };
}

async function main(): Promise<void> {
  const map = new maplibregl.Map({
    container: "map",
    style: resolveDemoMapStyle({ theme: "dark", fallbackBackground: "#071725" }),
    center: CENTER,
    zoom: 10.8,
    attributionControl: false,
  });
  installOfflineFallbackOnStyleError(map, "dark", () => {
    if (!map.getSource("zarr-h3")) addZarrH3Layer(map);
  });
  mountHonuaMapControls(map, {
    container: map.getContainer(),
    attribution: `${OPEN_DATA_ATTRIBUTION.openFreeMap} · NOAA / Copernicus Open Ocean`,
    initialCenter: CENTER,
    initialZoom: 10.8,
    theme: "dark",
    onMapError: (targetMap) => attachMapErrorStatus(targetMap),
  });
  const viewport = bindViewportQuery(map, {
    debounceMs: 220,
    onViewport: () => patchZarrState({ viewportQueryCount: viewport.queryCount() }),
  });
  await map.once("load");
  addZarrH3Layer(map);
  const stat = createTempStatistic();
  const indicator = document.getElementById("sst-indicator") as HonuaIndicatorElement | null;
  if (indicator) indicator.statistic = stat.statistic;
  const chart = document.getElementById("h3-chart") as HonuaChartElement | null;
  const state: { depth: DepthSlice; gpOp: GpOp; transport: "grpc-web" | "rest" } = {
    depth: "surface",
    gpOp: "aggregate",
    transport: "grpc-web",
  };
  const refresh = () => updateVisuals(map, state, { setTemp: stat.setTemp, chart });
  wireZarrControls(state, refresh);
  refresh();
  patchZarrState({ ready: true, ...state, viewportQueryCount: 0, getCamera: () => readCamera(map) });
}

void main().catch((error: unknown) => {
  patchZarrState({ ready: true });
  console.error("Zarr H3 demo failed:", error);
});
