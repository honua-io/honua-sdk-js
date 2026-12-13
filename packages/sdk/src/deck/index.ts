import { HonuaCapabilityNotSupportedError, HonuaValidationError } from "../errors.js";
import { type HonuaPaletteName, resolvePalette, samplePalette } from "../style.js";

export type RgbaColor = readonly [number, number, number, number];
export type DeckPaletteInput = readonly string[] | HonuaPaletteName | string;
export type DeckLayerType = "ArcLayer" | "TripsLayer" | "H3HexagonLayer" | "QuadbinLayer" | "HexagonLayer";
export type DeckLayerCtor<T = unknown> = new (props: Record<string, unknown>) => T;

export interface DeckLayerDescriptor {
  readonly __honuaDeckLayer: true;
  readonly type: DeckLayerType;
  readonly props: Readonly<Record<string, unknown>>;
}

export type DeckLayerInput = DeckLayerDescriptor | Record<string, unknown>;

export interface DeckLayerKit {
  readonly ArcLayer?: DeckLayerCtor;
  readonly TripsLayer?: DeckLayerCtor;
  readonly H3HexagonLayer?: DeckLayerCtor;
  readonly QuadbinLayer?: DeckLayerCtor;
  readonly PolygonLayer?: DeckLayerCtor;
  readonly HexagonLayer?: DeckLayerCtor;
  readonly [name: string]: DeckLayerCtor | undefined;
}

export interface DeckPickingInfo {
  readonly object?: unknown;
  readonly index?: number;
  readonly layer?: { readonly id?: string };
  readonly coordinate?: readonly number[];
  readonly x?: number;
  readonly y?: number;
}

export interface DeckOverlayLike {
  setProps(props: Record<string, unknown>): void;
  pickObject?(params: { readonly x: number; readonly y: number; readonly radius?: number }): DeckPickingInfo | null;
  finalize?(): void;
}

export type DeckOverlayCtor = new (props: Record<string, unknown>) => DeckOverlayLike;

export interface DeckMapLike {
  addControl?(control: unknown, position?: string): unknown;
  removeControl?(control: unknown): unknown;
  getZoom?(): number;
}

export type DeckMapTarget = DeckMapLike | { readonly map: DeckMapLike | null };

export interface DeckContextLike<TSnap = unknown, TFeature = unknown> {
  subscribe(listener: (snapshot: TSnap) => void, options?: { readonly signal?: AbortSignal }): () => void;
  getSnapshot(): TSnap;
  getVisibleFeatures?(options?: {
    readonly followExtent?: boolean;
    readonly ignoreFilters?: boolean;
  }): readonly TFeature[];
  selectFeature?(feature: TFeature | null, options?: { readonly openDrawer?: boolean }): void;
}

interface SharedDeckLayerOptions {
  readonly id?: string;
  readonly palette?: DeckPaletteInput;
  readonly alpha?: number;
  readonly pickable?: boolean;
  readonly LayerCtor?: DeckLayerCtor;
  readonly layers?: DeckLayerKit;
  readonly props?: Readonly<Record<string, unknown>>;
}

export interface ArcLayerOptions<T = Record<string, unknown>> extends SharedDeckLayerOptions {
  readonly data: readonly T[];
  readonly getSourcePosition: (d: T) => readonly number[];
  readonly getTargetPosition: (d: T) => readonly number[];
  readonly valueField?: string;
  readonly width?: number | ((d: T) => number);
  readonly greatCircle?: boolean;
  readonly tilt?: number;
}

export interface TripsLayerOptions<T = Record<string, unknown>> extends SharedDeckLayerOptions {
  readonly data: readonly T[];
  readonly getPath: (d: T) => readonly (readonly number[])[];
  readonly getTimestamps: (d: T) => readonly number[];
  readonly currentTime: number;
  readonly trailLength?: number;
  readonly width?: number | ((d: T) => number);
  readonly fadeTrail?: boolean;
}

export interface H3LayerOptions<T = Record<string, unknown>> extends SharedDeckLayerOptions {
  readonly data: readonly T[];
  readonly getHexagon?: (d: T) => string;
  readonly valueField: string;
  readonly extruded?: boolean;
  readonly elevationScale?: number;
}

