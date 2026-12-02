import { mountSampleOnlineBasemap } from "./online-basemap.js";
import { STARTER_SOURCE_ID, observeRenderedFeatures } from "./rendered-features.js";
import "./maplibre-worker.js";
import "maplibre-gl/dist/maplibre-gl.css";

import { createHonua } from "@honua/sdk-js";
import type { ConnectProtocolHint } from "@honua/sdk-js";
import { maplibreRenderer } from "@honua/sdk-js/runtime";
import * as maplibregl from "maplibre-gl";

import { fitMapToData } from "./fit-to-data.js";
import { FIXTURE_LAYER_PATH } from "./fixture-endpoint.js";
import "./styles.css";

function graticuleLine(coordinates: [number, number][]) {
  return { type: "Feature" as const, properties: {}, geometry: { type: "LineString" as const, coordinates } };
}

/** Offline basemap: graticule lines keep spatial orientation with zero third-party tiles. */
function buildStarterBasemapStyle(): maplibregl.StyleSpecification {
  const features = [];
  for (let lon = -160; lon <= -154; lon += 0.25)
    features.push(
      graticuleLine([
        [lon, 18.5],
        [lon, 22.5],
      ]),
    );
  for (let lat = 18.5; lat <= 22.5; lat += 0.25)
    features.push(
      graticuleLine([
        [-160, lat],
        [-154, lat],
      ]),
    );
  return {
    version: 8,
    sources: { "starter-grid": { type: "geojson", data: { type: "FeatureCollection", features } } },
    layers: [
      { id: "background", type: "background", paint: { "background-color": "#0e1a17" } },
      {
        id: "starter-grid-line",
        type: "line",
        source: "starter-grid",
        paint: { "line-color": "#26423a", "line-width": 1 },
      },
    ],
  };
}

const BASEMAP_STYLE = buildStarterBasemapStyle();

/* Self-contained template helper: scaffolded apps run outside this monorepo. */
function attachStarterMapBehavior(
  map: maplibregl.Map,
  refresh: (signal: AbortSignal) => Promise<void>,
  onError: (message: string) => void,
): () => void {
  const nav = new maplibregl.NavigationControl({ showCompass: false });
  const scale = new maplibregl.ScaleControl({ maxWidth: 100, unit: "metric" });
  map.addControl(nav, "top-right");
  map.addControl(scale, "bottom-left");

  let timer: ReturnType<typeof setTimeout> | undefined;
  let active: AbortController | undefined;
  const onMoveEnd = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      active?.abort();
      const controller = new AbortController();
      active = controller;
      void refresh(controller.signal).catch((error: unknown) => {
        if (controller.signal.aborted) return;
        onError(error instanceof Error ? error.message : String(error));
      });
    }, 200);
  };
  const onMapError = (event: { readonly error?: unknown }) => {
    onError(event.error instanceof Error ? event.error.message : "Map rendering error");
  };
  map.on("moveend", onMoveEnd);
  map.on("error", onMapError);
  return () => {
    map.off("moveend", onMoveEnd);
    map.off("error", onMapError);
    if (timer !== undefined) clearTimeout(timer);
    active?.abort();
    if (map.hasControl(nav)) map.removeControl(nav);
    if (map.hasControl(scale)) map.removeControl(scale);
  };
}

const MAP_OPTIONS = { center: [-157.873, 21.2985], zoom: 11.4, attributionControl: { compact: true } };

/** Bounded row budget. Honua never mounts a truncated result silently. */
const MAX_FEATURES = 250;

const configuredEndpoint = import.meta.env.VITE_HONUA_ENDPOINT?.trim();
const configuredProtocol = import.meta.env.VITE_HONUA_PROTOCOL?.trim();

const endpoint =
  configuredEndpoint && configuredEndpoint.length > 0
    ? configuredEndpoint
    : new URL(FIXTURE_LAYER_PATH, window.location.origin).toString();
const protocol = (
  configuredProtocol && configuredProtocol.length > 0 ? configuredProtocol : "geoservices-feature-service"
) as ConnectProtocolHint;
const dataLane = configuredEndpoint && configuredEndpoint.length > 0 ? "Live endpoint" : "Committed fixture";

