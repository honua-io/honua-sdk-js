---
name: interactive-gis-apps
description: Patterns for declarative <honua-story> story maps, live geofenced fleet streams (onZoneEnter/onZoneExit), React 19 hooks & JSX custom elements, and editable inspectors with @honua/sdk and @honua/ui.
status: verified-offline
sdk: "@honua/sdk@1.0.0-alpha.0"
---

# Interactive GIS Apps: Story Maps, Streaming, React 19 & Editing
Use these verified patterns for declarative story maps, live geofenced dispatch (`onZoneEnter` / `onZoneExit`), React 19 hooks + built-in `<honua-*>` JSX types, and atomic edits without raw MapLibre boilerplate.

## 1. Declarative story map (`<honua-story>` + `<honua-story-step>` + `<honua-swipe>`)

Each `<honua-story-step>` transitions camera (`center`/`zoom`/`pitch`/`bearing`/`bounds`), `preset` + `field`, keyed `story` `filter`, `layers`, `highlight` ID, and `swipe-before`/`swipe-after`.

```html
<honua-exploration source="maui-watershed" layout="split" theme="light" color-field="zone">
  <honua-story label="Maui Watershed Story">
    <honua-story-step title="1. Overview" center="-156.45,20.82" zoom="10" preset="categorical" field="zone"><p>All sites.</p></honua-story-step>
    <honua-story-step title="2. Flood Risk" center="-156.63,20.90" zoom="12" preset="choropleth" field="risk_score" palette="blue-neutral-rust" filter="risk_score>=60" highlight="site-1"><p>West Maui basins.</p></honua-story-step>
    <honua-story-step title="3. Reef Change" center="-156.55,20.84" zoom="11" layers="reef-2015,reef-2025" swipe-before="reef-2015" swipe-after="reef-2025"><p>2015 vs 2025 reef cover.</p></honua-story-step>
  </honua-story>
  <honua-map draw-mode="both" popup-title="{name}" popup-fields="zone,risk_score">
    <honua-basemap-switcher position="top-left" presets="daylight,dark,terrain,satellite"></honua-basemap-switcher>
  </honua-map>
  <honua-swipe before="reef-2015" after="reef-2025" position="50"></honua-swipe>
  <honua-time-slider field="year" speeds="1,4,10" label="Timeline"></honua-time-slider>
  <honua-indicator stat="count" follow-extent label="Sites in View"></honua-indicator>
  <honua-legend interactive follow-extent></honua-legend>
  <honua-feature-inspection title="{name}" fields="zone,risk_score,rainfall_mm"></honua-feature-inspection>
</honua-exploration>
```

## 2. Live geofence stream (`onZoneEnter`/`onZoneExit`) & atomic draft edits

```ts
import { createHonua, isHonuaError } from "@honua/sdk";
import type { HonuaSource } from "@honua/sdk";
import { haversineDistanceMeters } from "@honua/sdk/geometry";
import { createExplorationContext } from "@honua/ui";
import type { ExplorationContext } from "@honua/ui";
import type { Feature, Geometry, Point, Polygon } from "geojson";

interface Unit { [key: string]: unknown; unitId: string; status: string; distance_km?: number; inRestrictedZone?: boolean; }

export async function runDispatchStream(units: readonly Feature<Point, Unit>[], zone: Feature<Polygon, { name: string }>, signal: AbortSignal): Promise<void> {
  const honua = createHonua();
  const ctx = createExplorationContext({ sourceId: "fleet", features: units, colorField: "status" });
  const origin: readonly [number, number] = [-156.45, 20.88];
  ctx.setFeatures(units.map((u) => ({ ...u, properties: { ...u.properties, distance_km: haversineDistanceMeters(u.geometry.coordinates, origin) / 1000 } })));
  ctx.registerLayer({ id: "zone-1", label: "Restricted", visible: true, kind: "zone", color: "#f2555a", features: [zone], showInLegend: false });
  const stream = await honua.stream(await honua.open({ id: "fleet", features: units }), { signal });
  stream.on("delta", ({ data }) => { if (data.kind === "upsert" && data.feature) ctx.upsertFeature(data.feature); }, { signal });
  stream.onZoneEnter(zone, ({ data }) => { ctx.notify({ severity: "critical", title: `Breach · ${data.feature.properties.unitId}`, detail: String(data.zone.properties.name) }); }, { signal });
  stream.onZoneExit(zone, ({ data }) => { ctx.notify({ severity: "info", title: `Cleared · ${data.feature.properties.unitId}` }); }, { signal });
  stream.push({ kind: "upsert", feature: units[0] });
  ctx.selectFeature(units[0], { openDrawer: true });
  await stream.close(); ctx.dispose(); await honua.dispose();
}

export async function commitDraft(ctx: ExplorationContext, layer: HonuaSource<Record<string, unknown>>, draft: Feature<Geometry, Record<string, unknown>>, signal: AbortSignal): Promise<boolean> {
  try {
    await layer.applyEdits({ updates: [draft] }, { rollbackOnFailure: true, signal });
    ctx.upsertFeature(draft); return true;
  } catch (err) {
    if (isHonuaError(err) && err.kind === "conflict") { ctx.notify({ severity: "high", title: "409 Conflict", detail: `${err.code} (${err.receipt.requestId ?? "n/a"})` }); return false; }
    throw err;
  }
}
```

## 3. React 19 hooks & zero-boilerplate `<honua-*>` JSX
Importing `@honua/ui/react` augments React `JSX.IntrinsicElements` for all 17 `<honua-*>` elements (0 `.d.ts` files). `useExploration()` returns `[snap, ctx]`; `snap: ExplorationSnapshot` exposes `features`, `camera`, `basemap`, `filterClauses`, `alerts`, and `selectedFeature`.

```tsx
import { filter } from "@honua/sdk";
import type { ExplorationContext, ExplorationSnapshot } from "@honua/ui";
import { ExplorationProvider, useExploration, useFilters, useSelection } from "@honua/ui/react";

export function DispatchConsole({ context }: { context: ExplorationContext }) {
  const [snap, ctx]: readonly [ExplorationSnapshot, ExplorationContext] = useExploration(context);
  const { featureId, select } = useSelection(context);
  const { clauses, setFilter, clearFilter, clearFilters } = useFilters(context);
  return (
    <ExplorationProvider context={context}>
      <honua-exploration source="fleet" theme="dark" sync-url>
        <honua-map draw-mode="polygon" filter-mode="dim" center="-157.86,21.30" zoom={11} />
      </honua-exploration>
      <button type="button" onClick={() => setFilter("status", filter.eq("status", "Alert"))}>Alerts ({Object.keys(clauses).length} · {snap.basemap} · z{snap.camera?.zoom ?? 0})</button>
      <button type="button" onClick={() => clearFilter("status")}>Clear Status</button>
      <button type="button" onClick={() => { if (snap.features[0]) { select(snap.features[0], { openDrawer: true }); ctx.selectFeature(snap.features[0]); } }}>Focus ({featureId ?? "none"})</button>
      <button type="button" onClick={() => clearFilters()}>Reset</button>
    </ExplorationProvider>
  );
}
```

## 4. Safety, disposal, and error checklist
- **Teardown:** Pass `AbortSignal` to `honua.stream()`, `stream.on*()`, `ctx.subscribe()`; call `stream.close()`, `ctx.dispose()`, `honua.dispose()` on unload.
- **XSS & typed receipts:** Escape custom HTML with `escapeHtml()` (built-in alerts/popups auto-escape); catch `HonuaError` (`err.kind`, `err.receipt.requestId`, `fieldErrors`).
