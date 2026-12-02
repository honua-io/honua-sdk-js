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

interface H3AnalyticsState {
  ready: boolean;
  depth: DepthSlice;
  gpOp: GpOp;
  transport: "grpc-web" | "rest";
  viewportQueryCount: number;
  getCamera?: () => MapCameraSnapshot;
}

declare global {
  interface Window {
    __HONUA_H3_ANALYTICS_DEMO__?: H3AnalyticsState;
  }
}

const CENTER: [number, number] = [-157.9, 21.22];
const DEPTH_OFFSET: Record<DepthSlice, number> = { surface: 0, thermocline: -4.2, deep: -11.4 };
const HEX_LON_ASPECT = 1.07;
const HEX_SPACING_DEG = 0.017;
const HEX_BUFFER_RATIO = 0.99;
const HEX_DEFAULT_RATIO = 0.95;
const GRID_ROWS = 4;
const GRID_COLS = 5;
const MAMALA_ORIGIN_LON = -157.99;
const MAMALA_ORIGIN_LAT = 21.155;
const SURFACE_BASE_TEMP_C = 26.2;
const ROW_TEMP_STEP_C = 0.35;
const COL_TEMP_STEP_C = 0.18;
const HOTSPOT_DELTA_C = 1.8;

function hexPoly(lon: number, lat: number, r: number): [number, number][] {
  const ring: [number, number][] = [];
  for (let i = 0; i <= 6; i += 1) {
    const a = (Math.PI / 3) * i + Math.PI / 6;
    ring.push([
      Number((lon + Math.cos(a) * r * HEX_LON_ASPECT).toFixed(5)),
      Number((lat + Math.sin(a) * r).toFixed(5)),
    ]);
  }
  return ring;
}

function buildMamalaH3Grid(depth: DepthSlice, gpOp: GpOp): GeoJSON.FeatureCollection<GeoJSON.Polygon> {
  const drawR = gpOp === "buffer" ? HEX_SPACING_DEG * HEX_BUFFER_RATIO : HEX_SPACING_DEG * HEX_DEFAULT_RATIO;
  const dx = HEX_SPACING_DEG * Math.sqrt(3) * HEX_LON_ASPECT;
  const dy = HEX_SPACING_DEG * 1.5;
  const features: GeoJSON.Feature<GeoJSON.Polygon>[] = [];
  for (let row = 0; row < GRID_ROWS; row += 1) {
    for (let col = 0; col < GRID_COLS; col += 1) {
      const lon = MAMALA_ORIGIN_LON + col * dx + (row % 2) * (dx * 0.5);
      const lat = MAMALA_ORIGIN_LAT + row * dy;
      const baseTemp =
        SURFACE_BASE_TEMP_C + (row - 1.5) * ROW_TEMP_STEP_C - col * COL_TEMP_STEP_C + DEPTH_OFFSET[depth];
      const delta = gpOp === "hotspot" && row === 2 && col === 2 ? HOTSPOT_DELTA_C : 0;
      const tempC = Number((baseTemp + delta).toFixed(1));
      features.push({
        type: "Feature",
        properties: { cellId: `mamala-r${row + 1}-c${col + 1}`, tempC, sector: `O${row + 1}C${col + 1}` },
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
  const grid = buildMamalaH3Grid(state.depth, state.gpOp);
  const src = map.getSource("mamala-h3") as maplibregl.GeoJSONSource | undefined;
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
        key: String(f.properties?.cellId),
        label: String(f.properties?.sector),
        value: Number(f.properties?.tempC),
      })),
    };
  }
  const summary = document.getElementById("h3-summary");
  const timing = state.transport === "grpc-web" ? "simulated gRPC-Web (11 ms)" : "simulated REST JSON (34 ms)";
  if (summary) summary.textContent = `${state.depth} · ${state.gpOp} · ${timing} · ${grid.features.length} cells`;
  patchH3State(state);
}

function wireH3Controls(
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

function addMamalaH3Layer(map: maplibregl.Map): void {
  if (map.getSource("mamala-h3")) return;
  map.addSource("mamala-h3", { type: "geojson", data: buildMamalaH3Grid("surface", "aggregate") });
  map.addLayer({
    id: "mamala-h3-fill",
    type: "fill",
    source: "mamala-h3",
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

function patchH3State(patch: Partial<H3AnalyticsState>): void {
  window.__HONUA_H3_ANALYTICS_DEMO__ = {
    ready: true,
    depth: "surface",
    gpOp: "aggregate",
    transport: "grpc-web",
    viewportQueryCount: 0,
    ...(window.__HONUA_H3_ANALYTICS_DEMO__ ?? {}),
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
    if (!map.getSource("mamala-h3")) addMamalaH3Layer(map);
  });
  mountHonuaMapControls(map, {
    container: map.getContainer(),
    attribution: `${OPEN_DATA_ATTRIBUTION.openFreeMap} · Synthetic Mamala Bay Ocean Grid`,
    initialCenter: CENTER,
    initialZoom: 10.8,
    theme: "dark",
    onMapError: (targetMap) => attachMapErrorStatus(targetMap),
  });
  const viewport = bindViewportQuery(map, {
    debounceMs: 220,
    onViewport: () => patchH3State({ viewportQueryCount: viewport.queryCount() }),
  });
  await map.once("load");
  addMamalaH3Layer(map);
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
  wireH3Controls(state, refresh);
  refresh();
  patchH3State({ ready: true, ...state, viewportQueryCount: 0, getCamera: () => readCamera(map) });
}

void main().catch((error: unknown) => {
  patchH3State({ ready: true });
  console.error("H3 ocean analytics demo failed:", error);
});
