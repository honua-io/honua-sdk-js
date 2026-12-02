import "maplibre-gl/dist/maplibre-gl.css";
import "../../shared/maplibre-vite-worker.js";
import "@honua/app-platform/web-components";

import type { HonuaLayerListElement } from "@honua/app-platform/web-components";
import { type PmtilesArchiveDescription, type PmtilesModuleLike, describePmtilesArchive } from "@honua/sdk-js/contract";
import { HonuaClient } from "@honua/sdk-js/honua";
import {
  HONUA_MAP_DOCUMENT_FORMAT_V1,
  type HonuaMapDocument,
  isPmtilesProtocolRegistered,
  loadMapDocument,
} from "@honua/sdk-js/runtime";
import * as maplibregl from "maplibre-gl";
import { PMTiles } from "pmtiles";

import { bindLayerListToMap, mountHonuaMapControls } from "../../shared/honua-controls.js";
import { attachMapErrorStatus } from "../../shared/map-error-status.js";
import { createOfflineBasemapStyle } from "../../shared/offline-basemap.js";
import { mountSampleOnlineBasemap } from "../../shared/online-basemap.js";
import { type MapCameraSnapshot, bindViewportQuery, readCamera } from "../../shared/viewport-query.js";
import "./styles.css";

interface PmtilesStaticRuntime {
  readonly ready: boolean;
  readonly protocolRegistered: boolean;
  readonly hasSource: boolean;
  readonly archive: PmtilesArchiveDescription | undefined;
  readonly viewportQueryCount: number;
  getCamera(): MapCameraSnapshot;
}

declare global {
  interface Window {
    __HONUA_PMTILES_STATIC_DEMO__?: PmtilesStaticRuntime;
  }
}

const INITIAL_CENTER: [number, number] = [-122.42, 37.78];
const INITIAL_ZOOM = 9.5;
const archiveUrl = new URL("basemap.pmtiles", window.location.href).toString();
const pmtilesUrl = `pmtiles://${archiveUrl}`;

const state: {
  ready: boolean;
  archive: PmtilesArchiveDescription | undefined;
} = { ready: false, archive: undefined };

function text(id: string, value: string): void {
  const el = document.getElementById(id);
  if (el) el.textContent = value;
}

function renderMetadataRows(info: PmtilesArchiveDescription): void {
  const [west, south, east, north] = info.bounds;
  const dl = document.getElementById("archive-metadata");
  if (!dl) return;
  dl.replaceChildren();
  const rows: Array<[string, string]> = [
    ["Bounds W/S", `${west.toFixed(2)}, ${south.toFixed(2)}`],
    ["Bounds E/N", `${east.toFixed(2)}, ${north.toFixed(2)}`],
    ["Center", `${info.center[0].toFixed(2)}, ${info.center[1].toFixed(2)} @ z${info.center[2]}`],
    ["Attribution", info.attribution ?? "—"],
  ];
  for (const [term, value] of rows) {
    const dt = document.createElement("dt");
    dt.textContent = term;
    const dd = document.createElement("dd");
    dd.textContent = value;
    dl.append(dt, dd);
  }
}

function renderLayerChips(info: PmtilesArchiveDescription): void {
  const layers = document.getElementById("vector-layers");
  if (!layers) return;
  layers.replaceChildren();
  const labels =
    info.vectorLayers.length === 0 ? ["raster archive (z0–z6 tiles)"] : info.vectorLayers.map((layer) => layer.id);
  for (const label of labels) {
    const chip = document.createElement("span");
    chip.className = "chip";
    chip.textContent = label;
    layers.append(chip);
  }
}

function renderArchive(info: PmtilesArchiveDescription): void {
  text("archive-name", String(info.metadata.name ?? "PMTiles archive"));
  text("tilekind-state", info.tileKind.toUpperCase());
  text("zoom-state", `z${info.minZoom}–z${info.maxZoom}`);
  renderMetadataRows(info);
  renderLayerChips(info);
}