export interface QuadbinLayerOptions<T = Record<string, unknown>> extends SharedDeckLayerOptions {
  readonly data: readonly T[];
  readonly getQuadbin?: (d: T) => string | bigint;
  readonly valueField: string;
  readonly extruded?: boolean;
  readonly elevationScale?: number;
}

export interface HexbinLayerOptions<T = Record<string, unknown>> extends SharedDeckLayerOptions {
  readonly data: readonly T[];
  readonly getPosition?: (d: T) => readonly number[];
  readonly radius?: number;
  readonly extruded?: boolean;
  readonly elevationScale?: number;
  readonly coverage?: number;
}

export interface TripsAnimatorOptions {
  readonly loopLength: number;
  readonly speed?: number;
  readonly initialTime?: number;
  readonly onFrame: (time: number) => void;
  readonly respectReducedMotion?: boolean;
  readonly raf?: (cb: FrameRequestCallback) => number;
  readonly caf?: (handle: number) => void;
  readonly now?: () => number;
}

export interface TripsAnimator extends Disposable {
  readonly currentTime: number;
  readonly running: boolean;
  start(): void;
  pause(): void;
  toggle(): boolean;
  seek(time: number): void;
  dispose(): void;
}

export interface CreateDeckOverlayOptions {
  readonly interleaved?: boolean;
  readonly layers?: DeckLayerKit;
  readonly initialLayers?: readonly DeckLayerInput[];
  readonly Overlay?: DeckOverlayCtor;
  readonly onClick?: (info: DeckPickingInfo, event?: unknown) => void;
  readonly onHover?: (info: DeckPickingInfo, event?: unknown) => void;
}

export interface DeckOverlayHandle extends Disposable {
  readonly overlay: DeckOverlayLike;
  setLayers(layers: readonly DeckLayerInput[]): void;
  pickObject(params: { readonly x: number; readonly y: number; readonly radius?: number }): DeckPickingInfo | null;
  dispose(): void;
}

export interface BindDeckOptions<TSnap = unknown, TFeature = unknown> extends CreateDeckOverlayOptions {
  readonly followExtent?: boolean;
  readonly syncSelection?: boolean;
  readonly clearOnEmptyClick?: boolean;
  readonly resolveFeature?: (picked: unknown, snapshot: TSnap) => TFeature | null;
  readonly signal?: AbortSignal;
}

const DEFAULT_FALLBACK_RGBA: RgbaColor = [148, 163, 184, 255];

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

