---
name: interactive-gis-apps
description: Patterns for declarative <honua-story> story maps, bulk ctx.setFeatures() & spatial filters, live geofenced fleet streams, offline stream.push() replay, and editable inspectors with @honua/sdk and @honua/ui.
status: verified-offline
sdk: "@honua/sdk@1.0.0-alpha.0"
---

# Interactive GIS Apps: Story Maps, Streaming & Editing
Use these verified patterns for declarative story maps, bulk derived-field refreshes (`ctx.setFeatures()`), spatial draw/filter overlays, live geofenced dispatch, and editable inspectors without raw MapLibre boilerplate.

## 1. Declarative story map (`<honua-story>` + `<honua-story-step>` + `<honua-swipe>`)

Each `<honua-story-step>` transitions camera (`center`/`zoom`/`pitch`/`bearing`/`bounds`), `preset` + `field` (`categorical`, `proportional-symbol`, `choropleth`, `extrusion`, `heatmap`, `cluster`), keyed `story` `filter`, `layers`, `highlight` ID, and `swipe-before`/`swipe-after`. Bound `follow-extent` KPIs, charts, and legends update automatically.

```html
<honua-exploration source="maui-watershed" layout="split" theme="light" color-field="zone">
  <honua-story label="Maui Watershed Story">
    <honua-story-step title="1. Overview" center="-156.45,20.82" zoom="10" preset="categorical" field="zone">
      <p>All monitored watershed and coastal sites.</p>
    </honua-story-step>
    <honua-story-step title="2. Rainfall" center="-156.40,20.86" zoom="11" preset="proportional-symbol" field="rainfall_mm">
      <p>Proportional circles scale by precipitation.</p>
    </honua-story-step>
    <honua-story-step title="3. Flood Risk" center="-156.63,20.90" zoom="12" preset="choropleth" field="risk_score" breaks="40,70" filter="risk_score>=60" highlight="site-1">
      <p>West Maui high-risk flood basins in focus.</p>
    </honua-story-step>
    <honua-story-step title="4. Reef Change" center="-156.55,20.84" zoom="11" layers="reef-2015,reef-2025" swipe-before="reef-2015" swipe-after="reef-2025">
      <p>Split curtain comparing 2015 vs 2025 reef cover.</p>
    </honua-story-step>
  </honua-story>
  <honua-map draw-mode="both" popup-title="{name}" popup-fields="zone,risk_score">
    <honua-basemap-switcher position="top-left" presets="daylight,dark,terrain,satellite"></honua-basemap-switcher>
  </honua-map>
  <honua-swipe before="reef-2015" after="reef-2025" position="50"></honua-swipe>
  <honua-indicator stat="count" follow-extent label="Sites in View"></honua-indicator>
  <honua-chart group-by="zone" stat="count" follow-extent cross-filter="true"></honua-chart>
  <honua-legend interactive follow-extent></honua-legend>
  <honua-feature-inspection title="{name}" fields="zone,risk_score,rainfall_mm"></honua-feature-inspection>
</honua-exploration>
```

## 2. Bulk `ctx.setFeatures()`, spatial filters, geofencing (`onZoneEnter`) & editable draft sync

```ts
import { createHonua, isHonuaError } from "@honua/sdk";
import type { HonuaSource } from "@honua/sdk";
import { haversineDistanceMeters } from "@honua/sdk/geometry";
import { createExplorationContext } from "@honua/ui";
import type { ExplorationContext } from "@honua/ui";
import type { Feature, Geometry, Point, Polygon } from "geojson";

interface Unit { [key: string]: unknown; unitId: string; status: string; distance_km?: number; inRestrictedZone?: boolean; }

export async function runDispatchStream(
  units: readonly Feature<Point, Unit>[],
  airport: Feature<Polygon, { name: string }>,
  signal: AbortSignal,
): Promise<void> {
  const honua = createHonua();
  const ctx = createExplorationContext({ sourceId: "fleet", features: units, colorField: "status" });
  const origin: readonly [number, number] = [-156.45, 20.88];
  ctx.setFeatures(units.map((u) => ({ ...u, properties: { ...u.properties, distance_km: haversineDistanceMeters(u.geometry.coordinates, origin) / 1000 } })));
  ctx.setSpatialFilter("draw", airport.geometry, { label: "Study polygon" });
  ctx.setSpatialFilter("draw", null);
  const stream = await honua.stream(await honua.open({ id: "fleet", features: units }), { signal });
  ctx.registerLayer({ id: "airport", label: "Restricted", visible: true, kind: "zone", color: "#f2555a", features: [airport] });
  stream.on("delta", ({ data }) => { if (data.kind === "upsert" && data.feature) ctx.upsertFeature(data.feature); }, { signal });
  stream.onZoneEnter(airport, ({ data }) => {
    ctx.notify({ severity: "critical", title: `Breach · ${data.feature.properties.unitId}`, detail: String(data.zone.properties.name) });
  }, { signal });
  stream.push({ kind: "upsert", feature: units[0] });
  await stream.close();
  ctx.dispose(); await honua.dispose();
}

export async function commitDraft(
  ctx: ExplorationContext,
  layer: HonuaSource<Record<string, unknown>>,
  draft: Feature<Geometry, Record<string, unknown>>,
  signal: AbortSignal,
): Promise<boolean> {
  try {
    await layer.applyEdits({ updates: [draft] }, { rollbackOnFailure: true, signal });
    ctx.upsertFeature(draft);
    return true;
  } catch (err) {
    if (isHonuaError(err) && err.kind === "conflict") {
      ctx.notify({ severity: "high", title: "409 Conflict", detail: `${err.code} (${err.receipt.requestId ?? "n/a"})` });
      return false;
    }
    throw err;
  }
}
```

## 3. Safety, disposal, and error checklist
- **Teardown:** Pass `AbortSignal` to `honua.stream()`, `stream.on*()`, `ctx.subscribe()`; call `stream.close()`, `ctx.dispose()`, `honua.dispose()` on unload.
- **XSS-safe alerts & templates:** Escape custom HTML with `escapeHtml()`; `<honua-alert-banner>` and `<honua-map>` popups auto-escape values.
- **Typed receipts:** Handle `HonuaError` (`err.kind === "conflict"` / `"validation"`) and inspect `err.receipt` (`requestId`, `fieldErrors`).