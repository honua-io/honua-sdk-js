import type { SnappingConfig } from "../contract/edit-snapping.js";
import type { FeatureId, Query } from "../contract/index.js";
import type { HonuaTypedFeature } from "../core/types.js";
import type { HonuaHitTestOptions, HonuaHitTestResult, HonuaPointerInput } from "../interactions/index.js";
import type { HonuaMapDocument, HonuaMapDocumentLegendEntry } from "../runtime/index.js";
import type { HonuaLayerSpecification } from "../style/index.js";
import type { HonuaExportKind } from "./export.js";

export type HonuaComponentStatus = "idle" | "loading" | "ready" | "error" | "unsupported";

/**
 * Caller-supplied messages for `<honua-locate-control>`.
 *
 * The control keeps its legacy English defaults when no messages are
 * supplied, while applications can provide a complete locale without
 * replacing the element's rendering or event behavior.
 */
export interface HonuaLocateControlMessages {
  readonly actionLabel?: string;
  readonly status?: Partial<Readonly<Record<HonuaComponentStatus, string>>>;
  readonly initial?: string;
  readonly requesting?: string;
  readonly unavailable?: string;
  readonly applied?: string;
  readonly error?: (error: unknown) => string;
  /** Button label while `track` is set and no watch is running. */
  readonly trackLabel?: string;
  /** Button label while a position watch is running. */
  readonly stopTrackingLabel?: string;
  /** Status while a position watch is running. */
  readonly tracking?: string;
  /** Status when the user or browser denied location permission. */
  readonly denied?: string;
  /** Status when the device could not determine a position. */
  readonly positionUnavailable?: string;
  /** Status when no position arrived in time. */
  readonly timeout?: string;
}

/** A located position in WGS84 longitude/latitude. */
export interface HonuaLocatePosition {
  readonly longitude: number;
  readonly latitude: number;
  /** Horizontal accuracy radius in metres, when the position source reports one. */
  readonly accuracy?: number;
  /** When the position was determined, in epoch milliseconds. */
  readonly timestamp?: number;
}

/** Why a geolocation request failed, from the browser's error code. */
export type HonuaLocateFailureReason = "denied" | "unavailable" | "timeout";

/** Detail of the `honua-locate-position` event, fired for every position fix. */
export interface HonuaLocatePositionDetail {
  readonly position: HonuaLocatePosition;
  /** Whether the fix came from a running position watch. */
  readonly tracking: boolean;
}

/**
 * Minimal duck-typed subset of `maplibre-gl.Map` that elements draw GeoJSON
 * overlays through: `<honua-measurement>`'s sketch and `<honua-locate-control>`'s
 * position marker and accuracy ring. Any MapLibre `Map` satisfies it.
 */
export interface HonuaOverlayMap {
  addSource?(id: string, source: unknown): void;
  getSource?(id: string): unknown;
  addLayer?(layer: unknown, beforeId?: string): void;
  getLayer?(id: string): unknown;
  removeLayer?(id: string): void;
  removeSource?(id: string): void;
}

/**
 * Caller-supplied messages for `<honua-editor>`.
 *
 * Status values remain stable in the component model and events, while this
 * surface lets an application provide localized text for the rendered status
 * and the generic read-only explanation. A formatter receives the model's
 * reason so a locale can retain useful source-specific context.
 */
export interface HonuaEditorMessages {
  readonly status?: Partial<Readonly<Record<HonuaComponentStatus, string>>>;
  readonly readOnlyReason?: string | ((reason: string | undefined) => string);
}

/** Caller-supplied messages for `<honua-bookmarks>`. */
export interface HonuaBookmarksMessages {
  readonly status?: Partial<Readonly<Record<HonuaComponentStatus, string>>>;
  readonly empty?: string;
  readonly homeLabel?: string;
}

/** Caller-supplied messages for `<honua-map>`. */
export interface HonuaMapMessages {
  readonly controlsLabel?: string;
  readonly zoomInLabel?: string;
  readonly zoomOutLabel?: string;
  readonly zoomLabel?: string;
  readonly visibleLayers?: string | ((count: number) => string);
  readonly noCenter?: string;
  readonly loadingPackage?: string;
  readonly noPackage?: string;
  readonly invalidPackage?: string;
}

/** Caller-supplied labels and empty-state text for `<honua-layer-list>`. */
export interface HonuaLayerListMessages {
  readonly label?: string;
  readonly noLayers?: string;
  readonly opacityLabel?: string;
  readonly opacityValue?: string | ((percent: number) => string);
  readonly moveUpLabel?: string;
  readonly moveDownLabel?: string;
}

/** Caller-supplied labels and empty-state text for `<honua-legend>`. */
export interface HonuaLegendMessages {
  readonly label?: string;
  readonly noLegend?: string;
}

export interface HonuaSearchMessages {
  readonly label?: string;
  readonly placeholder?: string;
  readonly submitLabel?: string;
  readonly suggestionsLabel?: string | ((label: string) => string);
  readonly noResults?: (query: string) => string;
  readonly suggestionsUnavailable?: string;
  readonly geocodingFailed?: string | ((error: unknown) => string);
}

