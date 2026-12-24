import type { BBox, Feature, Geometry } from "geojson";
import { bboxToGeometry } from "./bbox-geometry.js";
import { type HonuaEventBus, createSubscription } from "./events.js";
import { geometryIntersects, hasGeometry } from "./filter.js";
import { queryAll } from "./query/collect.js";
import type {
  FeatureDelta,
  GeofenceEvent,
  GeofenceZoneInput,
  HonuaEvent,
  HonuaSource,
  HonuaSubscription,
  SubscribeOptions,
} from "./types.js";

function isHonuaSource(input: unknown): input is HonuaSource<any> {
  return typeof input === "object" && input !== null && typeof (input as HonuaSource<any>).query === "function";
}

function isBBox(input: unknown): input is BBox {
  return Array.isArray(input) && (input.length === 4 || input.length === 6) && typeof input[0] === "number";
}

function normalizeStaticZones(input: GeofenceZoneInput): Feature<Geometry, Record<string, unknown>>[] {
  if (isBBox(input)) {
    return [{ type: "Feature", id: "bbox-zone", geometry: bboxToGeometry(input), properties: { id: "bbox-zone" } }];
  }
  if (Array.isArray(input)) {
    return input as Feature<Geometry, Record<string, unknown>>[];
  }
  if (typeof input === "object" && input !== null && "type" in input) {
    if (input.type === "FeatureCollection") {
      return (input.features as Feature<Geometry, Record<string, unknown>>[]).slice();
    }
    if (input.type === "Feature") {
      return [input as Feature<Geometry, Record<string, unknown>>];
    }
    return [{ type: "Feature", id: "zone-0", geometry: input as Geometry, properties: { id: "zone-0" } }];
  }
  return [];
}

function zoneIdentifier(zone: Feature<Geometry, Record<string, unknown>>, index: number): string {
  if (zone.id !== undefined && zone.id !== null) return String(zone.id);
  const propId = zone.properties?.id ?? zone.properties?.zoneId ?? zone.properties?.name;
  return propId !== undefined ? String(propId) : `zone-${index}`;
}

function featureIdentifier(feature: Feature<Geometry, Record<string, unknown>>): string {
  if (feature.id !== undefined && feature.id !== null) return String(feature.id);
  const propId = feature.properties?.id;
  return propId !== undefined ? String(propId) : "feature-unknown";
}

interface StreamChange<P extends Record<string, unknown>> {
  readonly delta: FeatureDelta<P>;
  readonly cursor?: string;
}

interface ZoneWatcher<P extends Record<string, unknown>> {
  readonly sourceId: string;
  readonly transition: "enter" | "exit";
  readonly handler: (event: HonuaEvent<GeofenceEvent<P>>) => void;
  zones: Feature<Geometry, Record<string, unknown>>[];
  /** The changes that came while the zones load, or null once each change is compared with them right away. */
  waiting: StreamChange<P>[] | null;
  readonly insideByFeature: Map<string, Set<string>>;
}

function featuresOf<P extends Record<string, unknown>>(delta: FeatureDelta<P>): readonly Feature<Geometry, P>[] {
  if (delta.kind === "upsert" && delta.feature) return [delta.feature];
  return delta.kind === "snapshot" && delta.features ? delta.features : [];
}

function compareWithZones<P extends Record<string, unknown>>(
  watcher: ZoneWatcher<P>,
  { delta, cursor }: StreamChange<P>,
): void {
  if (delta.kind === "delete" && delta.id !== undefined) watcher.insideByFeature.delete(String(delta.id));
  else for (const feature of featuresOf(delta)) updateWatcher(watcher, feature, cursor);
}

function updateWatcher<P extends Record<string, unknown>>(
  watcher: ZoneWatcher<P>,
  feature: Feature<Geometry, P>,
  cursor?: string,
) {
  const fid = featureIdentifier(feature);
  const inside = watcher.insideByFeature.get(fid) ?? new Set<string>();
  watcher.insideByFeature.set(fid, inside);
  for (const [index, zone] of watcher.zones.entries()) {
    const zid = zoneIdentifier(zone, index);
    const isInside = geometryIntersects(feature.geometry, zone.geometry);
    if (inside.has(zid) === isInside) continue;
    if (isInside) inside.add(zid);
    else inside.delete(zid);
    const transition = isInside ? "enter" : "exit";
    if (watcher.transition !== transition) continue;
    watcher.handler({
      topic: isInside ? "geofence.entered" : "geofence.exited",
      time: new Date().toISOString(),
      sourceId: watcher.sourceId,
      ...(cursor ? { cursor } : {}),
      data: { feature, featureId: fid, zone, zoneId: zid, transition },
    });
  }
}

export function createGeofences<P extends Record<string, unknown>>(
  sourceId: string,
  bus: HonuaEventBus,
  signal: AbortSignal,
) {
  const watchers = new Set<ZoneWatcher<P>>();

  function evaluateWatchers(delta: FeatureDelta<P>, cursor?: string): void {
    for (const watcher of watchers) {
      if (watcher.waiting) watcher.waiting.push({ delta, cursor });
      else compareWithZones(watcher, { delta, cursor });
    }
  }

  function report(cause: unknown): void {
    const error = cause instanceof Error ? cause : new Error(String(cause));
    bus.emit("realtime.error", { error }, { sourceId });
  }

  /** A handler that throws must not keep the later changes from their alerts. */
  function raiseLate(watcher: ZoneWatcher<P>, change: StreamChange<P>): void {
    try {
      compareWithZones(watcher, change);
    } catch (err) {
      report(err);
    }
  }

  /** Load the zones, then raise the alerts of the changes that waited for them. */
  async function loadZones(watcher: ZoneWatcher<P>, source: HonuaSource<any>, abort: AbortSignal): Promise<void> {
    try {
      const { features } = await queryAll(source, {}, { signal: abort });
      watcher.zones = features.filter(hasGeometry);
      // A handler can end its watch, or push a change that then waits its turn.
      for (const change of watcher.waiting ?? []) if (watchers.has(watcher)) raiseLate(watcher, change);
    } catch (err) {
      if (!abort.aborted) report(err);
    } finally {
      watcher.waiting = null;
    }
  }

  function registerZoneWatcher(
    zonesInput: GeofenceZoneInput,
    registration: Pick<ZoneWatcher<P>, "transition" | "handler">,
    subOpts?: SubscribeOptions,
  ): HonuaSubscription {
    if (signal.aborted || subOpts?.signal?.aborted) return createSubscription(() => {});
    const request = new AbortController();
    const watcher: ZoneWatcher<P> = {
      ...registration,
      sourceId,
      zones: isHonuaSource(zonesInput) ? [] : normalizeStaticZones(zonesInput),
      waiting: isHonuaSource(zonesInput) ? [] : null,
      insideByFeature: new Map(),
    };
    watchers.add(watcher);
    if (isHonuaSource(zonesInput)) void loadZones(watcher, zonesInput, AbortSignal.any([request.signal, signal]));

    return createSubscription(() => {
      watchers.delete(watcher);
      request.abort();
    }, subOpts?.signal);
  }

  return {
    evaluateWatchers,
    registerZoneWatcher,
    clear: () => watchers.clear(),
  };
}
