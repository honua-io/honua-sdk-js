---
name: interactive-gis-apps
description: Patterns for live geofenced fleet streams, offline stream.push() replay, spatial screening overlays, and editable parcel inspectors with @honua/sdk and @honua/ui.
status: verified-offline
sdk: "@honua/sdk@1.0.0-alpha.0"
---

# Interactive GIS Apps: Streaming, Geofencing & Editing

Use these verified patterns for real-time fleet dispatch, spatial buffer screening,
and multi-user editable inspectors without raw MapLibre boilerplate or shadow stores.

## 1. Offline/live stream + dual-zone geofencing (`onZoneEnter` / `onZoneExit`)

```ts
import { createHonua } from "@honua/sdk";
import { haversineDistanceMeters } from "@honua/sdk/geometry";
import { createExplorationContext } from "@honua/ui";
import type { Feature, Point, Polygon } from "geojson";

interface Unit { [key: string]: unknown; unitId: string; status: string; inRestrictedZone?: boolean; }

export async function runDispatchStream(
  initialUnits: readonly Feature<Point, Unit>[],
  airportZone: Feature<Polygon, { name: string }>,
  stagingZone: Feature<Polygon, { name: string }>,
  signal: AbortSignal,
): Promise<void> {
  const honua = createHonua();
  const ctx = createExplorationContext({ sourceId: "fleet", features: initialUnits, colorField: "status" });
  const stream = await honua.stream(await honua.open({ id: "fleet", features: initialUnits }), { signal });

  ctx.registerLayer({ id: "airport", label: "Restricted Perimeter", visible: true, kind: "zone", color: "#f2555a", features: [airportZone] });
  ctx.registerLayer({ id: "staging", label: "Port Staging", visible: true, kind: "zone", color: "#38bdf8", features: [stagingZone] });
  stream.on("delta", ({ data }) => { if (data.kind === "upsert" && data.feature) ctx.upsertFeature(data.feature); }, { signal });
  stream.onZoneEnter(airportZone, ({ data }) => {
    ctx.notify({ severity: "critical", title: `Breach · ${data.feature.properties.unitId}`, detail: String(data.zone.properties.name) });
  }, { signal });
  stream.onZoneExit(stagingZone, ({ data }) => {
    ctx.notify({ severity: "info", title: `Departed Staging · ${data.feature.properties.unitId}` });
  }, { signal });

  // Offline replay pushes directly into the same geofence pipeline:
  stream.push({ kind: "upsert", feature: initialUnits[0] });
  console.log("Nearest unit (m):", Math.round(haversineDistanceMeters(initialUnits[0].geometry.coordinates, [-156.45, 20.88] as const)));
  await stream.close();
  ctx.dispose();
  await honua.dispose();
}
```

## 2. Editable inspector with draft preservation & `ctx.upsertFeature()` sync

```ts
import { isHonuaError } from "@honua/sdk";
import type { HonuaSource } from "@honua/sdk";
import type { ExplorationContext } from "@honua/ui";
import type { Feature, Geometry } from "geojson";

export function attachDraftEditor(
  ctx: ExplorationContext,
  layer: HonuaSource<Record<string, unknown>>,
  signal: AbortSignal,
): { commit: (draft: Feature<Geometry, Record<string, unknown>>) => Promise<boolean> } {
  let dirtyId: string | null = null;
  ctx.subscribe((snap) => {
    if (snap.selectedFeatureId && snap.selectedFeatureId !== dirtyId) {
      dirtyId = null; // Load newly selected feature into form only when no unsaved draft for it
    }
  }, { signal });

  return {
    async commit(draft) {
      try {
        await layer.applyEdits({ updates: [draft] }, { rollbackOnFailure: true, signal });
        dirtyId = null;
        ctx.upsertFeature(draft); // Updates table, map, AND snap.selectedFeature atomically
        return true;
      } catch (err) {
        if (isHonuaError(err) && err.kind === "conflict") {
          dirtyId = String(draft.id ?? ""); // Preserve unsaved draft and surface conflict receipt
          ctx.notify({ severity: "high", title: "409 Edit Conflict", detail: `${err.code} (${err.receipt.requestId ?? "n/a"})` });
          return false;
        }
        throw err;
      }
    },
  };
}
```

## 3. Safety, disposal, and error checklist

- **Teardown:** Pass an `AbortSignal` to `honua.stream()`, `stream.on*()`, and `ctx.subscribe()`, and call `stream.close()`, `ctx.dispose()`, and `honua.dispose()` on unload.
- **XSS-safe alerts & templates:** Escape any custom HTML output with `escapeHtml()`; `<honua-alert-banner>` and `<honua-map>` popups auto-escape values.
- **Typed receipts:** Handle `HonuaError` (`err.kind === "conflict"` / `"validation"`) and inspect `err.receipt` (`requestId`, `fieldErrors`, `details`).
