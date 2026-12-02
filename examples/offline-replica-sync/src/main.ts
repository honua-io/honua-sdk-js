import "maplibre-gl/dist/maplibre-gl.css";
import "../../shared/maplibre-vite-worker.js";
import "@honua/app-platform/web-components";
import type { HonuaIndicatorElement, HonuaIndicatorStatistic } from "@honua/app-platform/web-components";
import { createOfflineRegionManifest } from "@honua/sdk-js/offline";
import * as maplibregl from "maplibre-gl";
import { mountHonuaMapControls } from "../../shared/honua-controls.js";
import {
  OPEN_DATA_ATTRIBUTION,
  installOfflineFallbackOnStyleError,
  resolveDemoMapStyle,
} from "../../shared/live-open-basemap.js";
import { attachMapErrorStatus } from "../../shared/map-error-status.js";
import { type MapCameraSnapshot, bindViewportQuery, readCamera } from "../../shared/viewport-query.js";

interface OfflineSyncDemoState {
  ready: boolean;
  offline: boolean;
  downloaded: boolean;
  queuedEdits: number;
  conflictPending: boolean;
  viewportQueryCount: number;
  error?: string;
  getCamera?: () => MapCameraSnapshot;
}

declare global {
  interface Window {
    __HONUA_OFFLINE_SYNC_DEMO__?: OfflineSyncDemoState;
  }
}

const CENTER: [number, number] = [-157.858, 21.307];
const AOI_BOUNDS: [number, number, number, number] = [-157.89, 21.28, -157.82, 21.33];

function createQueueStatistic(): {
  readonly statistic: HonuaIndicatorStatistic;
  readonly setCount: (count: number) => void;
} {
  let count = 0;
  const listeners = new Set<() => void>();
  return {
    statistic: {
      status: "ready",
      get artifact() {
        return {
          kind: "aggregate",
          title: "Queued Offline Edits",
          measure: { label: "edits", precision: 0 },
          marks: [{ value: count }],
        };
      },
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    setCount: (next: number) => {
      count = next;
      for (const listener of listeners) listener();
    },
  };
}

const OFFLINE_AOI_DATA: GeoJSON.FeatureCollection = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      properties: { name: "Honolulu Inspection Replica" },
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [AOI_BOUNDS[0], AOI_BOUNDS[1]],
            [AOI_BOUNDS[2], AOI_BOUNDS[1]],
            [AOI_BOUNDS[2], AOI_BOUNDS[3]],
            [AOI_BOUNDS[0], AOI_BOUNDS[3]],
            [AOI_BOUNDS[0], AOI_BOUNDS[1]],
          ],
        ],
      },
    },
  ],
};

const HYDRANT_DATA: GeoJSON.FeatureCollection = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      properties: { id: "H-101", state: "synced" },
      geometry: { type: "Point", coordinates: [-157.862, 21.312] },
    },
    {
      type: "Feature",
      properties: { id: "H-104", state: "conflict" },
      geometry: { type: "Point", coordinates: [-157.854, 21.304] },
    },
    {
      type: "Feature",
      properties: { id: "H-108", state: "synced" },
      geometry: { type: "Point", coordinates: [-157.842, 21.298] },
    },
  ],
};

function addOfflineLayers(map: maplibregl.Map): void {
  if (map.getSource("offline-aoi")) return;
  map.addSource("offline-aoi", { type: "geojson", data: OFFLINE_AOI_DATA });
  map.addLayer({
    id: "offline-aoi-fill",
    type: "fill",
    source: "offline-aoi",
    paint: { "fill-color": "#38bdf8", "fill-opacity": 0.12 },
  });
  map.addLayer({
    id: "offline-aoi-line",
    type: "line",
    source: "offline-aoi",
    paint: { "line-color": "#38bdf8", "line-width": 2, "line-dasharray": [3, 2] },
  });
  map.addSource("hydrants", { type: "geojson", data: HYDRANT_DATA });
  map.addLayer({
    id: "hydrants-circle",
    type: "circle",
    source: "hydrants",
    paint: {
      "circle-radius": 7,
      "circle-color": ["match", ["get", "state"], "conflict", "#f59e0b", "#22c55e"],
      "circle-stroke-color": "#061522",
      "circle-stroke-width": 2,
    },
  });
}

function wireConflictButtons(onResolve: (choice: string) => void): void {
  document.getElementById("resolve-local")?.addEventListener("click", () => onResolve("Keep Local"));
  document.getElementById("resolve-server")?.addEventListener("click", () => onResolve("Accept Server"));
}

interface SyncSnapshot {
  offline: boolean;
  downloaded: boolean;
  assetCount: number;
  queuedEdits: number;
  conflictPending: boolean;
}

function renderSyncState(state: SyncSnapshot, setCount: (count: number) => void, extra?: string): void {
  const line = document.getElementById("sync-status");
  const noun = state.assetCount === 1 ? "asset" : "assets";
  const replicaLabel = state.downloaded ? `Replica cached (${state.assetCount} ${noun})` : "Replica not downloaded";
  if (line)
    line.textContent = `${state.offline ? "Offline" : "Online"} · ${state.queuedEdits} queued edits · ${replicaLabel}${extra ? ` · ${extra}` : ""}`;
  const conflictBox = document.getElementById("conflict-box");
  if (conflictBox) conflictBox.hidden = !state.conflictPending;
  setCount(state.queuedEdits);
  patchOfflineDemo(state);
}

