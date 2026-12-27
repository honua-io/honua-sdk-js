import type { BBox, Feature, Geometry } from "geojson";
import { bboxToGeometry } from "./bbox-geometry.js";
import { type HonuaEventBus, createSubscription } from "./events.js";
import { geometryIntersects, hasGeometry } from "./filter.js";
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

interface Zone {
  readonly feature: Feature<Geometry, Record<string, unknown>>;
  readonly id: string;
}

/** Zones with an id for each. A name that several zones share tells none of them apart. */
function identifyZones(zones: readonly Feature<Geometry | null, Record<string, unknown>>[]): Zone[] {
  const features = zones.filter(hasGeometry);
  const nameOf = ({ properties }: (typeof features)[number]) => properties?.name;
  const isShared = (name: unknown) => features.filter((zone) => nameOf(zone) === name).length > 1;
  return features.map((feature, index) => {
    const { id, properties } = feature;
    const name = nameOf(feature);
    const known = id ?? properties?.id ?? properties?.zoneId ?? (isShared(name) ? undefined : name);
    return { feature, id: String(known ?? `zone-${index}`) };
  });
}

function featureIdentifier(
  feature: Feature<Geometry | null, Record<string, unknown>>,
  changedId?: string | number,
): string {
  return String(feature.id ?? changedId ?? feature.properties?.id ?? "feature-unknown");
}

interface StreamChange<P extends Record<string, unknown>> {
  readonly delta: FeatureDelta<P>;
  readonly cursor?: string;
}

interface Registration<P extends Record<string, unknown>> {
  readonly transition: "enter" | "exit";
  readonly handler: (event: HonuaEvent<GeofenceEvent<P>>) => void;
}

interface WatchedStream {
  readonly sourceId: string;
  readonly reportError: (cause: unknown) => void;
}

function featuresOf<P extends Record<string, unknown>>(delta: FeatureDelta<P>): readonly Feature<Geometry, P>[] {
  if (delta.kind === "upsert" && delta.feature) return [delta.feature];
  return delta.kind === "snapshot" && delta.features ? delta.features : [];
}

/** Compares the changes of a stream with zones, and tells its handler which features entered or left one. */
class ZoneWatcher<P extends Record<string, unknown>> {
  readonly #stream: WatchedStream;
  readonly #registration: Registration<P>;
  /** For each feature, the positions in `#zones` of those it is in. Zones can share an id or a name. */
  readonly #insideByFeature = new Map<string, Set<number>>();
  /** The features that no change has placed since the stream missed some. */
  readonly #unconfirmed = new Set<string>();
  readonly #end = new AbortController();
  #zones: readonly Zone[] = [];
  /** The changes that came while the zones load, or null once each change is compared with them right away. */
  #waiting: StreamChange<P>[] | null = null;

  constructor(stream: WatchedStream, registration: Registration<P>) {
    this.#stream = stream;
    this.#registration = registration;
  }

  watch(zones: GeofenceZoneInput): void {
    if (isHonuaSource(zones)) void this.#load(zones);
    else this.#zones = identifyZones(normalizeStaticZones(zones));
  }

  accept(change: StreamChange<P>): void {
    if (this.#waiting) this.#waiting.push(change);
    else this.#compare(change);
  }

  end(): void {
    this.#end.abort();
  }

  /** Load the zones, then raise the alerts of the changes that waited for them. */
  async #load(source: HonuaSource<any>): Promise<void> {
    const { signal } = this.#end;
    const waiting: StreamChange<P>[] = [];
    this.#waiting = waiting;
    try {
      const { queryAll } = await import("./query/collect.js");
      if (signal.aborted) return;
      const { features } = await queryAll(source, {}, { signal });
      this.#zones = identifyZones(features);
      // A handler can end its watch, or push a change that then waits its turn.
      for (const change of waiting) if (!signal.aborted) this.#raiseLate(change);
    } catch (err) {
      if (!signal.aborted) this.#stream.reportError(err);
    } finally {
      this.#waiting = null;
    }
  }

  /** A handler that throws must not keep the later changes from their alerts. */
  #raiseLate(change: StreamChange<P>): void {
    try {
      this.#compare(change);
    } catch (err) {
      this.#stream.reportError(err);
    }
  }

  #compare({ delta, cursor }: StreamChange<P>): void {
    const features = featuresOf(delta);
    if (delta.kind === "delete" && delta.id !== undefined) this.#insideByFeature.delete(String(delta.id));
    if (delta.kind === "snapshot") this.#forgetAllBut(features);
    if (delta.kind === "reset") for (const id of this.#insideByFeature.keys()) this.#unconfirmed.add(id);
    for (const feature of features) if (hasGeometry(feature)) this.#place(feature, { id: delta.id, cursor });
  }

  /** A feature that a snapshot leaves out is gone, as after its deletion. */
  #forgetAllBut(features: readonly Feature<Geometry, P>[]): void {
    const present = new Set(features.map((feature) => featureIdentifier(feature)));
    for (const id of this.#insideByFeature.keys()) if (!present.has(id)) this.#insideByFeature.delete(id);
  }

  #place(feature: Feature<Geometry, P>, { id, cursor }: { id?: string | number; cursor?: string }): void {
    const fid = featureIdentifier(feature, id);
    const inside = this.#insideByFeature.get(fid) ?? new Set<number>();
    this.#insideByFeature.set(fid, inside);
    const mayHaveLeft = this.#unconfirmed.delete(fid);
    for (const [index, { feature: zone, id: zoneId }] of this.#zones.entries()) {
      const isInside = geometryIntersects(feature.geometry, zone.geometry);
      const wasInside = inside.has(index);
      if (wasInside === isInside && !(wasInside && mayHaveLeft)) continue;
      if (isInside) inside.add(index);
      else inside.delete(index);
      const transition = isInside ? "enter" : "exit";
      if (this.#registration.transition !== transition) continue;
      this.#registration.handler({
        topic: isInside ? "geofence.entered" : "geofence.exited",
        time: new Date().toISOString(),
        sourceId: this.#stream.sourceId,
        ...(cursor ? { cursor } : {}),
        data: { feature, featureId: fid, zone, zoneId, transition },
      });
    }
  }
}

export function createGeofences<P extends Record<string, unknown>>(
  sourceId: string,
  bus: HonuaEventBus,
  signal: AbortSignal,
) {
  const watchers = new Set<ZoneWatcher<P>>();

  function reportError(cause: unknown): void {
    const error = cause instanceof Error ? cause : new Error(String(cause));
    bus.emit("realtime.error", { error }, { sourceId });
  }

  function registerZoneWatcher(
    zones: GeofenceZoneInput,
    registration: Registration<P>,
    subOpts?: SubscribeOptions,
  ): HonuaSubscription {
    if (signal.aborted || subOpts?.signal?.aborted) return createSubscription(() => {});
    const watcher = new ZoneWatcher<P>({ sourceId, reportError }, registration);
    watchers.add(watcher);
    watcher.watch(zones);

    return createSubscription(() => {
      watchers.delete(watcher);
      watcher.end();
    }, subOpts?.signal);
  }

  return {
    evaluateWatchers(delta: FeatureDelta<P>, cursor?: string): void {
      for (const watcher of watchers) watcher.accept({ delta, cursor });
    },
    registerZoneWatcher,
    clear(): void {
      for (const watcher of watchers) watcher.end();
      watchers.clear();
    },
  };
}