function buildPackage(): HonuaMapDocument {
  const baseStyle = createOfflineBasemapStyle({ theme: "dark" });
  const mapSpec = {
    version: 8,
    sources: baseStyle.sources,
    layers: [
      ...baseStyle.layers,
      { id: "basemap-raster", type: "raster", source: "basemap", paint: { "raster-opacity": 0.35 } },
    ],
  } as unknown as HonuaMapDocument["mapSpec"];
  return {
    format: HONUA_MAP_DOCUMENT_FORMAT_V1,
    mapPackageId: "pmtiles-static",
    sourceBindings: [
      {
        sourceId: "basemap",
        protocol: "pmtiles",
        locator: { url: pmtilesUrl, sourceType: "raster" },
        attribution: "Honua PMTiles sample",
      },
    ],
    mapSpec,
    initialView: { center: INITIAL_CENTER, zoom: INITIAL_ZOOM },
  };
}

function mountLayerListControl(map: maplibregl.Map): void {
  const host = document.querySelector<HTMLElement>(".inspector-panel");
  if (!host) return;
  const list = document.createElement("honua-layer-list") as HonuaLayerListElement;
  list.setAttribute("label", "Map layers");
  bindLayerListToMap(list, map, [
    { id: "basemap-raster", title: "PMTiles Archive (z0–z6)", visible: true },
    { id: "honua-offline-land-fill", title: "Cartographic Landmass", visible: true },
    { id: "honua-offline-corridors-line", title: "Regional Corridors", visible: true },
  ]);
  host.append(list);
}

function publishRuntime(
  runtime: Awaited<ReturnType<typeof loadMapDocument>>,
  map: maplibregl.Map,
  viewport: ReturnType<typeof bindViewportQuery>,
): void {
  state.ready = true;
  window.__HONUA_PMTILES_STATIC_DEMO__ = {
    get ready() {
      return state.ready;
    },
    get protocolRegistered() {
      return isPmtilesProtocolRegistered();
    },
    get hasSource() {
      return runtime.honuaMap.hasSource("basemap");
    },
    get archive() {
      return state.archive;
    },
    get viewportQueryCount() {
      return viewport.queryCount();
    },
    getCamera: () => readCamera(map),
  };
}

async function loadArchiveMetadata(): Promise<void> {
  try {
    state.archive = await describePmtilesArchive(archiveUrl, { PMTiles: PMTiles as unknown as PmtilesModuleLike });
    renderArchive(state.archive);
  } catch (error) {
    text("archive-name", `describe() failed: ${(error as Error).message}`);
  }
}

async function main(): Promise<void> {
  const map = new maplibregl.Map({
    container: "map",
    style: createOfflineBasemapStyle({ theme: "dark" }),
    center: INITIAL_CENTER,
    zoom: INITIAL_ZOOM,
    attributionControl: false,
  });
  mountHonuaMapControls(map, {
    container: map.getContainer(),
    attribution: "OpenFreeMap © OpenMapTiles · OpenStreetMap · Honua PMTiles",
    initialCenter: INITIAL_CENTER,
    initialZoom: INITIAL_ZOOM,
    theme: "dark",
    onMapError: (targetMap) => attachMapErrorStatus(targetMap),
  });
  const viewport = bindViewportQuery(map, {
    debounceMs: 200,
    onViewport: ({ zoom }) => text("endpoint-state", `z${zoom.toFixed(1)} · ${archiveUrl}`),
  });
  const client = new HonuaClient({ baseUrl: window.location.origin });
  await new Promise<void>((resolve) => map.on("load", () => resolve()));
  const runtime = await loadMapDocument(buildPackage(), map, { client, skipCompatibilityCheck: true });
  const isOffline = new URLSearchParams(window.location.search).get("offline") === "1";
  if (!isOffline) {
    document.documentElement.dataset.theme = "dark";
    mountSampleOnlineBasemap(map);
  }
  mountLayerListControl(map);
  text("protocol-state", isPmtilesProtocolRegistered() ? "pmtiles:// registered" : "not registered");
  text("source-state", runtime.honuaMap.hasSource("basemap") ? "basemap ready" : "missing");
  text("endpoint-state", `Serving ${archiveUrl}`);
  await loadArchiveMetadata();
  publishRuntime(runtime, map, viewport);
}

void main();