export interface HonuaFeatureEditorMessages {
  readonly label?: string;
  readonly status?: Partial<Readonly<Record<string, string>>>;
  readonly unsaved?: string;
  readonly noWorkflow?: string;
  readonly noFields?: string;
  readonly operationsLabel?: (label: string) => string;
  readonly operationLabels?: Partial<Readonly<Record<"create" | "update" | "delete", string>>>;
  readonly conflictLabel?: string;
  readonly conflictChoices?: Partial<Readonly<Record<string, string>>>;
  readonly attributesLabel?: string | ((subtypeName: string | undefined) => string);
  readonly selectPlaceholder?: string;
  readonly noneLabel?: string;
  readonly readOnlyHint?: string;
  readonly requiredHint?: string;
  readonly notNullableHint?: string;
  readonly subtypeHint?: string;
  readonly geometryLabel?: string;
  readonly sketchToolsLabel?: (label: string) => string;
  readonly toolLabels?: Partial<Readonly<Record<string, string>>>;
  readonly geometryJsonLabel?: string;
  readonly geometryPlaceholder?: string;
  readonly applyGeometry?: string;
  readonly clearGeometry?: string;
  readonly attachmentsLabel?: string;
  readonly attachmentsUnsupported?: string;
  readonly noAttachments?: string;
  readonly addAttachment?: string;
  readonly validation?: (fieldCount: number) => string;
  readonly validationDraft?: string;
  readonly editActionsLabel?: string;
  readonly submit?: string;
  readonly deleteFeature?: string;
  readonly retry?: string;
  readonly undo?: string;
  readonly redo?: string;
  readonly revert?: string;
  readonly cancel?: string;
}

export interface HonuaChartMessages {
  readonly label?: string;
  readonly noData?: string;
}

export interface HonuaBasemapControlMessages {
  readonly label?: string;
  readonly groupLabel?: string;
  readonly status?: Partial<Readonly<Record<"ready" | "unsupported", string>>>;
  readonly unsupported?: string;
  readonly unavailable?: string;
}

export interface HonuaMeasurementMessages {
  readonly label?: string;
  readonly modeLabel?: Partial<Readonly<Record<"off" | "distance" | "area", string>>>;
  readonly ready?: string;
  readonly waitingForMap?: string;
  readonly finish?: string;
  readonly cancel?: string;
  readonly modeGroupLabel?: (label: string) => string;
  readonly startDistance?: string;
  readonly startArea?: string;
  readonly distance?: (value: string, finished: boolean) => string;
  readonly area?: (value: string, finished: boolean) => string;
  readonly vertexDistance?: (count: number) => string;
  readonly vertexArea?: (count: number) => string;
  /** Status when an area outline crosses itself and has no single enclosed area. */
  readonly invalidArea?: string;
  readonly offStatus?: string;
  readonly hintOff?: string;
  readonly hintActive?: string;
}

// ── <honua-time-slider> (issue #959) ─────────────────────────────────────

/** A half-open `[start, end)` time window in epoch milliseconds. */
export interface HonuaTimeSliderWindow {
  readonly start: number;
  readonly end: number;
}

/**
 * Minimal duck-typed subset of the temporal playback controller required by
 * `<honua-time-slider>`.
 *
 * The controller `createTemporalPlayback()` (`@honua/sdk-js/map`, issue #497)
 * returns satisfies this interface, and so does any host-owned object with the
 * same shape — the element never imports the controller module, which keeps
 * the component kit's bundle free of the map entrypoint's closure (the same
 * duck-typing posture `HonuaMeasurementMap` uses for `maplibre-gl.Map`).
 *
 * The optional members are the ones added alongside this element: a controller
 * that predates them (or a host-supplied stand-in that omits them) still binds,
 * and the element degrades by deriving the step from the current window length
 * and hiding the speed control rather than rendering an affordance that would
 * do nothing.
 */
export interface HonuaTimeSliderPlayback {
  readonly playing: boolean;
  /** The window currently applied to the map. */
  readonly window: HonuaTimeSliderWindow;
  /** The full playable extent. */
  readonly extent: HonuaTimeSliderWindow;
  /** How far one step moves the window. Falls back to the window length. */
  readonly stepMs?: number;
  /** Current playback rate multiplier. */
  readonly speed?: number;
  play(): void;
  pause(): void;
  scrub(time: number): void;
  /** Move one step forward (`1`) or backward (`-1`). */
  step?(direction?: 1 | -1): void;
  /** Change the playback rate multiplier. Absent means the element hides the speed control. */
  setSpeed?(multiplier: number): void;
  /** Change the window length, keeping the current start. Absent means the element hides window presets. */
  setWindow?(windowMs: number): void;
  on(type: "tick", listener: (event: { window: HonuaTimeSliderWindow }) => void): { remove(): void };
  on(type: "play" | "pause" | "end", listener: () => void): { remove(): void };
  on(type: "error", listener: (error: unknown) => void): { remove(): void };
}