/** Convert a `#rgb`, `#rgba`, `#rrggbb`, or `#rrggbbaa` hex string into a deck.gl `[r, g, b, a]` tuple. */
export function hexToRgba(hex: string, alpha?: number): RgbaColor {
  const clean = hex.trim().replace(/^#/, "");
  const fallbackAlpha = alpha === undefined ? 255 : clampByte(alpha);
  if (/^[0-9a-f]{3,4}$/i.test(clean)) {
    const r = Number.parseInt(clean[0] + clean[0], 16);
    const g = Number.parseInt(clean[1] + clean[1], 16);
    const b = Number.parseInt(clean[2] + clean[2], 16);
    const a = alpha !== undefined ? fallbackAlpha : clean.length === 4 ? Number.parseInt(clean[3] + clean[3], 16) : 255;
    return [r, g, b, a];
  }
  if (/^[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(clean)) {
    const r = Number.parseInt(clean.slice(0, 2), 16);
    const g = Number.parseInt(clean.slice(2, 4), 16);
    const b = Number.parseInt(clean.slice(4, 6), 16);
    const a = alpha !== undefined ? fallbackAlpha : clean.length === 8 ? Number.parseInt(clean.slice(6, 8), 16) : 255;
    return [r, g, b, a];
  }
  return [DEFAULT_FALLBACK_RGBA[0], DEFAULT_FALLBACK_RGBA[1], DEFAULT_FALLBACK_RGBA[2], fallbackAlpha];
}

/** Resolve any Honua named palette (or hex array) into deck.gl `[r, g, b, a]` color tuples. */
export function paletteToRgba(palette?: DeckPaletteInput, count?: number, alpha = 255): readonly RgbaColor[] {
  const hexes = resolvePalette(palette);
  const sampled = count !== undefined ? samplePalette(hexes, count) : hexes;
  return sampled.map((c) => hexToRgba(c, alpha));
}

/** Map a MapLibre zoom level (`0–22`) to an H3 resolution (`0–11`), clamped to `[minRes, maxRes]`. */
export function resolveH3Resolution(
  zoom: number,
  opts?: { readonly minRes?: number; readonly maxRes?: number; readonly offset?: number },
): number {
  const minRes = opts?.minRes ?? 0;
  const maxRes = opts?.maxRes ?? 11;
  const offset = opts?.offset ?? 0;
  const safeZoom = Number.isFinite(zoom) ? Math.max(0, zoom) : 0;
  return Math.max(minRes, Math.min(maxRes, Math.floor(safeZoom / 2) + offset));
}

export interface QuadbinTile {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

function parseQuadbinIndex(cell: string | bigint): bigint {
  if (typeof cell === "bigint") return cell;
  const clean = cell.trim();
  if (/^0x/i.test(clean)) return BigInt(clean);
  if (/^[0-9a-f]{15,16}$/i.test(clean)) return BigInt(`0x${clean}`);
  return BigInt(clean);
}

/** Encode a Web Mercator `{ x, y, z }` tile (`z` in `0..26`) into a 64-bit Quadbin index. */
export function tileToQuadbin(x: number, y: number, z: number): bigint {
  if (!Number.isInteger(z) || z < 0 || z > 26) {
    throw new HonuaValidationError(`Quadbin resolution z must be an integer in 0..26 (got ${z})`);
  }
  let q = 0n;
  for (let i = 0; i < z; i += 1) {
    if ((x >> i) & 1) q |= 1n << BigInt(2 * i);
    if ((y >> i) & 1) q |= 1n << BigInt(2 * i + 1);
  }
  const shift = BigInt(52 - 2 * z);
  const trailing = shift > 0n ? (1n << shift) - 1n : 0n;
  const header = (0x480n | BigInt(z)) << 52n;
  return header | (q << shift) | trailing;
}

/** Decode a 64-bit Quadbin cell (`bigint` or hex string) into its `{ x, y, z }` tile coordinates. */
export function quadbinToTile(cell: string | bigint): QuadbinTile {
  const index = parseQuadbinIndex(cell);
  const z = Number((index >> 52n) & 0x1fn);
  if (z > 26) {
    throw new HonuaValidationError(`Invalid Quadbin resolution z=${z}`);
  }
  const shift = BigInt(52 - 2 * z);
  const q = (index & 0x000fffffffffffffn) >> shift;
  let x = 0;
  let y = 0;
  for (let i = 0; i < z; i += 1) {
    if ((q >> BigInt(2 * i)) & 1n) x |= 1 << i;
    if ((q >> BigInt(2 * i + 1)) & 1n) y |= 1 << i;
  }
  return { x, y, z };
}

/** Decode a Quadbin cell (`bigint` or hex string) into a WGS84 `[west, south, east, north]` bounding box. */
export function quadbinToBBox(cell: string | bigint): readonly [number, number, number, number] {
  const { x, y, z } = quadbinToTile(cell);
  const n = 2 ** z;
  const west = (x / n) * 360 - 180;
  const east = ((x + 1) / n) * 360 - 180;
  const north = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
  const south = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 1)) / n))) * 180) / Math.PI;
  return [west, south, east, north];
}

function readDatumField(datum: unknown, field: string): unknown {
  if (!datum || typeof datum !== "object") return undefined;
  const rec = datum as Record<string, unknown>;
  if (field in rec) return rec[field];
  const props = rec.properties;
  if (props && typeof props === "object" && field in (props as Record<string, unknown>)) {
    return (props as Record<string, unknown>)[field];
  }
  return undefined;
}

function readNumericField(datum: unknown, field: string): number {
  const raw = readDatumField(datum, field);
  const n = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(n) ? n : 0;
}

function buildValueColorAccessor<T>(
  data: readonly T[],
  field: string,
  ramp: readonly RgbaColor[],
): (d: T) => RgbaColor {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const item of data) {
    const v = readNumericField(item, field);
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const span = Number.isFinite(min) && Number.isFinite(max) && max > min ? max - min : 0;
  const lastIdx = Math.max(0, ramp.length - 1);
  return (d: T): RgbaColor => {
    if (ramp.length === 0) return DEFAULT_FALLBACK_RGBA;
    if (span === 0) return ramp[Math.floor(lastIdx / 2)];
    const t = Math.max(0, Math.min(1, (readNumericField(d, field) - min) / span));
    return ramp[Math.min(lastIdx, Math.round(t * lastIdx))];
  };
}

