import { HonuaAbortError } from "../core/errors.js";
import {
  HonuaAutomaticMapLibreStrategyError,
  type MountedAutomaticMapLibreSource,
} from "../map/automatic-source-strategy.js";
import type { SourceToMapLibreMap } from "../map/source-to-maplibre.js";
import type { MapLibreRendererMap } from "./maplibre-renderer.js";

interface ReadinessMapLibreRendererMap extends MapLibreRendererMap {
  once(event: string, listener: () => void): unknown;
  off(event: string, listener: () => void): unknown;
  triggerRepaint(): void;
}

export function assertReadinessHost(map: MapLibreRendererMap): asserts map is ReadinessMapLibreRendererMap {
  if (typeof map.once !== "function" || typeof map.off !== "function" || typeof map.triggerRepaint !== "function") {
    throw new HonuaAutomaticMapLibreStrategyError(
      "map-mutation-failed",
      "The MapLibre host does not expose once(), off(), and triggerRepaint(); first-frame readiness is unavailable.",
    );
  }
}

export async function waitUntilStyleReady(
  { map, owned }: { readonly map: MapLibreRendererMap; readonly owned: boolean },
  signal: AbortSignal,
): Promise<void> {
  throwIfAborted(signal);
  assertReadinessHost(map);
  const event = owned ? "load" : "style.load";
  if (typeof map.isStyleLoaded === "function") {
    const isReady = (): boolean => styleReadyForMutation(map);
    const events = owned ? [event, "style.load"] : [event, "data"];
    while (!isReady()) await waitForMapEvent(map, signal, { events, isReady });
    return;
  }
  if (typeof map.loaded === "function") {
    const isReady = (): boolean => map.loaded?.() === true;
    while (!isReady()) await waitForMapEvent(map, signal, { events: [event], isReady });
    return;
  }
  if (!owned && typeof map.getStyle === "function" && map.getStyle() !== undefined) return;
  await waitForMapEvent(map, signal, { events: [event] });
}

function styleReadyForMutation(map: MapLibreRendererMap): boolean {
  if (map.isStyleLoaded?.() === true) return true;
  const style = "style" in map ? map.style : undefined;
  if (
    typeof style !== "object" ||
    style === null ||
    !("map" in style) ||
    style.map !== map ||
    !("_checkLoaded" in style) ||
    typeof style._checkLoaded !== "function"
  ) {
    return false;
  }
  // MapLibre uses this guard for source and layer mutations even while unrelated tiles are pending.
  try {
    style._checkLoaded();
    return true;
  } catch (error) {
    if (isStyleLoadingError(error)) return false;
    throw error;
  }
}

export function isStyleLoadingError(error: unknown): boolean {
  return (
    typeof error === "object" && error !== null && "message" in error && error.message === "Style is not done loading."
  );
}

export async function firstUsableFrame(
  map: MapLibreRendererMap,
  {
    event,
    sourceMap,
    mounted,
  }: {
    readonly event: "render" | "idle";
    readonly sourceMap: SourceToMapLibreMap;
    readonly mounted: MountedAutomaticMapLibreSource;
  },
  signal: AbortSignal,
): Promise<void> {
  throwIfAborted(signal);
  assertReadinessHost(map);
  await waitForMapEvent(map, signal, {
    events: [event],
    requestEvent: () => map.triggerRepaint(),
    acceptEvent: () => {
      assertMountedArtifacts(sourceMap, mounted);
      return (
        mounted.strategy !== "geojson-query" ||
        typeof map.isSourceLoaded !== "function" ||
        map.isSourceLoaded(mounted.sourceId) === true
      );
    },
  });
}

function assertMountedArtifacts(
  sourceMap: SourceToMapLibreMap,
  { sourceId, layerIds }: MountedAutomaticMapLibreSource,
): void {
  if (!sourceMap.getSource(sourceId)) {
    throw new HonuaAutomaticMapLibreStrategyError(
      "map-mutation-failed",
      `Mounted source "${sourceId}" changed before rendering.`,
    );
  }
  const changedLayer = layerIds.find((id) => !sourceMap.getLayer(id));
  if (changedLayer !== undefined) {
    throw new HonuaAutomaticMapLibreStrategyError(
      "map-mutation-failed",
      `Mounted layer "${changedLayer}" changed before rendering.`,
    );
  }
}

interface MapEventWait {
  readonly events: readonly string[];
  readonly isReady?: () => boolean;
  readonly acceptEvent?: () => boolean;
  readonly requestEvent?: () => void;
}

type EventWaitOutcome = { readonly error: unknown } | undefined;

function mapEventSubscription(
  map: ReadinessMapLibreRendererMap,
  event: string,
  wait: {
    readonly settled: () => boolean;
    readonly acceptEvent?: () => boolean;
    readonly finish: (failure?: EventWaitOutcome) => void;
  },
) {
  let active: (() => void) | undefined;
  const subscribe = (): void => {
    const listener = (): void => {
      if (wait.settled() || active !== listener) return;
      try {
        if (wait.acceptEvent?.() !== false) wait.finish();
        else if (!wait.settled()) subscribe();
      } catch (error) {
        wait.finish({ error });
      }
    };
    active = listener;
    map.once(event, listener);
    if (wait.settled()) map.off(event, listener);
  };
  const unsubscribe = (): void => {
    const listener = active;
    active = undefined;
    if (listener !== undefined) map.off(event, listener);
  };
  return { subscribe, unsubscribe };
}

export function waitForMapEvent(
  map: ReadinessMapLibreRendererMap,
  signal: AbortSignal,
  { events, isReady, acceptEvent, requestEvent }: MapEventWait,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const finish = (failure?: EventWaitOutcome): void => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", aborted);
      settleMapEventWait({ resolve, reject }, subscriptions, failure);
    };
    const aborted = () => finish({ error: new HonuaAbortError() });
    const subscriptions = events.map((event) =>
      mapEventSubscription(map, event, { settled: () => settled, acceptEvent, finish }),
    );
    signal.addEventListener("abort", aborted, { once: true });
    if (signal.aborted) return aborted();
    try {
      for (const { subscribe } of subscriptions) {
        if (settled) break;
        subscribe();
      }
      if (!settled && isReady?.()) finish();
      if (signal.aborted) aborted();
      if (!settled) requestEvent?.();
    } catch (error) {
      finish({ error });
    }
  });
}

function settleMapEventWait(
  { resolve, reject }: { resolve: () => void; reject: (error: unknown) => void },
  subscriptions: readonly { unsubscribe: () => void }[],
  failure: EventWaitOutcome,
): void {
  try {
    disposeMapLibreResources(subscriptions.map(({ unsubscribe }) => unsubscribe));
  } catch (cleanupError) {
    reject(
      failure
        ? new AggregateError([failure.error, cleanupError], "MapLibre event wait and cleanup failed")
        : cleanupError,
    );
    return;
  }
  if (failure) reject(failure.error);
  else resolve();
}

export function disposeMapLibreResources(cleanups: readonly (() => void)[]): void {
  const failures: unknown[] = [];
  for (const cleanup of cleanups) {
    try {
      cleanup();
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) throw new AggregateError(failures, "MapLibre mounted-session cleanup failed");
}

export function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new HonuaAbortError();
}
