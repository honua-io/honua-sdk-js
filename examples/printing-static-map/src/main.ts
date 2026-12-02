import "maplibre-gl/dist/maplibre-gl.css";
import "../../shared/maplibre-vite-worker.js";
import "@honua/app-platform/web-components";
import type { HonuaExportAdapter, HonuaPrintExportElement } from "@honua/app-platform/web-components";
import { HonuaClient, PrintingClient, StaticMapClient } from "@honua/sdk-js/honua";
import * as maplibregl from "maplibre-gl";
import { captureMapPngBytes, mountHonuaMapControls } from "../../shared/honua-controls.js";
import {
  OPEN_DATA_ATTRIBUTION,
  installOfflineFallbackOnStyleError,
  resolveDemoMapStyle,
} from "../../shared/live-open-basemap.js";
import { attachMapErrorStatus } from "../../shared/map-error-status.js";
import { type MapCameraSnapshot, bindViewportQuery, readCamera } from "../../shared/viewport-query.js";

interface PrintDemoState {
  ready: boolean;
  lastExportUrl?: string;
  staticUrl?: string;
  viewportQueryCount: number;
  getCamera?: () => MapCameraSnapshot;
}

declare global {
  interface Window {
    __HONUA_PRINT_DEMO__?: PrintDemoState;
  }
}

const CENTER: [number, number] = [-157.858, 21.307];

function createFixturePrintClient(): PrintingClient {
  const client = new HonuaClient({
    baseUrl: "https://demo.honua.io",
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          results: [
            {
              paramName: "Output_File",
              dataType: "GPDataFile",
              value: { url: "https://demo.honua.io/outputs/honolulu-sheet.pdf" },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
  });
  return new PrintingClient(client);
}

function createSnapshotAdapter(map: maplibregl.Map): HonuaExportAdapter {
  return {
    id: "honua-print-studio",
    describeCapabilities: () => ({
      adapterId: "honua-print-studio",
      kinds: ["print", "snapshot", "state"],
      cancellable: false,
    }),
    snapshot: async () => ({
      filename: "honolulu-map-snapshot.png",
      mediaType: "image/png",
      bytes: await captureMapPngBytes(map),
    }),
    exportState: async () => {
      const c = map.getCenter();
      return {
        filename: "honolulu-print-state.json",
        mediaType: "application/json",
        bytes: new TextEncoder().encode(JSON.stringify({ center: [c.lng, c.lat], zoom: map.getZoom() }, null, 2)),
      };
    },
  };
}

function syncStaticUrl(map: maplibregl.Map, staticClient: StaticMapClient): string {
  const c = map.getCenter();
  const dpi = Number((document.getElementById("dpi-select") as HTMLSelectElement | null)?.value ?? "150");
  const url = staticClient.buildUrl({
    serviceId: "honolulu-harbor",
    center: [Number(c.lng.toFixed(4)), Number(c.lat.toFixed(4))],
    zoom: Math.round(map.getZoom()),
    width: 1024,
    height: 768,
    dpi,
    format: "png",
  });
  const el = document.getElementById("static-url");
  if (el) el.textContent = url;
  return url;
}

async function runPrintExport(
  map: maplibregl.Map,
  printingClient: PrintingClient,
  controls: { readonly format: string; readonly layout: string; readonly dpi: number },
): Promise<void> {
  const out = document.getElementById("print-result");
  try {
    const b = map.getBounds();
    const res = await printingClient.exportMap({
      format: controls.format as "PDF" | "PNG32" | "JPG",
      layoutTemplate: controls.layout,
      map: {
        mapOptions: { extent: { xmin: b.getWest(), ymin: b.getSouth(), xmax: b.getEast(), ymax: b.getNorth() } },
        exportOptions: { dpi: controls.dpi, outputSize: [1024, 768] },
      },
    });
    const exportUrl =
      res.mode === "sync-url"
        ? res.url
        : res.mode === "async"
          ? (res.url ?? "output.pdf")
          : (res.filename ?? "output.pdf");
    if (out) out.textContent = `Exported ${controls.format} (${controls.layout}): ${exportUrl}`;
    window.__HONUA_PRINT_DEMO__ = {
      ...(window.__HONUA_PRINT_DEMO__ ?? { ready: true, viewportQueryCount: 0 }),
      lastExportUrl: exportUrl,
    };
  } catch (error: unknown) {
    if (out) out.textContent = `Export failed: ${error instanceof Error ? error.message : String(error)}`;
  }
}

function wirePrintActions(map: maplibregl.Map, staticClient: StaticMapClient, printingClient: PrintingClient): void {
  const layoutSelect = document.getElementById("layout-select") as HTMLSelectElement;
  const formatSelect = document.getElementById("format-select") as HTMLSelectElement;
  const dpiSelect = document.getElementById("dpi-select") as HTMLSelectElement;
  const updateFrame = () => {
    const frame = document.getElementById("paper-frame");
    const label = document.getElementById("frame-label");
    if (frame) frame.dataset.layout = layoutSelect.value;
    if (label) label.textContent = `${layoutSelect.value.replace("_", " ")} · ${dpiSelect.value} DPI`;
    syncStaticUrl(map, staticClient);
  };
  layoutSelect.addEventListener("change", updateFrame);
  dpiSelect.addEventListener("change", updateFrame);
  document.getElementById("run-print")?.addEventListener("click", () => {
    void runPrintExport(map, printingClient, {
      format: formatSelect.value,
      layout: layoutSelect.value,
      dpi: Number(dpiSelect.value),
    });
  });
}

async function main(): Promise<void> {
  const map = new maplibregl.Map({
    container: "map",
    style: resolveDemoMapStyle({ theme: "positron", fallbackBackground: "#071725" }),
    center: CENTER,
    zoom: 12.6,
    canvasContextAttributes: { preserveDrawingBuffer: true },
    attributionControl: false,
  });
  installOfflineFallbackOnStyleError(map, "light");
  mountHonuaMapControls(map, {
    container: map.getContainer(),
    attribution: `${OPEN_DATA_ATTRIBUTION.openFreeMap} · Honua Printing Studio`,
    initialCenter: CENTER,
    initialZoom: 12.6,
    theme: "light",
    onMapError: (targetMap) => attachMapErrorStatus(targetMap),
  });
  const staticClient = new StaticMapClient({ baseUrl: "https://demo.honua.io" });
  const widget = document.getElementById("print-widget") as HonuaPrintExportElement | null;
  if (widget) widget.exportAdapter = createSnapshotAdapter(map);
  const viewport = bindViewportQuery(map, {
    debounceMs: 200,
    onViewport: () => {
      const staticUrl = syncStaticUrl(map, staticClient);
      window.__HONUA_PRINT_DEMO__ = {
        ...(window.__HONUA_PRINT_DEMO__ ?? { ready: true, viewportQueryCount: 0 }),
        staticUrl,
        viewportQueryCount: viewport.queryCount(),
      };
    },
  });
  wirePrintActions(map, staticClient, createFixturePrintClient());
  await map.once("load");
  const staticUrl = syncStaticUrl(map, staticClient);
  window.__HONUA_PRINT_DEMO__ = {
    ...(window.__HONUA_PRINT_DEMO__ ?? { ready: true, viewportQueryCount: 0 }),
    ready: true,
    staticUrl,
    getCamera: () => readCamera(map),
  };
}

void main().catch((error: unknown) => {
  window.__HONUA_PRINT_DEMO__ = {
    ...(window.__HONUA_PRINT_DEMO__ ?? { ready: true, viewportQueryCount: 0 }),
    ready: true,
  };
  console.error("Printing studio demo failed:", error);
});
