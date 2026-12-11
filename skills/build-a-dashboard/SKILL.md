---
name: build-a-dashboard
description: Build linked GIS dashboards and real-time geofence operations views with @honua/ui <honua-exploration>, cross-filtering widgets, and React hooks.
status: verified-offline
sdk: "@honua/ui@1.0.0-alpha.0"
---

# Build a Dashboard with @honua/ui

Use ONE container (`<honua-exploration>`) backed by ONE `ExplorationContext` store.
Child controls discover the store via W3C `context-request` and compose filters
non-destructively with `AND` — clearing one widget never clobbers another.

## 1. Declarative cross-filtering GIS dashboard

```html
<honua-exploration endpoint="https://demo.honua.io" source="maui-parcels/0" layout="grid" theme="light" color-field="zone">
  <honua-indicator stat="count" label="Active Parcels"></honua-indicator>
  <honua-indicator stat="sum" field="assessed_value" format="currency" label="Assessed Value"></honua-indicator>
  <honua-search placeholder="Search TMK or zone"></honua-search>
  <honua-filter-builder fields="zone,assessed_value"></honua-filter-builder>
  <honua-export format="csv" fields="tmk,zone,assessed_value" label="Export CSV"></honua-export>
  <honua-map center="-156.34,20.80" zoom="10" basemap="light" color-field="zone" popup-fields="tmk,zone,assessed_value"></honua-map>
  <honua-chart group-by="zone" stat="count" label="By Zone" cross-filter="true"></honua-chart>
  <honua-feature-table fields="tmk,zone,assessed_value,acres" label="Parcels" page-size="10"></honua-feature-table>
  <honua-feature-inspection title="Parcel {tmk}" fields="zone,assessed_value,acres"></honua-feature-inspection>
</honua-exploration>
```

## 2. Real-time fleet stream and geofence alerts

```ts
import { createHonua } from "@honua/sdk";
import { createExplorationContext } from "@honua/ui";

export async function runFleetMonitor(zoneUrl: string): Promise<void> {
  await using honua = createHonua({ baseUrl: "https://ops.honua.io" });
  using ctx = createExplorationContext({ sourceId: "fleet", colorField: "vesselType" });

  const fleet = honua.layer<{ unitId: string; speedKnots: number }>("fleet", 0);
  const zones = await honua.open(zoneUrl);
  await using stream = await honua.stream(fleet);

  using _delta = stream.on("delta", ({ data }) => {
    if (data.kind === "upsert" && data.feature) ctx.upsertFeature(data.feature);
  });
  using _alert = stream.onZoneEnter(zones, ({ data }) => {
    ctx.notify({
      severity: "high",
      title: `Zone Entry · ${data.feature.properties.unitId}`,
      detail: `Entered ${String(data.zone.properties.name ?? data.zoneId)}`,
    });
  });
}
```

## 3. React hooks over the same `ExplorationContext`

```tsx
import { filter } from "@honua/sdk";
import { ExplorationProvider, useFilters, useMetric, useSelection } from "@honua/ui/react";
import type { ExplorationContext } from "@honua/ui";

export function SummaryBar({ context }: { context: ExplorationContext }) {
  const { setFilter } = useFilters(context);
  const { featureId, openDrawer } = useSelection(context);
  const total = useMetric("sum", "assessed_value", context);

  return (
    <ExplorationProvider context={context}>
      <button type="button" onClick={() => setFilter("bar", filter.eq("zone", "Residential"))}>
        Residential ({total.count} · {featureId ?? "none"})
      </button>
      <button type="button" onClick={() => openDrawer()}>Inspect</button>
    </ExplorationProvider>
  );
}
```

## 4. Safety, disposal, and error checklist

- **Automatic cleanup:** `<honua-exploration>` disposes its context and client on `disconnectedCallback()`; in TS/React, dispose standalone contexts/streams via `using`/`await using`.
- **XSS-safe rendering:** All built-in controls escape attribute templates and table values via `escapeHtml`.
- **Capability adaptation & errors:** Controls automatically disable when `capabilities.filter` or `capabilities.query` is false; surface `HonuaError.receipt` instead of swallowing failures.
