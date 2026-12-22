import type { BBox, Feature, Geometry } from "geojson";
import { type HonuaEventBus, createSubscription } from "./events.js";
import { geometryIntersects } from "./filter.js";
import { queryAll } from "./query/index.js";
import type {
  FeatureDelta,
  GeofenceEvent,
  GeofenceZoneInput,
  HonuaEvent,
  HonuaSource,
  HonuaSubscription,
  SubscribeOptions,
} from "./types.js";

function bboxToPolygon(bbox: BBox): Geometry {
  const [minX, minY] = bbox;
  const [maxX, maxY] = bbox.slice(bbox.length / 2);
  return {
    type: "Polygon",
    coordinates: [
      [
        [minX, minY],
        [maxX, minY],
        [maxX, maxY],
        [minX, maxY],
        [minX, minY],
      ],
    ],
  };
}

function isHonuaSource(input: unknown): input is HonuaSource<any> {
  return typeof input === "object" && input !== null && typeof (input as HonuaSource<any>).query === "function";
}

function isBBox(input: unknown): input is BBox {
  return Array.isArray(input) && (input.length === 4 || input.length === 6) && typeof input[0] === "number";
}

function normalizeStaticZones(input: GeofenceZoneInput): Feature<Geometry, Record<string, unknown>>[] {
  if (isBBox(input)) {
    return [{ type: "Feature", id: "bbox-zone", geometry: bboxToPolygon(input), properties: { id: "bbox-zone" } }];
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
  const propId = feature.properties?.id ?? feature.properties?.unitId ?? feature.properties?.assetId;
  return propId !== undefined ? String(propId) : "feature-unknown";
}

interface ZoneWatcher<P extends Record<string, unknown>> {
  readonly transition: "enter" | "exit";
  readonly handler: (event: HonuaEvent<GeofenceEvent<P>>) => void;
  zones: Feature<Geometry, Record<string, unknown>>[];
  readonly insideByFeature: Map<string, Set<string>>;
}

export function createGeofences<P extends Record<string, unknown>>(
  sourceId: string,
  bus: HonuaEventBus,
  signal: AbortSignal,
) {
  const watchers = new Set<ZoneWatcher<P>>();

  function evaluateWatchers(delta: FeatureDelta<P>, cursor?: string): void {
    if (watchers.size === 0) return;

    if (delta.kind === "delete" && delta.id !== undefined) {
      const fid = String(delta.id);
      for (const watcher of watchers) {
        watcher.insideByFeature.delete(fid);
      }
      return;
    }

    const features: Feature<Geometry, P>[] =
      delta.kind === "upsert" && delta.feature
        ? [delta.feature]
        : delta.kind === "snapshot" && delta.features
          ? [...delta.features]
          : [];

    for (const feature of features) {
      for (const watcher of watchers) updateWatcher(watcher, feature, cursor);
    }
  }

  function updateWatcher(watcher: ZoneWatcher<P>, feature: Feature<Geometry, P>, cursor?: string) {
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
        sourceId,
        ...(cursor ? { cursor } : {}),
        data: { feature, featureId: fid, zone, zoneId: zid, transition },
      });
    }
  }

  function registerZoneWatcher(
    transition: "enter" | "exit",
    zonesInput: GeofenceZoneInput,
    handler: (event: HonuaEvent<GeofenceEvent<P>>) => void,
    subOpts?: SubscribeOptions,
  ): HonuaSubscription {
    if (signal.aborted || subOpts?.signal?.aborted) return createSubscription(() => {});
    const request = new AbortController();
    const watcher: ZoneWatcher<P> = {
      transition,
      handler,
      zones: isHonuaSource(zonesInput) ? [] : normalizeStaticZones(zonesInput),
      insideByFeature: new Map(),
    };
    watchers.add(watcher);

    if (isHonuaSource(zonesInput)) {
      const pending = AbortSignal.any([request.signal, signal]);
      void queryAll(zonesInput, {}, { signal: pending })
        .then((res) => {
          watcher.zones = res.features as Feature<Geometry, Record<string, unknown>>[];
        })
        .catch((err) => {
          if (pending.aborted) return;
          bus.emit("realtime.error", { error: err instanceof Error ? err : new Error(String(err)) }, { sourceId });
        });
    }

    return createSubscription(() => {
      watchers.delete(watcher);
      request.abort();
    }, subOpts?.signal);
  }

  return { evaluateWatchers, registerZoneWatcher, clear: () => watchers.clear() };
}