function element(id: string): HTMLElement {
  const found = document.getElementById(id);
  if (!found) throw new Error(`Missing #${id} element`);
  return found;
}

function fact(name: string, value: string): void {
  element(`fact-${name}`).textContent = value;
}

function stage(name: string, state: "running" | "done" | "failed", detail: string): void {
  const item = document.querySelector<HTMLElement>(`[data-stage="${name}"]`);
  if (!item) return;
  item.dataset["state"] = state;
  const label = item.querySelector<HTMLElement>(".stage-state");
  if (label) label.textContent = detail;
}

async function run(): Promise<void> {
  fact("mode", dataLane);
  fact("endpoint", endpoint);

  const honua = createHonua();
  try {
    stage("connect", "running", "connecting");
    const connection = await honua.connect(
      { url: endpoint, protocol },
      { authorizationScopeFingerprint: "anonymous-public" },
    );
    stage("connect", "done", "connected");

    stage("inspect", "running", "discovering");
    const inspection = await connection.inspect();
    const sourceId = inspection.defaultSourceId ?? inspection.sources[0]?.descriptor.id;
    if (!sourceId) throw new Error("The endpoint advertised no queryable source.");
    fact("protocol", inspection.protocol);
    fact("source", sourceId);
    stage("inspect", "done", `${inspection.sources.length} source(s)`);

    stage("explain", "running", "planning");
    const plan = await connection.explain(
      {
        includeGeometry: true,
        pagination: { limit: MAX_FEATURES },
        ...(inspection.protocol === "geoservices-feature-service" ? { crs: 4326 } : {}),
      },
      { sourceId },
    );
    stage("explain", "done", "plan accepted");

    stage("query", "running", "executing");
    const result = await connection.query(plan);
    fact("features", `${result.features.length}${result.exceededTransferLimit ? " (truncated)" : ""}`);
    stage("query", "done", `${result.features.length} feature(s)`);

    stage("mount", "running", "rendering");
    // A selector or element target makes the SDK own the map's lifecycle; pass
    // an existing `maplibregl.Map` instead to keep ownership in the app.
    const mounted = await connection.mount(element("map"), {
      renderer: maplibreRenderer(maplibregl),
      query: plan,
      sourceId,
      style: BASEMAP_STYLE,
      rendererOptions: { mapOptions: MAP_OPTIONS, sourceId: STARTER_SOURCE_ID },
    });
    await mounted.ready;
    const rawMap = mounted.raw("maplibre");
    if (!rawMap) throw new Error("The mounted map is unavailable.");
    // The fixture lane keeps its fixed view; a live endpoint can be anywhere.
    if (configuredEndpoint) fitMapToData(rawMap as maplibregl.Map, result.features);
    const stopObserving = observeRenderedFeatures(rawMap as maplibregl.Map);
    const detachMapBehavior = attachStarterMapBehavior(
      rawMap as maplibregl.Map,
      (signal) => mounted.refresh({ signal }),
      (message) => {
        element("status").textContent = `Map degraded: ${message}`;
      },
    );
    const disposeBasemap =
      configuredEndpoint && rawMap
        ? mountSampleOnlineBasemap(rawMap as maplibregl.Map, {
            styleUrl: import.meta.env.VITE_HONUA_BASEMAP_STYLE?.trim() || undefined,
          })
        : () => {};
    window.addEventListener(
      "pagehide",
      () => {
        detachMapBehavior();
        stopObserving();
        disposeBasemap();
        void honua.dispose();
      },
      { once: true },
    );
    stage("mount", "done", "mounted");
    element("status").textContent = "The accepted plan is mounted. Every stage above ran through the public SDK API.";
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    element("status").textContent = `The workflow stopped: ${message}`;
    for (const item of document.querySelectorAll<HTMLElement>("[data-stage]")) {
      if (item.dataset["state"] === "running") stage(item.dataset["stage"] ?? "", "failed", "failed");
    }
    await honua.dispose();
  }
}

void run();
