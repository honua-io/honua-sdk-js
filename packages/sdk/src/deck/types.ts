import type { HonuaPaletteName } from "../style.js";

export type RgbaColor = readonly [number, number, number, number];
export type DeckPaletteInput = readonly string[] | HonuaPaletteName | string;
export type DeckLayerType = "ArcLayer" | "TripsLayer" | "H3HexagonLayer" | "QuadbinLayer" | "HexagonLayer";
export type DeckLayerCtor<T = unknown> = new (...args: never[]) => T;

export interface DeckLayerDescriptor {
  readonly __honuaDeckLayer: true;
  readonly type: DeckLayerType;
  readonly props: Readonly<Record<string, unknown>>;
}

export type DeckLayerInput = DeckLayerDescriptor | object;

export interface DeckLayerKit {
  readonly ArcLayer?: DeckLayerCtor;
  readonly TripsLayer?: DeckLayerCtor;
  readonly H3HexagonLayer?: DeckLayerCtor;
  readonly QuadbinLayer?: DeckLayerCtor;
  readonly PolygonLayer?: DeckLayerCtor;
  readonly HexagonLayer?: DeckLayerCtor;
}

export interface DeckPickingInfo {
  readonly object?: unknown;
  readonly index?: number;
  readonly layer?: { readonly id?: string } | null;
  readonly coordinate?: readonly number[];
  readonly x?: number;
  readonly y?: number;
}

export interface DeckOverlayLike {
  setProps(props: object): void;
  pickObject?(params: {
    readonly x: number;
    readonly y: number;
    readonly radius?: number;
  }): DeckPickingInfo | null | undefined;
  finalize?(): void;
}

export type DeckOverlayCtor<T extends DeckOverlayLike = DeckOverlayLike> = new (...args: never[]) => T;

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

export interface SharedDeckLayerOptions {
  readonly id?: string;
  readonly palette?: DeckPaletteInput;
  readonly alpha?: number;
  readonly pickable?: boolean;
  /** Receives the number of rows left out because they have no value or no position. */
  readonly onRowsSkipped?: (count: number) => void;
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

export interface QuadbinTile {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}