/**
 * Caller-supplied messages for `<honua-time-slider>`.
 *
 * Every user-visible string has an English default so the element is usable
 * without a message source, and every one of them is overridable so an
 * application can supply a complete locale without replacing the rendering or
 * the event contract.
 */
export interface HonuaTimeSliderMessages {
  readonly label?: string;
  readonly play?: string;
  readonly pause?: string;
  readonly stepBackward?: string;
  readonly stepForward?: string;
  readonly speedLabel?: string;
  readonly speedOption?: (multiplier: number) => string;
  readonly sliderLabel?: (label: string) => string;
  readonly transportGroupLabel?: (label: string) => string;
  readonly status?: Partial<Readonly<Record<HonuaComponentStatus, string>>>;
  /** Formats one instant for the window readout and `aria-valuetext`. */
  readonly instant?: (epochMs: number) => string;
  /** Formats the `[start, end)` window readout from two formatted instants. */
  readonly window?: (start: string, end: string) => string;
  /** Shown in place of the window readout while no playback controller is bound. */
  readonly noPlayback?: string;
  /** Shown when the host declares the source has no usable temporal metadata. */
  readonly unavailable?: (reason: string) => string;
  /** Keyboard hint rendered under the transport controls. */
  readonly hint?: string;
  /** Accessible name of the window preset control. */
  readonly windowPresetLabel?: string;
  /** Names one window preset option; `"all"` is the whole-extent state. */
  readonly windowPresetOption?: (preset: HonuaTimeSliderWindowPreset) => string;
  /** Screen-reader summary of the histogram for the current window. */
  readonly histogramSummary?: (windowCount: number, totalCount: number) => string;
}

/**
 * A window-length preset offered by `<honua-time-slider>`: a fixed window
 * length in milliseconds, or `"all"` for one window spanning the whole extent.
 */
export type HonuaTimeSliderWindowPreset = number | "all";

/** One histogram bucket drawn behind the time slider track. */
export interface HonuaTimeSliderHistogramBin {
  readonly start: number;
  readonly end: number;
  readonly count: number;
}

/**
 * Supplies histogram counts on demand: receives equal-width buckets spanning
 * the playback extent and returns one non-negative count per bucket, in order.
 * The signal aborts when the extent, the counter, or the binding changes.
 */
export type HonuaTimeSliderHistogramCounter = (
  buckets: readonly HonuaTimeSliderWindow[],
  signal: AbortSignal,
) => readonly number[] | Promise<readonly number[]>;

/** Detail of the `honua-time-histogram-change` event. */
export interface HonuaTimeHistogramChangeDetail {
  readonly bins: readonly HonuaTimeSliderHistogramBin[];
  /** Present when the count callback failed or returned unusable counts. */
  readonly error?: unknown;
}

/** Detail of the `honua-time-change` event: the window moved. */
export interface HonuaTimeChangeDetail {
  readonly window: HonuaTimeSliderWindow;
  /** Window-start position within the scrubbable range, 0..1. */
  readonly progress: number;
  readonly playing: boolean;
  readonly speed: number;
  readonly status: HonuaComponentStatus;
  /** What moved the window. `"tick"` is the controller's own frame timer. */
  readonly source: "tick" | "scrub" | "step" | "keyboard" | "preset";
  /** The configured preset matching the current window length, when one does. */
  readonly preset?: HonuaTimeSliderWindowPreset;
}

/** Detail of the `honua-time-playback-change` event: transport or rate changed. */
export interface HonuaTimePlaybackChangeDetail {
  readonly playing: boolean;
  readonly speed: number;
  readonly status: HonuaComponentStatus;
  /** Present when playback ran past the end of the extent without looping. */
  readonly ended?: boolean;
  /** Present when the host declared the source unusable for playback. */
  readonly reason?: string;
  /** Present when the controller reported a failure applying a window. */
  readonly error?: unknown;
  /** Present when `autoplay` was declined because the user prefers reduced motion. */
  readonly autoplaySuppressed?: true;
}

export interface HonuaMapStatusMessages {
  readonly label?: string;
  readonly scaleLabel?: string;
  readonly attributionLabel?: string;
  readonly fullscreenLabel?: string;
  readonly fullscreenUnavailable?: string;
}

export interface HonuaLayerModel {
  id: string;
  title: string;
  sourceId?: string;
  type?: string;
  visible: boolean;
  /**
   * Layer paint opacity in the `[0, 1]` range. `undefined` means the style's
   * own opacity is untouched (treated as fully opaque by UI controls).
   */
  opacity?: number;
  metadata?: Record<string, unknown>;
}

export interface HonuaLegendItem {
  id: string;
  label: string;
  color?: string;
  iconUrl?: string;
  layerId?: string;
  minValue?: number;
  maxValue?: number;
}

export interface HonuaViewportState {
  bbox?: readonly [number, number, number, number];
  center?: readonly [number, number];
  zoom?: number;
  pitch?: number;
  bearing?: number;
}

export interface HonuaFeatureRecord<T = Record<string, unknown>> {
  id: FeatureId;
  sourceId: string;
  attributes: T;
  geometry?: HonuaTypedFeature<T>["geometry"];
  title?: string;
}