function isLayerDescriptor(value: unknown): value is DeckLayerDescriptor {
  return Boolean(value && typeof value === "object" && (value as DeckLayerDescriptor).__honuaDeckLayer === true);
}

function buildLayer(
  type: DeckLayerType,
  props: Record<string, unknown>,
  LayerCtor?: DeckLayerCtor,
  layers?: DeckLayerKit,
): DeckLayerInput {
  const Ctor = LayerCtor ?? layers?.[type];
  if (Ctor) return new Ctor(props) as Record<string, unknown>;
  return { __honuaDeckLayer: true, type, props };
}

/** Build a deck.gl `ArcLayer` descriptor or instance for 3D origin-destination flows. */
export function arcLayer<T = Record<string, unknown>>(options: ArcLayerOptions<T>): DeckLayerInput {
  const ramp = paletteToRgba(options.palette ?? "ink-vermilion", undefined, options.alpha ?? 220);
  const colorByValue = options.valueField ? buildValueColorAccessor(options.data, options.valueField, ramp) : null;
  const props: Record<string, unknown> = {
    id: options.id ?? "honua-arc-layer",
    data: options.data,
    getSourcePosition: options.getSourcePosition,
    getTargetPosition: options.getTargetPosition,
    getSourceColor: colorByValue ?? ramp[0] ?? DEFAULT_FALLBACK_RGBA,
    getTargetColor: colorByValue ?? ramp[ramp.length - 1] ?? DEFAULT_FALLBACK_RGBA,
    getWidth: typeof options.width === "function" ? options.width : () => options.width ?? 2,
    greatCircle: options.greatCircle ?? false,
    ...(options.tilt !== undefined ? { getTilt: options.tilt } : {}),
    pickable: options.pickable ?? true,
    ...options.props,
  };
  return buildLayer("ArcLayer", props, options.LayerCtor, options.layers);
}

/** Build a deck.gl `TripsLayer` descriptor or instance for GPU animated trajectories. */
export function tripsLayer<T = Record<string, unknown>>(options: TripsLayerOptions<T>): DeckLayerInput {
  const ramp = paletteToRgba(options.palette ?? "cyan-glow", undefined, options.alpha ?? 235);
  const color = ramp[ramp.length - 1] ?? DEFAULT_FALLBACK_RGBA;
  const props: Record<string, unknown> = {
    id: options.id ?? "honua-trips-layer",
    data: options.data,
    getPath: options.getPath,
    getTimestamps: options.getTimestamps,
    currentTime: options.currentTime,
    trailLength: options.trailLength ?? 180,
    fadeTrail: options.fadeTrail ?? true,
    getColor: color,
    getWidth: typeof options.width === "function" ? options.width : (options.width ?? 2),
    widthMinPixels: typeof options.width === "number" ? options.width : 2,
    pickable: options.pickable ?? false,
    ...options.props,
  };
  return buildLayer("TripsLayer", props, options.LayerCtor, options.layers);
}

/** Build a deck.gl `H3HexagonLayer` descriptor or instance for H3 spatial index cells. */
export function h3Layer<T = Record<string, unknown>>(options: H3LayerOptions<T>): DeckLayerInput {
  const ramp = paletteToRgba(options.palette ?? "marine-phosphor", undefined, options.alpha ?? 215);
  const getHexagon =
    options.getHexagon ??
    ((d: T) => String(readDatumField(d, "h3") ?? readDatumField(d, "hexagon") ?? readDatumField(d, "index") ?? ""));
  const extruded = options.extruded ?? false;
  const props: Record<string, unknown> = {
    id: options.id ?? "honua-h3-layer",
    data: options.data,
    getHexagon,
    getFillColor: buildValueColorAccessor(options.data, options.valueField, ramp),
    filled: true,
    wireframe: false,
    extruded,
    elevationScale: options.elevationScale ?? 1,
    ...(extruded ? { getElevation: (d: T) => readNumericField(d, options.valueField) } : {}),
    pickable: options.pickable ?? true,
    ...options.props,
  };
  return buildLayer("H3HexagonLayer", props, options.LayerCtor, options.layers);
}

