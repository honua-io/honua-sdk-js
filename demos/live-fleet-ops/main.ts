import { createHonua } from "@honua/sdk";
import { type HonuaExplorationElement, registerHonuaSource } from "@honua/ui";
import {
  FLEET_CONTEXT_LAYERS,
  type FleetUnitProps,
  RESTRICTED_ZONES,
  buildInitialFleet,
  startFleetFeed,
} from "./stream-fixture.js";

// ~25 lines of clean SDK + UI wiring replacing the 1,308-LOC legacy incident dashboard!
const honua = createHonua();
const fleetSource = await honua.open<FleetUnitProps>({ id: "honolulu-fleet", features: buildInitialFleet() });
registerHonuaSource("honolulu-fleet", {
  id: "honolulu-fleet",
  features: buildInitialFleet(),
  layers: FLEET_CONTEXT_LAYERS,
  colorField: "vesselType",
});

const exploration = document.querySelector("honua-exploration") as HonuaExplorationElement;
const stream = await honua.stream<FleetUnitProps>(fleetSource);
const breachedZones = new Map<string, string>();

stream.on("delta", ({ data }) => {
  if (data.kind !== "upsert" || !data.feature) return;
  const zoneName = breachedZones.get(data.feature.properties.unitId);
  exploration.context.upsertFeature({
    ...data.feature,
    properties: {
      ...data.feature.properties,
      inRestrictedZone: Boolean(zoneName),
      status: zoneName ? "Alert" : "Active",
      zoneName: zoneName ?? "Open Water",
    },
  });
});

stream.onZoneEnter(RESTRICTED_ZONES, ({ data }) => {
  const zoneName = String(data.zone.properties.name ?? data.zoneId);
  breachedZones.set(data.featureId, zoneName);
  exploration.context.upsertFeature({
    ...data.feature,
    properties: { ...data.feature.properties, inRestrictedZone: true, status: "Alert", zoneName },
  });
  exploration.context.notify({
    id: `breach-${data.featureId}-${data.zoneId}`,
    severity: "high",
    title: `Geofence Breach · ${data.feature.properties.unitId} (${data.feature.properties.callsign})`,
    detail: `Entered ${zoneName} at ${data.feature.properties.speedKnots} kn`,
  });
});

stream.onZoneExit(RESTRICTED_ZONES, ({ data }) => {
  breachedZones.delete(data.featureId);
  exploration.context.dismissAlert(`breach-${data.featureId}-${data.zoneId}`);
});

const feed = startFleetFeed(stream, 650);
document.querySelector<HTMLButtonElement>("[data-feed-toggle]")?.addEventListener("click", (ev) => {
  const active = feed.toggle();
  (ev.currentTarget as HTMLButtonElement).textContent = active ? "Pause feed" : "Resume feed";
});
window.addEventListener("pagehide", () => {
  feed.stop();
  void stream.close();
  void honua.dispose();
});