function patchOfflineDemo(patch: Partial<OfflineSyncDemoState>): void {
  window.__HONUA_OFFLINE_SYNC_DEMO__ = {
    ready: true,
    offline: false,
    downloaded: false,
    queuedEdits: 0,
    conflictPending: false,
    viewportQueryCount: 0,
    ...(window.__HONUA_OFFLINE_SYNC_DEMO__ ?? {}),
    ...patch,
  };
}

async function buildHonoluluManifest(): Promise<{ readonly id: string; readonly resources: readonly unknown[] }> {
  return createOfflineRegionManifest({
    name: "Honolulu Field Inspection Replica",
    sourceId: "honolulu-hydrants",
    endpoint: "https://demo.honua.io/ogc/collections/hydrants",
    authorizationScopeFingerprint: "public-field-inspector",
    bounds: { minX: AOI_BOUNDS[0], minY: AOI_BOUNDS[1], maxX: AOI_BOUNDS[2], maxY: AOI_BOUNDS[3], crs: "EPSG:4326" },
    minZoom: 11,
    maxZoom: 14,
    sourceVersion: "2026.11",
    schemaVersion: "1.0",
    planVersion: "1.0",
    observation: { state: "cached", observedAt: "2026-11-15T12:00:00Z" },
    resources: [
      {
        id: "hydrants-geojson",
        kind: "features",
        byteLength: 4096,
        integrity: "sha256:0000000000000000000000000000000000000000000000000000000000000001",
      },
      {
        id: "honolulu-tiles",
        kind: "tile",
        byteLength: 18432,
        integrity: "sha256:0000000000000000000000000000000000000000000000000000000000000002",
      },
      {
        id: "honolulu-style",
        kind: "asset",
        byteLength: 2048,
        integrity: "sha256:0000000000000000000000000000000000000000000000000000000000000003",
      },
    ],
  });
}

function wireDownloadButton(map: maplibregl.Map, state: SyncSnapshot, update: (extra?: string) => void): void {
  document.getElementById("download-region")?.addEventListener("click", () => {
    void buildHonoluluManifest()
      .then((manifest) => {
        state.downloaded = Boolean(manifest.id);
        state.assetCount = manifest.resources.length;
        if (map.getLayer("offline-aoi-fill")) map.setPaintProperty("offline-aoi-fill", "fill-color", "#22c55e");
        update("AOI downloaded");
      })
      .catch((error: unknown) => {
        update(`Download failed: ${error instanceof Error ? error.message : String(error)}`);
      });
  });
}

function wireSyncWorkflow(map: maplibregl.Map, stat: { readonly setCount: (count: number) => void }): void {
  const state: SyncSnapshot = {
    offline: false,
    downloaded: false,
    assetCount: 0,
    queuedEdits: 0,
    conflictPending: false,
  };
  const update = (extra?: string) => renderSyncState(state, stat.setCount, extra);
  wireDownloadButton(map, state, update);
  const netBtn = document.getElementById("toggle-network");
  netBtn?.addEventListener("click", () => {
    state.offline = !state.offline;
    netBtn.textContent = state.offline ? "Network: Offline" : "Network: Online";
    netBtn.setAttribute("aria-pressed", String(state.offline));
    update();
  });
  document.getElementById("queue-edit")?.addEventListener("click", () => {
    state.queuedEdits += 1;
    update("Edit queued locally");
  });
  document.getElementById("sync-queue")?.addEventListener("click", () => {
    if (state.offline) return update("Reconnect to sync");
    if (state.queuedEdits > 0) {
      state.conflictPending = true;
      update("Conflict requires resolution");
    }
  });
  wireConflictButtons((choice) => {
    state.conflictPending = false;
    state.queuedEdits = 0;
    update(`Resolved (${choice})`);
  });
  update();
}

async function main(): Promise<void> {
  const map = new maplibregl.Map({
    container: "map",
    style: resolveDemoMapStyle({ theme: "dark", fallbackBackground: "#071725" }),
    center: CENTER,
    zoom: 12.4,
    attributionControl: false,
  });
  installOfflineFallbackOnStyleError(map, "dark", () => {
    if (!map.getSource("offline-aoi")) addOfflineLayers(map);
  });
  mountHonuaMapControls(map, {
    container: map.getContainer(),
    attribution: `${OPEN_DATA_ATTRIBUTION.openFreeMap} · Honua Offline Replica`,
    initialCenter: CENTER,
    initialZoom: 12.4,
    theme: "dark",
    onMapError: (targetMap) => attachMapErrorStatus(targetMap),
  });
  const stat = createQueueStatistic();
  const indicator = document.getElementById("queue-indicator") as HonuaIndicatorElement | null;
  if (indicator) indicator.statistic = stat.statistic;
  const viewport = bindViewportQuery(map, {
    debounceMs: 220,
    onViewport: () => patchOfflineDemo({ viewportQueryCount: viewport.queryCount() }),
  });
  await map.once("load");
  addOfflineLayers(map);
  wireSyncWorkflow(map, stat);
  patchOfflineDemo({ ready: true, getCamera: () => readCamera(map) });
}

void main().catch((error: unknown) => {
  patchOfflineDemo({ ready: true, error: error instanceof Error ? error.message : String(error) });
});