export interface HonuaFeatureTableModel<T = Record<string, unknown>> {
  sourceId: string | undefined;
  status: HonuaComponentStatus;
  fields: readonly string[];
  rows: readonly HonuaFeatureRecord<T>[];
  totalCount: number;
  exceededTransferLimit?: boolean;
  error?: unknown;
}

export interface HonuaSearchResult<T = Record<string, unknown>> {
  id: string;
  label: string;
  sourceId?: string;
  sourceLayer?: string;
  featureId?: FeatureId;
  feature?: HonuaFeatureRecord<T>;
  subtitle?: string;
  score?: number;
  viewport?: HonuaViewportState;
}

export interface HonuaSelectionState<T = Record<string, unknown>> {
  sourceId?: string;
  sourceLayer?: string;
  featureId?: FeatureId;
  feature?: HonuaFeatureRecord<T>;
}

export interface HonuaFeatureStateTarget {
  sourceId: string;
  featureId: FeatureId;
  sourceLayer?: string;
}

export interface HonuaFeatureStateEntry extends HonuaFeatureStateTarget {
  state: Readonly<Record<string, unknown>>;
}

export interface HonuaFilterState {
  sourceId?: string;
  expression?: string;
  text?: string;
}

export interface HonuaEditCapabilities {
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
  readOnly: boolean;
  reason?: string;
}

export interface HonuaEditorModel {
  sourceId?: string;
  status: HonuaComponentStatus;
  capabilities: HonuaEditCapabilities;
  selectedFeatureId?: FeatureId;
  fields?: readonly string[];
  message?: string;
}

export interface HonuaChartDatum {
  label: string;
  value: number;
  color?: string;
}

export interface HonuaChartModel {
  id: string;
  title: string;
  kind: "bar" | "line" | "pie" | "number" | "placeholder";
  status: HonuaComponentStatus;
  sourceId?: string;
  data?: readonly HonuaChartDatum[];
  message?: string;
}

export interface HonuaWebComponentState<T = Record<string, unknown>> {
  packageId?: string;
  status: HonuaComponentStatus;
  mapPackage?: HonuaMapDocument;
  layers: readonly HonuaLayerModel[];
  legend: readonly HonuaLegendItem[];
  viewport: HonuaViewportState;
  featuresBySource: Readonly<Record<string, readonly HonuaFeatureRecord<T>[]>>;
  selection?: HonuaSelectionState<T>;
  featureStates: readonly HonuaFeatureStateEntry[];
  filters: Readonly<Record<string, HonuaFilterState>>;
  editor?: HonuaEditorModel;
  chart?: HonuaChartModel;
  refreshedAt?: string;
  stale?: boolean;
}

export type HonuaControllerStateListener<T = Record<string, unknown>> = (state: HonuaWebComponentState<T>) => void;

export interface HonuaControllerSubscription {
  remove(): void;
}

export interface HonuaQueryFeaturesOptions {
  sourceId?: string;
  fields?: readonly string[];
  filter?: HonuaFilterState;
  pagination?: { offset?: number; limit?: number };
  signal?: AbortSignal;
}

export interface HonuaSearchOptions {
  sourceId?: string;
  limit?: number;
  fields?: readonly string[];
  signal?: AbortSignal;
}

export interface HonuaEditRequest<T = Record<string, unknown>> {
  sourceId: string;
  feature: HonuaFeatureRecord<T>;
  operation: "create" | "update" | "delete";
  signal?: AbortSignal;
}

export interface HonuaWebComponentController<T = Record<string, unknown>> {
  getState(): HonuaWebComponentState<T>;
  subscribe(listener: HonuaControllerStateListener<T>): HonuaControllerSubscription;
  setLayerVisibility(layerId: string, visible: boolean): void;
  /**
   * Sets a layer's paint opacity (clamped to `[0, 1]`). Optional so that
   * pre-existing controller implementations keep compiling; `<honua-layer-list>`
   * only renders opacity sliders when the controller implements it.
   */
  setLayerOpacity?(layerId: string, opacity: number): void;
  /**
   * Reorders a layer: inserts `layerId` before `beforeId` in the layer stack,
   * or moves it to the end (rendered on top) when `beforeId` is omitted.
   * Optional so that pre-existing controller implementations keep compiling;
   * `<honua-layer-list>` only renders reorder affordances when the controller
   * implements it.
   */
  moveLayer?(layerId: string, beforeId?: string): void;
  setViewport(viewport: HonuaViewportState): void;
  setFilter(filter: HonuaFilterState): void;
  selectFeature(selection: HonuaSelectionState<T>): void;
  clearSelection(): void;
  setFeatureState(target: HonuaFeatureStateTarget, state: Record<string, unknown>): void;
  removeFeatureState(target: HonuaFeatureStateTarget, key?: string): void;
  queryFeatures(sourceId?: string, options?: HonuaQueryFeaturesOptions): Promise<HonuaFeatureTableModel<T>>;
  search(query: string, options?: HonuaSearchOptions): Promise<readonly HonuaSearchResult<T>[]>;
  hitTest?(input: HonuaPointerInput | unknown, options?: HonuaHitTestOptions): Promise<HonuaHitTestResult>;
  onPointer?(
    handler: (hit: HonuaHitTestResult) => void | Promise<void>,
    options?: HonuaHitTestOptions & { readonly event?: "click" | "dblclick" | "mousemove" },
  ): HonuaControllerSubscription;
  applyEdit?(request: HonuaEditRequest<T>): Promise<HonuaEditorModel>;
  updateFeatures?(sourceId: string, features: readonly HonuaFeatureRecord<T>[]): void;
  /** Whether a measurement drawing provider is configured. */
  canMeasure(): boolean;
  /** Whether a sketch drawing provider is configured. */
  canSketch(): boolean;
  /** Activate a measuring mode through the configured provider. */
  setMeasureMode(mode: HonuaMeasureMode): Promise<HonuaMeasureChangeDetail>;
  /** Activate a drawing mode through the configured provider. */
  setSketchMode(mode: HonuaSketchMode): Promise<HonuaSketchChangeDetail<T>>;
  /** Hand the sketch snapping configuration to the configured provider. */
  setSketchSnapping?(config: SnappingConfig): void;
  destroy?(): void;
}

