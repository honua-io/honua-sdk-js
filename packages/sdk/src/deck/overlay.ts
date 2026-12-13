import { HonuaCapabilityNotSupportedError, HonuaValidationError } from "../errors.js";
import type {
  BindDeckOptions,
  CreateDeckOverlayOptions,
  DeckContextLike,
  DeckLayerDescriptor,
  DeckLayerInput,
  DeckLayerKit,
  DeckMapLike,
  DeckMapTarget,
  DeckOverlayCtor,
  DeckOverlayHandle,
  DeckPickingInfo,
  TripsAnimator,
  TripsAnimatorOptions,
} from "./types.js";

function isReducedMotionPreferred(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function wrapTime(t: number, loopLength: number): number {
  return ((t % loopLength) + loopLength) % loopLength;
}

class TripsLoopController implements TripsAnimator {
  readonly #loopLength: number;
  readonly #speed: number;
  readonly #respectReducedMotion: boolean;
  readonly #onFrame: (time: number) => void;
  readonly #raf: (cb: FrameRequestCallback) => number;
  readonly #caf: (handle: number) => void;
  readonly #now: () => number;
  #time: number;
  #running = false;
  #disposed = false;
  #frameId: number | null = null;
  #lastTs = 0;

  constructor(options: TripsAnimatorOptions) {
    this.#loopLength = Math.max(1, options.loopLength);
    this.#speed = options.speed ?? 60;
    this.#respectReducedMotion = options.respectReducedMotion ?? true;
    this.#onFrame = options.onFrame;
    this.#raf = options.raf ?? ((cb) => globalThis.requestAnimationFrame(cb));
    this.#caf = options.caf ?? ((id) => globalThis.cancelAnimationFrame(id));
    this.#now = options.now ?? (() => performance.now());
    this.#time = wrapTime(options.initialTime ?? 0, this.#loopLength);
  }

  get currentTime(): number {
    return this.#time;
  }

  get running(): boolean {
    return this.#running;
  }

  readonly #tick = (ts: number): void => {
    if (!this.#running || this.#disposed) return;
    this.#time = (this.#time + Math.max(0, (ts - this.#lastTs) / 1000) * this.#speed) % this.#loopLength;
    this.#lastTs = ts;
    this.#onFrame(this.#time);
    this.#frameId = this.#raf(this.#tick);
  };

  start(): void {
    if (this.#disposed || this.#running) return;
    if (this.#respectReducedMotion && isReducedMotionPreferred()) {
      this.#onFrame(this.#time);
      return;
    }
    this.#running = true;
    this.#lastTs = this.#now();
    this.#frameId = this.#raf(this.#tick);
  }

  pause(): void {
    this.#running = false;
    if (this.#frameId !== null) {
      this.#caf(this.#frameId);
      this.#frameId = null;
    }
  }

  toggle(): boolean {
    if (this.#running) {
      this.pause();
      return false;
    }
    this.start();
    return this.#running;
  }

  seek(next: number): void {
    if (this.#disposed) return;
    this.#time = wrapTime(next, this.#loopLength);
    this.#onFrame(this.#time);
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.pause();
  }

  [Symbol.dispose](): void {
    this.dispose();
  }
}

/** Create a `requestAnimationFrame` trajectory loop that respects `prefers-reduced-motion: reduce`. */
export function createTripsAnimator(options: TripsAnimatorOptions): TripsAnimator {
  return new TripsLoopController(options);
}

function isLayerDescriptor(value: unknown): value is DeckLayerDescriptor {
  return Boolean(value && typeof value === "object" && (value as DeckLayerDescriptor).__honuaDeckLayer === true);
}

function resolveDeckMap(target: DeckMapTarget): DeckMapLike {
  const map = "map" in target ? target.map : target;
  if (!map || typeof map.addControl !== "function") {
    throw new HonuaValidationError(
      "createDeckOverlay requires a MapLibre map or <honua-map> with an active map instance",
    );
  }
  return map;
}

function instantiateLayers(layers: readonly DeckLayerInput[], kit?: DeckLayerKit): unknown[] {
  return layers.map((entry) => {
    if (!isLayerDescriptor(entry)) return entry;
    const Ctor = kit?.[entry.type] ?? (entry.type === "QuadbinLayer" ? kit?.PolygonLayer : undefined);
    return Ctor ? new Ctor({ ...entry.props }) : entry;
  });
}

async function resolveOverlayCtor(explicit?: DeckOverlayCtor): Promise<DeckOverlayCtor> {
  if (explicit) return explicit;
  const pkg = "@deck.gl/mapbox";
  const mod = (await import(/* @vite-ignore */ pkg).catch(() => null)) as { MapboxOverlay?: DeckOverlayCtor } | null;
  if (!mod?.MapboxOverlay) {
    throw new HonuaCapabilityNotSupportedError(
      "deck.gl MapboxOverlay (install @deck.gl/mapbox or pass options.Overlay)",
      "deck",
      "overlay",
    );
  }
  return mod.MapboxOverlay;
}

/** Attach a deck.gl `MapboxOverlay` (`interleaved: true` by default) to a MapLibre map or `<honua-map>`. */
export async function createDeckOverlay(
  mapOrEl: DeckMapTarget,
  options: CreateDeckOverlayOptions = {},
): Promise<DeckOverlayHandle> {
  const map = resolveDeckMap(mapOrEl);
  const OverlayCtor = await resolveOverlayCtor(options.Overlay);
  let disposed = false;
  const overlay = new OverlayCtor({
    interleaved: options.interleaved ?? true,
    layers: instantiateLayers(options.initialLayers ?? [], options.layers),
    ...(options.onClick ? { onClick: options.onClick } : {}),
    ...(options.onHover ? { onHover: options.onHover } : {}),
  });
  map.addControl?.(overlay);
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    map.removeControl?.(overlay);
    overlay.finalize?.();
  };
  return {
    overlay,
    setLayers: (next) => {
      if (!disposed) overlay.setProps({ layers: instantiateLayers(next, options.layers) });
    },
    pickObject: (params) => (disposed || !overlay.pickObject ? null : (overlay.pickObject(params) ?? null)),
    dispose,
    [Symbol.dispose]: () => dispose(),
  };
}

function extractObjectId(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  const rec = value as Record<string, unknown>;
  const id = rec.id ?? (rec.properties as Record<string, unknown> | undefined)?.id;
  return id !== undefined && id !== null && String(id).length > 0 ? String(id) : null;
}

function syncDeckClickSelection<TSnap, TFeature>(
  context: DeckContextLike<TSnap, TFeature>,
  info: DeckPickingInfo,
  options: BindDeckOptions<TSnap, TFeature>,
): void {
  if (options.syncSelection === false || !context.selectFeature) return;
  const picked = info?.object;
  if (picked == null) {
    if (options.clearOnEmptyClick) context.selectFeature(null, { openDrawer: false });
    return;
  }
  if (options.resolveFeature) {
    context.selectFeature(options.resolveFeature(picked, context.getSnapshot()), { openDrawer: true });
    return;
  }
  if (typeof picked === "object" && (picked as Record<string, unknown>).type === "Feature") {
    context.selectFeature(picked as TFeature, { openDrawer: true });
    return;
  }
  const pickedId = extractObjectId(picked);
  const features = context.getVisibleFeatures?.({ followExtent: options.followExtent }) ?? [];
  const match = pickedId ? features.find((f) => extractObjectId(f) === pickedId) : undefined;
  context.selectFeature(match ?? (picked as TFeature), { openDrawer: true });
}

export type DeckLayerBuilder<TSnap = unknown, TFeature = unknown> = (
  snapshot: TSnap,
  features: readonly TFeature[],
) => readonly DeckLayerInput[];

export interface BindDeckConfig<TSnap = unknown, TFeature = unknown> extends BindDeckOptions<TSnap, TFeature> {
  readonly buildLayers: DeckLayerBuilder<TSnap, TFeature>;
}

/** Bind deck.gl layers to an `ExplorationContext`-shaped store with automatic re-renders and selection sync. */
export async function bindDeckToContext<TSnap = unknown, TFeature = unknown>(
  mapOrEl: DeckMapTarget,
  context: DeckContextLike<TSnap, TFeature>,
  config: DeckLayerBuilder<TSnap, TFeature> | BindDeckConfig<TSnap, TFeature>,
): Promise<DeckOverlayHandle> {
  const options: BindDeckOptions<TSnap, TFeature> = typeof config === "function" ? {} : config;
  const buildLayers = typeof config === "function" ? config : config.buildLayers;
  const getFeatures = (): readonly TFeature[] =>
    context.getVisibleFeatures?.({ followExtent: options.followExtent }) ?? [];

  const handle = await createDeckOverlay(mapOrEl, {
    ...options,
    initialLayers: buildLayers(context.getSnapshot(), getFeatures()),
    onClick: (info, event) => {
      options.onClick?.(info, event);
      syncDeckClickSelection(context, info, options);
    },
  });
  const unsub = context.subscribe(
    (snapshot) => handle.setLayers(buildLayers(snapshot, getFeatures())),
    options.signal ? { signal: options.signal } : undefined,
  );
  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    unsub();
    handle.dispose();
  };
  return {
    overlay: handle.overlay,
    setLayers: handle.setLayers,
    pickObject: handle.pickObject,
    dispose,
    [Symbol.dispose]: () => dispose(),
  };
}
