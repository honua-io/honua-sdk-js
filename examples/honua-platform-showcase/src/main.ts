import "maplibre-gl/dist/maplibre-gl.css";
import "../../shared/maplibre-vite-worker.js";
import "@honua/app-platform/web-components";
import type { HonuaTimeSliderElement } from "@honua/app-platform/web-components";
import { HonuaClient, VersionManagementClient } from "@honua/sdk-js/honua";
import { createTemporalPlayback } from "@honua/sdk-js/map";
import * as maplibregl from "maplibre-gl";
import { mountHonuaMapControls } from "../../shared/honua-controls.js";
import {
  OPEN_DATA_ATTRIBUTION,
  installOfflineFallbackOnStyleError,
  resolveDemoMapStyle,
} from "../../shared/live-open-basemap.js";
import { attachMapErrorStatus } from "../../shared/map-error-status.js";
import { type MapCameraSnapshot, bindViewportQuery, readCamera } from "../../shared/viewport-query.js";
import {
  OAHU_HEX_CELLS,
  SHOWCASE_EXTENT_END,
  SHOWCASE_EXTENT_START,
  buildOahuH3GeoJson,
  parseOahuBuoyCsv,
} from "./showcase-data.js";
import { bindShowcaseWidgets } from "./showcase-widgets.js";

interface PlatformShowcaseState {
  ready: boolean;
  transport: "grpc-web" | "rest";
  branch: "default" | "coastal";
  buoyCount: number;
  viewportQueryCount: number;
  error?: string;
  getCamera?: () => MapCameraSnapshot;
}

declare global {
  interface Window {
    __HONUA_PLATFORM_SHOWCASE__?: PlatformShowcaseState;
  }
}

const OAHU_CENTER: [number, number] = [-157.845, 21.335];
const DAY_MS = 86_400_000;

function patchState(next: Partial<PlatformShowcaseState>): void {
  window.__HONUA_PLATFORM_SHOWCASE__ = {
    ready: false,
    transport: "grpc-web",
    branch: "default",
    buoyCount: 0,
    viewportQueryCount: 0,
    ...(window.__HONUA_PLATFORM_SHOWCASE__ ?? {}),
    ...next,
  };
}

function addShowcaseLayers(map: maplibregl.Map, buoys: GeoJSON.FeatureCollection): void {
  map.addSource("oahu-h3", { type: "geojson", data: buildOahuH3GeoJson("default") });
  map.addLayer({
    id: "oahu-h3-fill",
    type: "fill",
    source: "oahu-h3",
    paint: {
      "fill-color": ["interpolate", ["linear"], ["get", "count"], 20, "#0ea5e9", 38, "#38bdf8", 55, "#f59e0b"],
      "fill-opacity": 0.62,
      "fill-outline-color": "#e0f2fe",
    },
  });
  map.addSource("oahu-buoys", { type: "geojson", data: buoys });
  map.addLayer({
    id: "oahu-buoys-circle",
    type: "circle",
    source: "oahu-buoys",
    paint: {
      "circle-radius": 6,
      "circle-color": "#2dd4bf",
      "circle-stroke-color": "#061522",
      "circle-stroke-width": 1.8,
    },
  });
}

function wireTransportButtons(onChange: (transport: "grpc-web" | "rest") => void): void {
  const grpcBtn = document.getElementById("mode-grpc");
  const restBtn = document.getElementById("mode-rest");
  grpcBtn?.addEventListener("click", () => {
    grpcBtn.setAttribute("aria-pressed", "true");
    restBtn?.setAttribute("aria-pressed", "false");
    onChange("grpc-web");
  });
  restBtn?.addEventListener("click", () => {
    restBtn.setAttribute("aria-pressed", "true");
    grpcBtn?.setAttribute("aria-pressed", "false");
    onChange("rest");
  });
}

function wireCsvBuoyToggle(map: maplibregl.Map): void {
  const csvBtn = document.getElementById("csv-import");
  csvBtn?.addEventListener("click", () => {
    const nextVisible = csvBtn.getAttribute("aria-pressed") !== "true";
    csvBtn.setAttribute("aria-pressed", String(nextVisible));
    if (map.getLayer("oahu-buoys-circle")) {
      map.setLayoutProperty("oahu-buoys-circle", "visibility", nextVisible ? "visible" : "none");
    }
  });
}