/** Build a deck.gl `QuadbinLayer` descriptor or instance for quadbin spatial index cells. */
export function quadbinLayer<T = Record<string, unknown>>(options: QuadbinLayerOptions<T>): DeckLayerInput {
  const ramp = paletteToRgba(options.palette ?? "alpine-slate", undefined, options.alpha ?? 215);
  const getQuadbin =
    options.getQuadbin ?? ((d: T) => String(readDatumField(d, "quadbin") ?? readDatumField(d, "index") ?? ""));
  const extruded = options.extruded ?? false;
  const props: Record<string, unknown> = {
    id: options.id ?? "honua-quadbin-layer",
    data: options.data,
    getQuadbin,
    getPolygon: (d: T) => {
      const [w, s, e, n] = quadbinToBBox(getQuadbin(d));
      return [
        [w, s],
        [e, s],
        [e, n],
        [w, n],
        [w, s],
      ];
    },
    getFillColor: buildValueColorAccessor(options.data, options.valueField, ramp),
    filled: true,
    extruded,
    elevationScale: options.elevationScale ?? 1,
    ...(extruded ? { getElevation: (d: T) => readNumericField(d, options.valueField) } : {}),
    pickable: options.pickable ?? true,
    ...options.props,
  };
  return buildLayer("QuadbinLayer", props, options.LayerCtor, options.layers);
}

function defaultGetPosition(datum: unknown): readonly number[] {
  if (!datum || typeof datum !== "object") return [0, 0];
  const rec = datum as Record<string, unknown>;
  if (Array.isArray(rec.position)) return rec.position as readonly number[];
  const geom = rec.geometry as { type?: string; coordinates?: unknown } | undefined;
  if (geom?.type === "Point" && Array.isArray(geom.coordinates)) return geom.coordinates as readonly number[];
  const lng = Number(rec.lng ?? rec.lon ?? rec.longitude ?? 0);
  const lat = Number(rec.lat ?? rec.latitude ?? 0);
  return [Number.isFinite(lng) ? lng : 0, Number.isFinite(lat) ? lat : 0];
}

/** Build a deck.gl `HexagonLayer` descriptor or instance for GPU point-cloud hexagon aggregation. */
export function hexbinLayer<T = Record<string, unknown>>(options: HexbinLayerOptions<T>): DeckLayerInput {
  const props: Record<string, unknown> = {
    id: options.id ?? "honua-hexbin-layer",
    data: options.data,
    getPosition: options.getPosition ?? (defaultGetPosition as (d: T) => readonly number[]),
    radius: options.radius ?? 500,
    colorRange: paletteToRgba(options.palette ?? "parchment-ochre", undefined, options.alpha ?? 220),
    extruded: options.extruded ?? true,
    elevationScale: options.elevationScale ?? 4,
    coverage: options.coverage ?? 0.88,
    pickable: options.pickable ?? true,
    ...options.props,
  };
  return buildLayer("HexagonLayer", props, options.LayerCtor, options.layers);
}

function isReducedMotionPreferred(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** Create a `requestAnimationFrame` trajectory loop that respects `prefers-reduced-motion: reduce`. */
export function createTripsAnimator(options: TripsAnimatorOptions): TripsAnimator {
  const loopLength = Math.max(1, options.loopLength);
  const speed = options.speed ?? 60;
  const respectReducedMotion = options.respectReducedMotion ?? true;
  const raf = options.raf ?? ((cb: FrameRequestCallback) => globalThis.requestAnimationFrame(cb));
  const caf = options.caf ?? ((id: number) => globalThis.cancelAnimationFrame(id));
  const now = options.now ?? (() => performance.now());

  let time = (((options.initialTime ?? 0) % loopLength) + loopLength) % loopLength;
  let running = false;
  let disposed = false;
  let frameId: number | null = null;
  let lastTs = 0;

  const tick = (ts: number): void => {
    if (!running || disposed) return;
    const dt = Math.max(0, (ts - lastTs) / 1000);
    lastTs = ts;
    time = (time + dt * speed) % loopLength;
    options.onFrame(time);
    frameId = raf(tick);
  };

  const pause = (): void => {
    running = false;
    if (frameId !== null) {
      caf(frameId);
      frameId = null;
    }
  };

  const start = (): void => {
    if (disposed || running) return;
    if (respectReducedMotion && isReducedMotionPreferred()) {
      options.onFrame(time);
      return;
    }
    running = true;
    lastTs = now();
    frameId = raf(tick);
  };

  const seek = (next: number): void => {
    if (disposed) return;
    time = ((next % loopLength) + loopLength) % loopLength;
    options.onFrame(time);
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    pause();
  };

  return {
    get currentTime() {
      return time;
    },
    get running() {
      return running;
    },
    start,
    pause,
    toggle() {
      if (running) {
        pause();
        return false;
      }
      start();
      return running;
    },
    seek,
    dispose,
    [Symbol.dispose]() {
      dispose();
    },
  };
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
    if (!Ctor) return entry;
    return new Ctor({ ...entry.props });
  });
}