export interface CreateHonuaWebComponentControllerOptions<T = Record<string, unknown>> {
  mapPackage?: HonuaMapDocument;
  layers?: readonly HonuaLayerModel[];
  legend?: readonly HonuaLegendItem[];
  viewport?: HonuaViewportState;
  featuresBySource?: Readonly<Record<string, readonly HonuaFeatureRecord<T>[]>>;
  fieldsBySource?: Readonly<Record<string, readonly string[]>>;
  editor?: Partial<HonuaEditorModel>;
  chart?: HonuaChartModel;
  searchFields?: readonly string[];
  status?: HonuaComponentStatus;
  /**
   * Optional drawing backend that powers `<honua-measure-control>`. When
   * omitted the control renders disabled with a "configure a provider"
   * affordance — measurement geometry is not available from the bare
   * in-memory controller by design. Supply an adapter (for example one backed
   * by maplibre-gl-draw) to enable distance/area measuring.
   */
  measurementGeometry?: HonuaMeasureProvider;
  /**
   * Optional drawing backend that powers `<honua-sketch-control>`. When
   * omitted the control renders disabled with a "configure a provider"
   * affordance. Supply an adapter to enable point/line/polygon sketching.
   */
  sketchGeometry?: HonuaSketchProvider<T>;
}

export interface HonuaWebComponentRuntimeLike<T = Record<string, unknown>> {
  readonly mapPackage: HonuaMapDocument;
  readonly composedStyle: { layers: readonly HonuaLayerSpecification[] };
  getLegend(): readonly HonuaMapDocumentLegendEntry[];
  setLayerVisibility(layerId: string, visible: boolean): void;
  /** Optional runtime support for writing layer paint opacity. */
  setLayerOpacity?(layerId: string, opacity: number): void;
  /** Optional runtime support for reordering layers (MapLibre `beforeId` semantics). */
  moveLayer?(layerId: string, beforeId?: string): void;
  setViewState(viewport: HonuaViewportState): void;
  readonly dataset?: {
    source(id: string):
      | {
          query(request?: Query<T>): Promise<{
            features: readonly HonuaTypedFeature<T>[];
            totalCount?: number;
            exceededTransferLimit?: boolean;
            fields?: readonly { name: string }[];
          }>;
        }
      | undefined;
  };
  on?(listener: (event: { type: string; sourceId?: string; error?: unknown }) => void): HonuaControllerSubscription;
}

export interface HonuaSelectionChangeDetail<T = Record<string, unknown>> extends HonuaSelectionState<T> {}

export interface HonuaLayerVisibilityChangeDetail {
  layerId: string;
  visible: boolean;
}

/** Detail of the `honua-layer-opacity-change` event dispatched by `<honua-layer-list>`. */
export interface HonuaLayerOpacityChangeDetail {
  layerId: string;
  /** New opacity in `[0, 1]`. */
  opacity: number;
}

/** Detail of the `honua-layer-order-change` event dispatched by `<honua-layer-list>`. */
export interface HonuaLayerOrderChangeDetail {
  /** The layer that was moved. */
  layerId: string;
  /** Layer the moved layer was inserted before; absent when moved to the end (top). */
  beforeId?: string;
  /** Resulting layer id order (style order: last id renders on top). */
  order: readonly string[];
}

export interface HonuaViewportChangeDetail extends HonuaViewportState {}

export interface HonuaFilterChangeDetail extends HonuaFilterState {}

export interface HonuaMapReadyDetail<T = Record<string, unknown>> {
  map: unknown;
  runtime?: HonuaWebComponentRuntimeLike<T>;
  controller?: HonuaWebComponentController<T>;
  mapPackage?: HonuaMapDocument;
}

