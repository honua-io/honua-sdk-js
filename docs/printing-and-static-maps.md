---
type: guide
title: "Printing and Static Maps"
description: "Export print layouts with PrintingClient and <honua-print>, and build or download bounded static map snapshots with StaticMapClient."
resource: "https://www.npmjs.com/package/@honua/sdk-js"
---
# Printing and Static Maps

> **Native application path:** [gRPC for live data and edits; PMTiles, GeoParquet and COG through the CDN](native-data-paths.md). Use `PrintingClient` for layout-driven PDF/image export jobs and `StaticMapClient` for deterministic server-rendered map thumbnails.

`@honua/sdk-js/honua` ships two zero-UI clients for server-rendered map output:

- **`PrintingClient`** — wraps Honua Server's `Utilities/PrintingTools/GPServer` service for layout template discovery, synchronous/asynchronous `exportMap()` runs, and bounded output downloads.
- **`StaticMapClient`** — builds validated static map image URLs (`buildUrl` / `buildStaticMapUrl`) and downloads bounded PNG, JPEG, or WebP snapshots (`fetchImage`).

Browser applications using `@honua/app-platform/web-components` can also mount `<honua-print>` or adapt `PrintingClient` into `<honua-print-export>`.

## Discover layout templates and export a map

`PrintingClient` accepts either a `HonuaClient` instance (sharing auth, retries, and request interceptors) or `HonuaClientOptions`.

```ts doc-test=compile
import { HonuaClient, PrintingClient } from "@honua/sdk-js/honua";

const client = new HonuaClient({ baseUrl: "https://honua.example.com" });
const printing = new PrintingClient(client, { maxResponseBytes: 32 * 1024 * 1024 });

const templates = await printing.listTemplates();
const layoutTemplate = templates[0]?.layoutTemplate ?? "MAP_ONLY";

const result = await printing.exportMap({
  format: "PDF",
  layoutTemplate,
  mode: "sync",
  map: {
    mapOptions: {
      extent: {
        xmin: -158.05,
        ymin: 21.22,
        xmax: -157.72,
        ymax: 21.42,
        spatialReference: { wkid: 4326 },
      },
    },
    exportOptions: {
      dpi: 150,
      outputSize: [1200, 800],
    },
    layoutOptions: {
      titleText: "Honolulu Parcel Overview",
      showLegend: true,
    },
  },
});

if (result.mode === "sync-url") {
  console.log(result.url, result.format);
}
```

### Asynchronous print jobs and raw byte downloads

For high-DPI or multi-layer layouts, run `mode: "async"` with a bounded poll budget or request `responseMode: "bytes"` to stream the rendered PDF/PNG directly with hard byte-ceiling enforcement.

```ts doc-test=compile
import { HonuaClient, PrintingClient } from "@honua/sdk-js/honua";

const client = new HonuaClient({ baseUrl: "https://honua.example.com" });
const printing = new PrintingClient(client);

const asyncResult = await printing.exportMap({
  mode: "async",
  format: "PNG32",
  layoutTemplate: "A4_Landscape",
  poll: {
    pollIntervalMs: 1_000,
    maxWaitMs: 120_000,
    onProgress: (status) => console.log(status.jobId, status.jobStatus),
  },
  map: {
    mapOptions: {
      extent: { xmin: -157.95, ymin: 21.25, xmax: -157.78, ymax: 21.38 },
    },
  },
});

if (asyncResult.mode === "async" && asyncResult.url) {
  const output = await printing.downloadOutput(asyncResult.url);
  console.log(output.contentType, output.bytes.byteLength);
}
```

## Mount `<honua-print>` in a browser app

`<honua-print>` from `@honua/app-platform/web-components` provides template selection, format/DPI controls, progress announcements, and `honua-print-complete` / `honua-print-error` events. You can also bridge `PrintingClient` into `<honua-print-export>` with `createPrintingExportAdapter`.

```ts doc-test=skip reason="requires browser custom-element host and @honua/app-platform"
import { HonuaClient, PrintingClient } from "@honua/sdk-js/honua";
import {
  createPrintingExportAdapter,
  defineHonuaPrintElement,
  type HonuaPrintElement,
} from "@honua/app-platform/web-components";

defineHonuaPrintElement();

const printing = new PrintingClient(new HonuaClient({ baseUrl: "https://honua.example.com" }));
const printPanel = document.querySelector("honua-print") as HonuaPrintElement;
printPanel.printingClient = printing;
const buildMapDefinition = () => ({
  mapOptions: {
    extent: { xmin: -157.95, ymin: 21.25, xmax: -157.78, ymax: 21.38 },
  },
  layoutOptions: { titleText: "Operations Brief", showLegend: true },
});
printPanel.mapDefinitionProvider = buildMapDefinition;

await printPanel.loadTemplates();

// Optional: attach the same PrintingClient to <honua-print-export>
const adapter = createPrintingExportAdapter({
  client: printing,
  mapDefinition: () => buildMapDefinition(),
});
console.log(adapter.id);
```

## Static map URLs and bounded image fetches

Use `StaticMapClient` (or pure `buildStaticMapUrl`) when you need lightweight raster previews, thumbnails, report embeds, or markers/paths without spinning up an interactive map canvas.

```ts doc-test=compile
import { HonuaClient, StaticMapClient, buildStaticMapUrl } from "@honua/sdk-js/honua";

const previewUrl = buildStaticMapUrl("https://honua.example.com", {
  serviceId: "parcels",
  center: [-157.8583, 21.3069],
  zoom: 13,
  width: 640,
  height: 400,
  format: "png",
  markers: [{ lon: -157.8583, lat: 21.3069, color: "#0f766e" }],
});

const client = new HonuaClient({ baseUrl: "https://honua.example.com" });
const staticMap = new StaticMapClient({
  baseUrl: "https://honua.example.com",
  client,
  maxResponseBytes: 8 * 1024 * 1024,
});

const snapshot = await staticMap.fetchImage({
  serviceId: "parcels",
  bbox: [-157.95, 21.25, -157.78, 21.38],
  width: 800,
  height: 600,
  format: "webp",
  dpi: 144,
  layers: [0, 1],
});

console.log(previewUrl, snapshot.contentType, snapshot.bytes.byteLength);
```

`StaticMapClient` validates dimensions (`<= 4096`), DPI (`<= 300`), zoom (`0–22`), and response byte ceilings (`maxResponseBytes`, defaulting to 16 MiB) before returning `bytes`.