/** Attach a deck.gl `MapboxOverlay` (`interleaved: true` by default) to a MapLibre map or `<honua-map>`. */
export async function createDeckOverlay(
  mapOrEl: DeckMapTarget,
  options: CreateDeckOverlayOptions = {},
): Promise<DeckOverlayHandle> {
  const map = resolveDeckMap(mapOrEl);
  let OverlayCtor = options.Overlay;
  if (!OverlayCtor) {
    const pkg = "@deck.gl/mapbox";
    const mod = (await import(/* @vite-ignore */ pkg).catch(() => null)) as { MapboxOverlay?: DeckOverlayCtor } | null;
    OverlayCtor = mod?.MapboxOverlay;
  }
  if (!OverlayCtor) {
    throw new HonuaCapabilityNotSupportedError(
      "deck.gl MapboxOverlay (install @deck.gl/mapbox or pass options.Overlay)",
      "deck",
      "overlay",
    );
  }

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
    setLayers(next) {
      if (!disposed) overlay.setProps({ layers: instantiateLayers(next, options.layers) });
    },
    pickObject(params) {
      if (disposed || !overlay.pickObject) return null;
      return overlay.pickObject(params) ?? null;
    },
    dispose,
    [Symbol.dispose]() {
      dispose();
    },
  };
}

function extractObjectId(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  const rec = value as Record<string, unknown>;
  const id = rec.id ?? (rec.properties as Record<string, unknown> | undefined)?.id;
  return id !== undefined && id !== null && String(id).length > 0 ? String(id) : null;
}

/** Bind deck.gl layers to an `ExplorationContext`-shaped store with automatic re-renders and selection sync. */
export async function bindDeckToContext<TSnap = unknown, TFeature = unknown>(
  mapOrEl: DeckMapTarget,
  context: DeckContextLike<TSnap, TFeature>,
  buildLayers: (snapshot: TSnap, features: readonly TFeature[]) => readonly DeckLayerInput[],
  options: BindDeckOptions<TSnap, TFeature> = {},
): Promise<DeckOverlayHandle> {
  const getFeatures = (): readonly TFeature[] =>
    context.getVisibleFeatures?.({ followExtent: options.followExtent }) ?? [];

  const handle = await createDeckOverlay(mapOrEl, {
    ...options,
    initialLayers: buildLayers(context.getSnapshot(), getFeatures()),
    onClick(info, event) {
      options.onClick?.(info, event);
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
      if (pickedId) {
        const match = getFeatures().find((f) => extractObjectId(f) === pickedId);
        if (match !== undefined) {
          context.selectFeature(match, { openDrawer: true });
          return;
        }
      }
      context.selectFeature(picked as TFeature, { openDrawer: true });
    },
  });

  const unsub = context.subscribe(
    (snapshot) => {
      handle.setLayers(buildLayers(snapshot, getFeatures()));
    },
    options.signal ? { signal: options.signal } : undefined,
  );

  const origDispose = handle.dispose;
  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    unsub();
    origDispose();
  };

  return {
    overlay: handle.overlay,
    setLayers: handle.setLayers,
    pickObject: handle.pickObject,
    dispose,
    [Symbol.dispose]() {
      dispose();
    },
  };
}