export interface HonuaMapErrorDetail {
  error: unknown;
  message: string;
  sourceId?: string;
}

export interface HonuaMapInteractionPoint {
  x: number;
  y: number;
}

export interface HonuaMapInteractionDetail<T = Record<string, unknown>> {
  layerId?: string;
  sourceId?: string;
  sourceLayer?: string;
  featureId?: FeatureId;
  feature?: HonuaFeatureRecord<T>;
  mapFeature?: unknown;
  point?: HonuaMapInteractionPoint;
  lngLat?: readonly [number, number];
  originalEvent?: unknown;
}

export interface HonuaMapClickDetail<T = Record<string, unknown>> extends HonuaMapInteractionDetail<T> {}

export interface HonuaMapHoverDetail<T = Record<string, unknown>> extends HonuaMapInteractionDetail<T> {
  hovering: boolean;
}

export interface HonuaSearchDetail<T = Record<string, unknown>> {
  query: string;
  results: readonly HonuaSearchResult<T>[];
}

/**
 * One typeahead suggestion rendered by `<honua-search>` when a geocoding
 * provider is configured. Structurally compatible with the
 * `GeocodeSuggestion` shape returned by `HonuaGeocodingClient.suggest`
 * (`@honua/sdk-js/geocoding`).
 */
export interface HonuaSearchGeocodeSuggestion {
  text: string;
  magicKey?: string;
}

/**
 * One forward-geocode candidate consumed by `<honua-search>`. Structurally
 * compatible with the `GeocodeResult` shape returned by
 * `HonuaGeocodingClient.forwardGeocode` (`@honua/sdk-js/geocoding`).
 */
export interface HonuaSearchGeocodeCandidate {
  address: string;
  latitude: number;
  longitude: number;
  score?: number;
}

/**
 * Duck-typed geocoding provider accepted by the `<honua-search>` `geocoder`
 * property. A `HonuaGeocodingClient` instance from the stable
 * `@honua/sdk-js/geocoding` entrypoint satisfies this interface structurally
 * — the web-component kit never imports the geocoding client itself, proving
 * the provider seam. Custom providers (other geocoders, offline gazetteers)
 * only need `forwardGeocode`; `suggest` powers debounced typeahead when
 * available.
 */
export interface HonuaSearchGeocoderLike {
  suggest?(text: string, options?: { maxSuggestions?: number }): Promise<readonly HonuaSearchGeocodeSuggestion[]>;
  forwardGeocode(address: string, options?: { maxResults?: number }): Promise<readonly HonuaSearchGeocodeCandidate[]>;
}

/** Detail of the `honua-geocode-select` event dispatched by `<honua-search>`. */
export interface HonuaGeocodeSelectDetail {
  /** The query text that produced the candidate. */
  query: string;
  /** The chosen forward-geocode candidate. */
  candidate: HonuaSearchGeocodeCandidate;
  /** The viewport applied to the shared controller (center + zoom). */
  viewport: HonuaViewportState;
}

export interface HonuaEditChangeDetail<T = Record<string, unknown>> {
  status: HonuaComponentStatus;
  request?: HonuaEditRequest<T>;
  model: HonuaEditorModel;
}

export interface HonuaControllerReadyDetail<T = Record<string, unknown>> {
  controller: HonuaWebComponentController<T>;
}

export interface HonuaBasemapChangeDetail {
  basemapId: string;
  previousBasemapId?: string;
  status: HonuaComponentStatus;
}

export interface HonuaBookmark {
  id: string;
  label: string;
  viewport: HonuaViewportState;
}

export interface HonuaBookmarkChangeDetail extends HonuaBookmark {
  status: HonuaComponentStatus;
}

export interface HonuaLocateChangeDetail {
  status: HonuaComponentStatus;
  viewport?: HonuaViewportState;
  error?: unknown;
  message?: string;
  /** The applied position, on `ready`. */
  position?: HonuaLocatePosition;
  /** Why geolocation failed, on `error`. */
  reason?: HonuaLocateFailureReason;
}

export type HonuaMeasureMode = "off" | "distance" | "area";

/**
 * Distance unit for `<honua-measurement>` display. `"auto"` (the default)
 * keeps the existing metric auto-scaling behavior (m below 1 km, km at or
 * above); any other value pins the displayed unit regardless of magnitude.
 */
export type HonuaMeasureDistanceUnit = "auto" | "meters" | "kilometers" | "feet" | "yards" | "miles" | "nauticalmiles";

/**
 * Area unit for `<honua-measurement>` display. `"auto"` (the default) keeps
 * the existing metric auto-scaling behavior (m² / ha / km² by magnitude); any
 * other value pins the displayed unit regardless of magnitude.
 */
export type HonuaMeasureAreaUnit =
  | "auto"
  | "square-meters"
  | "hectares"
  | "square-kilometers"
  | "square-feet"
  | "acres"
  | "square-miles";

