---
type: guide
title: "One-Call Mount and Viewport Re-Querying"
description: "Mount a data source onto MapLibre with honua.mount(), handle map errors, and keep viewport features fresh on pan and zoom."
resource: "https://www.npmjs.com/package/@honua/sdk-js"
---
# One-Call Mount and Viewport Re-Querying

> **Native application path:** [gRPC for live data and edits; PMTiles, GeoParquet and COG through the CDN](native-data-paths.md). See [Data-to-map bridge (`mountSource`)](data-to-map-bridge.md) for lower-level bridge diagnostics and layer customization.

`honua.mount()` from `@honua/sdk-js` connects, discovers, plans, and mounts a Honua layer or cloud-native source onto a MapLibre map in one call, while returning a disposable `MountedMap` handle (`[Symbol.asyncDispose]`).

## Mount a source in one call

```ts doc-test=skip reason="requires a browser MapLibre map instance"
import * as maplibregl from "maplibre-gl";
import { createHonua } from "@honua/sdk-js";
import { maplibreRenderer } from "@honua/sdk-js/runtime";

const map = new maplibregl.Map({
  container: "map",
  style: BASEMAP_STYLE,
  center: [-157.8583, 21.3069],
  zoom: 12,
});
await map.once("load");

await using honua = createHonua({ baseUrl: "https://honua.example.com" });
await using mounted = await honua.mount(map, {
  source: honua.layer("parcels", 0),
  renderer: maplibreRenderer(maplibregl),
  limit: 250,
});

console.log(mounted.status, mounted.diagnostics);
```

## Keep GeoJSON mounts fresh on pan and zoom

When a source materializes as a bounded GeoJSON snapshot (rather than vector tiles or dynamic `queryTiles`), panning outside the initial extent does not automatically fetch new rows unless you re-query on `moveend`.

Use a debounced `moveend` listener paired with an `AbortController` so rapid pan/zoom gestures cancel stale requests, never throw unhandled rejections, and update the existing MapLibre GeoJSON source non-destructively:

```ts doc-test=skip reason="requires a browser MapLibre map instance"
import type * as maplibregl from "maplibre-gl";
import type { Source } from "@honua/sdk-js/contract";

function attachViewportRequery(
  map: maplibregl.Map,
  source: Source,
  mapSourceId: string,
  debounceMs = 200,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let activeController: AbortController | undefined;

  const refresh = async (): Promise<void> => {
    activeController?.abort();
    const controller = new AbortController();
    activeController = controller;

    const bounds = map.getBounds();
    const bbox: [number, number, number, number] = [
      bounds.getWest(),
      bounds.getSouth(),
      bounds.getEast(),
      bounds.getNorth(),
    ];

    try {
      const result = await source.query(
        {
          spatialFilter: { kind: "bbox", bbox },
          pagination: { limit: 500 },
        },
        { signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      const geojsonSource = map.getSource(mapSourceId) as maplibregl.GeoJSONSource | undefined;
      geojsonSource?.setData({
        type: "FeatureCollection",
        features: result.features,
      });
    } catch (error) {
      if (!controller.signal.aborted) {
        console.error("Viewport query failed", error);
      }
    }
  };

  const onMoveEnd = (): void => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      void refresh();
    }, debounceMs);
  };

  map.on("moveend", onMoveEnd);
  return () => {
    map.off("moveend", onMoveEnd);
    if (timer) clearTimeout(timer);
    activeController?.abort();
  };
}
```

## Handle map errors and offline-safe basemaps

Always attach a `map.on("error", ...)` listener so tile or style failures surface to `<honua-map-status>` (or application telemetry) instead of failing silently as a blank canvas:

```ts doc-test=skip reason="requires a browser MapLibre map instance"
map.on("error", (event) => {
  const detail = event.error instanceof Error ? event.error.message : "Map rendering error";
  statusElement.setAttribute("status", "degraded");
  statusElement.setAttribute("message", detail);
});
```

For offline or air-gapped environments, initialize MapLibre with a lightweight inline style (background + graticule/grid layers) so zooming and panning always retain spatial orientation even when remote basemap tiles are unreachable.