function createFixtureVersionClient(): VersionManagementClient {
  const fetchFn: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        versions: [
          { versionName: "main", versionGuid: "{00000000-0000-0000-0000-000000000001}", access: "public" },
          { versionName: "coastal-2026-q4", versionGuid: "{00000000-0000-0000-0000-000000000002}", access: "public" },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  return new VersionManagementClient(new HonuaClient({ baseUrl: "https://demo.honua.io", fetchFn }), {
    serviceId: "oahu-coastal",
  });
}

function wireShowcaseControls(
  map: maplibregl.Map,
  buoyCount: number,
  onBranchChange: (branch: "default" | "coastal") => void,
): void {
  const versionClient = createFixtureVersionClient();
  let transport: "grpc-web" | "rest" = "grpc-web";
  let branch: "default" | "coastal" = "default";
  const updateTelemetry = () => {
    const line = document.getElementById("telemetry-line");
    const metrics = transport === "grpc-web" ? "gRPC-Web · 14 ms · 3.8 KB" : "REST JSON · 38 ms · 16.4 KB";
    const versionLabel = branch === "coastal" ? "coastal-2026-q4" : "main";
    if (line) {
      line.textContent = `${metrics} · ${OAHU_HEX_CELLS.length} H3 cells · ${buoyCount} Geo-CSV buoys · ${versionLabel}`;
    }
    patchState({ transport, branch });
  };
  wireTransportButtons((next) => {
    transport = next;
    updateTelemetry();
  });
  const branchBtn = document.getElementById("branch-toggle");
  branchBtn?.addEventListener("click", () => {
    branch = branch === "default" ? "coastal" : "default";
    const label = branch === "coastal" ? "coastal-2026-q4" : "main";
    branchBtn.textContent = `Branch: ${label}`;
    branchBtn.setAttribute("aria-pressed", String(branch === "coastal"));
    void (map.getSource("oahu-h3") as maplibregl.GeoJSONSource | undefined)?.setData(buildOahuH3GeoJson(branch));
    onBranchChange(branch);
    updateTelemetry();
    void versionClient
      .listVersions()
      .then((res) => {
        branchBtn.dataset.versionCount = String(res.versions?.length ?? 0);
      })
      .catch(() => {});
  });
  wireCsvBuoyToggle(map);
  updateTelemetry();
}

function wireWorkspaceDrawer(): void {
  const drawer = document.getElementById("workspace-drawer");
  const toggleBtn = document.getElementById("toggle-workspace");
  const closeBtn = document.getElementById("close-workspace");
  const setMode = (mode: "open" | "closed") => {
    if (drawer) drawer.hidden = mode !== "open";
    toggleBtn?.setAttribute("aria-expanded", String(mode === "open"));
  };
  toggleBtn?.addEventListener("click", () => setMode(drawer?.hidden ? "open" : "closed"));
  closeBtn?.addEventListener("click", () => setMode("closed"));
}

function mountShowcasePlayback(map: maplibregl.Map): void {
  const playback = createTemporalPlayback({
    layer: { map, layerIds: ["oahu-h3-fill"] },
    timeField: "time",
    extent: [SHOWCASE_EXTENT_START, SHOWCASE_EXTENT_END],
    windowMs: 14 * DAY_MS,
    stepMs: 2 * DAY_MS,
    frameIntervalMs: 700,
    loop: true,
  });
  const slider = document.getElementById("platform-time-slider") as HonuaTimeSliderElement | null;
  if (slider) slider.playback = playback;
}

async function main(): Promise<void> {
  const map = new maplibregl.Map({
    container: "map",
    style: resolveDemoMapStyle({ theme: "dark", fallbackBackground: "#071725" }),
    center: OAHU_CENTER,
    zoom: 11.4,
    canvasContextAttributes: { preserveDrawingBuffer: true },
    attributionControl: false,
  });
  mountHonuaMapControls(map, {
    container: map.getContainer(),
    attribution: `${OPEN_DATA_ATTRIBUTION.openFreeMap} · Hawaii Statewide GIS`,
    initialCenter: OAHU_CENTER,
    initialZoom: 11.4,
    theme: "dark",
    onMapError: (targetMap) => attachMapErrorStatus(targetMap),
  });
  const buoys = parseOahuBuoyCsv();
  const reapply = () => {
    if (!map.getSource("oahu-h3")) addShowcaseLayers(map, buoys);
  };
  installOfflineFallbackOnStyleError(map, "dark", reapply);
  const widgets = bindShowcaseWidgets(map, reapply);
  const viewport = bindViewportQuery(map, {
    debounceMs: 220,
    onViewport: () => {
      widgets.refreshStaticUrl();
      patchState({ viewportQueryCount: viewport.queryCount() });
    },
  });
  await map.once("load");
  reapply();
  wireWorkspaceDrawer();
  widgets.syncBranchData("default");
  widgets.refreshStaticUrl();
  wireShowcaseControls(map, buoys.features.length, (branch) => widgets.syncBranchData(branch));
  mountShowcasePlayback(map);
  patchState({ ready: true, buoyCount: buoys.features.length, getCamera: () => readCamera(map) });
}

void main().catch((error: unknown) => {
  patchState({ ready: true, error: error instanceof Error ? error.message : String(error) });
});