/**
 * Which math produced a `<honua-measurement>` result. `"geodesic"` (the
 * default) is great-circle math over WGS84 lng/lat, matching `geometryEngine`
 * parity elsewhere in the SDK. `"planar"` projects vertices into the
 * element's {@link HonuaMeasurePlanarCrs} and measures Euclidean
 * distance/area there instead — useful when a projected CRS's flat math is
 * what the consuming app expects, at the cost of that projection's distortion.
 */
export type HonuaMeasureFidelity = "geodesic" | "planar";

/**
 * Planar frame for `fidelity: "planar"` on `<honua-measurement>`.
 *
 * - `"local"` (default): an equirectangular flat-earth approximation centered
 *   on the sketch's mean latitude, in meters. Close to ground distance for
 *   local sketches; not a registered CRS.
 * - `"EPSG:3857"`: spherical Web Mercator, the projected CRS MapLibre renders
 *   in. Its meters are not scale-corrected, so values grow by `sec(latitude)`
 *   (lengths) and `sec²(latitude)` (areas) away from the equator.
 */
export type HonuaMeasurePlanarCrs = "local" | "EPSG:3857";

/**
 * Why `<honua-measurement>` declined to compute a value for the current
 * geometry. `"self-intersecting-ring"`: an area outline crosses itself, so it
 * has no single enclosed area.
 */
export type HonuaMeasureInvalidReason = "self-intersecting-ring";

/** Caller-supplied messages for `<honua-measure-control>`. */
export interface HonuaMeasureControlMessages {
  readonly status?: Partial<Readonly<Record<HonuaComponentStatus, string>>>;
  readonly actionLabels?: Partial<Readonly<Record<HonuaMeasureMode, string>>>;
  readonly empty?: string;
  readonly unsupportedMessage?: string;
}

/**
 * Minimal duck-typed subset of `maplibre-gl.Map` required by
 * `<honua-measurement>`. Any MapLibre-GL `Map` instance satisfies this
 * interface, and tests can pass a plain stub (matching the duck-typing
 * posture of the `@honua/app-platform/controls` kit and `src/runtime/runtime.ts`).
 */
export interface HonuaMeasurementMap extends HonuaOverlayMap {
  /** Subscribes to map events (`click`, `dblclick`). */
  on(type: string, listener: (event?: unknown) => void): unknown;
  /** Unsubscribes a listener registered with `on`. */
  off?(type: string, listener: (event?: unknown) => void): unknown;
  /**
   * Optional double-click-zoom handle disabled while a drawing mode is active.
   * When `isEnabled` exists, zoom is re-enabled afterwards only if it was
   * enabled before drawing started.
   */
  doubleClickZoom?: { disable?(): void; enable?(): void; isEnabled?(): boolean };
}

/**
 * A drawn measurement geometry plus its computed result.
 *
 * Geometry is intentionally protocol-neutral (GeoJSON-style coordinates) so a
 * provider can be backed by maplibre-gl-draw, Terra Draw, a custom canvas
 * tool, or an in-memory fixture without the SDK depending on any of them.
 */
export interface HonuaMeasureResult {
  mode: HonuaMeasureMode;
  /** GeoJSON `[lng, lat]` positions describing the drawn line or ring. */
  coordinates: readonly (readonly [number, number])[];
  /** Total length in metres for distance mode. Always geodesic/planar-neutral SI, never a display unit. */
  distance?: number;
  /** Enclosed area in square metres for area mode. Always geodesic/planar-neutral SI, never a display unit. */
  area?: number;
  /** Which math produced {@link distance}/{@link area}. Only set by `<honua-measurement>`. */
  fidelity?: HonuaMeasureFidelity;
  /**
   * Frame {@link distance}/{@link area} were measured in: `"EPSG:4326"` for
   * geodesic results, the planar frame otherwise. {@link coordinates} are
   * always WGS84 lng/lat regardless. Only set by `<honua-measurement>`.
   */
  crs?: "EPSG:4326" | HonuaMeasurePlanarCrs;
  /** Set, with no value, when the geometry cannot be measured. Only set by `<honua-measurement>`. */
  invalid?: HonuaMeasureInvalidReason;
}

export interface HonuaMeasureChangeDetail {
  mode: HonuaMeasureMode;
  status: HonuaComponentStatus;
  message?: string;
  result?: HonuaMeasureResult;
}

export type HonuaSketchMode = "off" | "point" | "line" | "polygon";

/** Caller-supplied messages for `<honua-sketch-control>`. */
export interface HonuaSketchControlMessages {
  readonly status?: Partial<Readonly<Record<HonuaComponentStatus, string>>>;
  readonly actionLabels?: Partial<Readonly<Record<HonuaSketchMode, string>>>;
  readonly empty?: string;
  readonly unsupportedMessage?: string;
}

/**
 * A drawn sketch feature emitted by a {@link HonuaSketchProvider}.
 */
export interface HonuaSketchResult<T = Record<string, unknown>> {
  mode: HonuaSketchMode;
  /** Stable id for the drawn feature when the backend assigns one. */
  id?: FeatureId;
  /** Protocol-neutral GeoJSON geometry produced by the drawing backend. */
  geometry: HonuaTypedFeature<T>["geometry"];
  /** Optional attributes the backend attaches to the drawn feature. */
  attributes?: T;
}

/**
 * Minimal drawing-backend contract for the `<honua-measure-control>` widget.
 *
 * Implementations adapt a concrete drawing tool (for example a
 * maplibre-gl-draw instance) to the protocol-neutral measurement surface. The
 * SDK never imports a drawing library directly; consumers supply an adapter via
 * {@link CreateHonuaWebComponentControllerOptions.measurementGeometry}.
 */
export interface HonuaMeasureProvider {
  /**
   * Enter (or leave, when `mode === "off"`) a measuring mode. Returns the
   * current/last measurement result when one is immediately available.
   */
  startMode(mode: HonuaMeasureMode): HonuaMeasureResult | undefined | Promise<HonuaMeasureResult | undefined>;
  /** Stop measuring and discard any in-progress geometry. */
  stop?(): void;
  /** Subscribe to measurement results as the user draws. */
  onResult?(listener: (result: HonuaMeasureResult) => void): HonuaControllerSubscription;
}

/**
 * Minimal drawing-backend contract for the `<honua-sketch-control>` widget.
 *
 * @see HonuaMeasureProvider for the design rationale (no hard drawing-library
 *   dependency; adapters are supplied by the consumer).
 */
export interface HonuaSketchProvider<T = Record<string, unknown>> {
  /**
   * Enter (or leave, when `mode === "off"`) a drawing mode. Returns the
   * current/last sketch result when one is immediately available.
   */
  startMode(mode: HonuaSketchMode): HonuaSketchResult<T> | undefined | Promise<HonuaSketchResult<T> | undefined>;
  /** Stop drawing and discard any in-progress geometry. */
  stop?(): void;
  /** Subscribe to sketch results as the user draws. */
  onResult?(listener: (result: HonuaSketchResult<T>) => void): HonuaControllerSubscription;
  /**
   * Apply the sketch control's snapping configuration to the drawing backend,
   * for example through `createTerraDrawSnapping` on `@honua/sdk-js/runtime`.
   */
  setSnapping?(config: SnappingConfig): void;
}

export interface HonuaSketchChangeDetail<T = Record<string, unknown>> {
  mode: HonuaSketchMode;
  status: HonuaComponentStatus;
  message?: string;
  result?: HonuaSketchResult<T>;
}

/**
 * Detail carried by the `honua-export` event.
 *
 * Every string field is passed through the export pipeline's redaction pass
 * before it lands here (issue #683, REQ-002): an event listener, a console
 * logger, or an analytics hook that forwards this object cannot leak a
 * credential, a signed URL, or an authorization scope, even when the failure
 * that produced it originated inside a third-party adapter.
 */
export interface HonuaExportDetail {
  /**
   * Legacy wire label kept for compatibility with pre-#683 listeners:
   * `print`/`png`/`json` map to the `print`/`snapshot`/`state` export kinds.
   * Prefer {@link HonuaExportDetail.kind}.
   */
  format: "print" | "png" | "json";
  /**
   * Component status, so the element's `honua-export` event stays consistent
   * with every other `honua-*` event. `cancelled` exports report `idle`; use
   * {@link HonuaExportDetail.exportStatus} for the precise outcome.
   */
  status: HonuaComponentStatus;
  /** The export kind that was attempted. */
  kind?: "print" | "snapshot" | "state";
  /** Precise export outcome: `ready`, `unsupported`, `cancelled`, or `error`. */
  exportStatus?: "ready" | "unsupported" | "cancelled" | "error";
  title?: string;
  /** Redacted, displayable explanation. */
  message?: string;
  /** Adapter that served the request, when one was available. */
  adapterId?: string;
  /** Credential-safe download filename, on success. */
  filename?: string;
  mediaType?: string;
  /** Byte length of the produced artifact, when it carried bytes. */
  byteLength?: number;
  /** How many values the sanitizer withheld while building this export. */
  redactionCount?: number;
  /** Registered SDK error code, when the export did not succeed. */
  errorCode?: string;
}

/** Caller-supplied messages for `<honua-print-export>`. */
export interface HonuaPrintExportMessages {
  readonly status?: Partial<Readonly<Record<HonuaComponentStatus, string>>>;
  readonly actionLabels?: Partial<Readonly<Record<HonuaExportKind, string>>>;
  /** Accessible explanation shown on actions unavailable without an adapter. */
  readonly unavailable?: Partial<Readonly<Record<HonuaExportKind, string>>>;
  readonly ready?: string;
  readonly adapterRequired?: string;
  readonly adapterRequiredForSnapshotState?: string;
}

export interface HonuaFullscreenChangeDetail {
  fullscreen: boolean;
  status: HonuaComponentStatus;
  message?: string;
}

export interface HonuaActionPanelAction {
  id: string;
  label: string;
  disabled?: boolean;
}

export interface HonuaActionPanelMessages {
  label?: string;
  status?: Partial<Record<HonuaComponentStatus, string>>;
  empty?: string;
}

export interface HonuaActionDetail extends HonuaActionPanelAction {
  status: HonuaComponentStatus;
}
