import type { BBox, Feature, FeatureCollection, GeoJsonProperties, Geometry } from "geojson";

export type FailureKind =
  | "auth"
  | "capability"
  | "network"
  | "timeout"
  | "rate_limit"
  | "http"
  | "validation"
  | "conflict"
  | "not_found"
  | "aborted"
  | "storage";

export interface HonuaFieldFailure {
  readonly code?: string;
  readonly path?: string;
  readonly field?: string;
  readonly itemIndex?: number;
  readonly message?: string;
}

export interface HonuaFailureReceipt {
  readonly kind: FailureKind;
  readonly code: string;
  readonly retryable: boolean;
  readonly status?: number;
  readonly retryAfterMs?: number;
  readonly correlationId?: string;
  readonly requestId?: string;
  readonly url?: string;
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly fieldErrors: readonly HonuaFieldFailure[];
  readonly details?: Readonly<Record<string, unknown>>;
  readonly timestamp: string;
}

export type SourceProtocol =
  | "auto"
  | "grpc"
  | "ogc"
  | "wfs"
  | "odata"
  | "geoservices"
  | "geoparquet"
  | "flatgeobuf"
  | "pmtiles"
  | "cog"
  | "stac"
  | "geojson"
  | "memory";

export interface HonuaOptions {
  /** Honua server base URL (alias for `url`). */
  readonly baseUrl?: string;
  /** Honua server base URL (alias for `baseUrl`). */
  readonly url?: string;
  readonly apiKey?: string;
  readonly token?: string | ((refused?: { readonly rejectedToken: string }) => string | Promise<string>);
  readonly transport?: "auto" | "grpc-web" | "http";
  /** Default request timeout in milliseconds (default: 30_000). */
  readonly timeoutMs?: number;
  /** Default retry count for transient failures {408, 429, 502, 503, 504} (default: 2). */
  readonly retries?: number;
  readonly headers?: Readonly<Record<string, string>>;
  /**
   * Sends the requests in place of the global `fetch`. It has to honour `redirect: "manual"`: a function that follows
   * a redirect by itself takes the sign-in details along, and the call fails.
   */
  readonly fetch?: typeof globalThis.fetch;
  /** Send sign-in details over unencrypted HTTP to a host other than this machine. Off by default. */
  readonly allowInsecureHttp?: boolean;
  /** Largest reply that is read, in bytes (default: 64 MiB). Pass `Infinity` for no limit. */
  readonly maxReplyBytes?: number;
}

export interface OpenOptions {
  readonly signal?: AbortSignal;
  readonly headers?: Readonly<Record<string, string>>;
  readonly protocol?: SourceProtocol;
  readonly id?: string;
  readonly crs?: string;
  /** GeoServices object ID field for edits when layer metadata is unavailable. Defaults to OBJECTID. */
  readonly objectIdField?: string;
  /** Optional WFS feature type name (overrides URL `typeNames`/`typeName` query param). */
  readonly typeName?: string;
  /** Optional XML namespace URI for prefixed WFS-T feature types. */
  readonly namespaceUri?: string;
  /** Optional GML geometry property name for WFS-T transactions. */
  readonly geometryProperty?: string;
  /** Optional explicit driver module (e.g. `geotiff`, `hyparquet`, `pmtiles`) for bundled browser runtimes. */
  readonly driver?: unknown;
}

export type SourceLocator =
  | {
      readonly url: string;
      readonly protocol?: SourceProtocol;
      readonly id?: string;
      readonly objectIdField?: string;
      readonly typeName?: string;
      readonly namespaceUri?: string;
      readonly geometryProperty?: string;
    }
  | {
      readonly service: string;
      readonly layer: string | number;
      readonly protocol?: SourceProtocol;
      readonly id?: string;
    }
  | {
      readonly id?: string;
      readonly features: FeatureCollection<Geometry | null> | readonly QueryFeature[];
      readonly capabilities?: Partial<SourceCapabilities>;
      readonly fields?: readonly SourceField[];
    };

export interface SourceField {
  readonly name: string;
  readonly type: "string" | "number" | "boolean" | "date" | "guid" | "geometry" | "json" | "unknown";
  readonly nullable?: boolean;
  readonly alias?: string;
  /** How to show its numbers. Without a format they keep every digit. */
  readonly format?: "number" | "decimal" | "compact" | "percent" | "currency";
}

export interface SourceCapabilities {
  readonly query: boolean;
  readonly filter: boolean;
  /** Whether `intersects` can select rows. */
  readonly spatialFilter: boolean;
  readonly pagination: boolean;
  readonly count: boolean;
  readonly extent: boolean;
  readonly edit: boolean;
  readonly stream: boolean;
  readonly vectorTiles: boolean;
  readonly rasterTiles: boolean;
}

export interface GeoParquetColumnMetadata {
  readonly encoding?: string;
  readonly geometry_types?: readonly string[];
  readonly crs?: string | Readonly<Record<string, unknown>> | null;
  readonly edges?: "planar" | "spherical";
  readonly orientation?: "counterclockwise";
  readonly bbox?: readonly number[];
  readonly epoch?: number;
  readonly covering?: Readonly<Record<string, unknown>>;
  readonly [key: string]: unknown;
}

export interface GeoParquetMetadata {
  readonly version: string;
  readonly majorVersion: 1 | 2;
  readonly primaryColumn: string;
  readonly columns: Readonly<Record<string, GeoParquetColumnMetadata>>;
  readonly crs: string | null;
  readonly encoding?: string;
  readonly geometryTypes: readonly string[];
  readonly bbox?: BBox;
  readonly coveringColumn?: string;
}

export interface SourceMetadata {
  readonly id: string;
  readonly name?: string;
  readonly protocol: SourceProtocol;
  readonly url?: string;
  readonly crs?: string;
  /** The area that the server declares, which may be an estimate. `extent()` gives the exact one. */
  readonly bbox?: BBox;
  readonly featureCount?: number;
  readonly fields: readonly SourceField[];
  readonly capabilities: SourceCapabilities;
  readonly geoparquet?: GeoParquetMetadata;
  readonly pmtiles?: Readonly<Record<string, unknown>>;
  readonly cog?: Readonly<Record<string, unknown>>;
}

/** The exact area of the matching rows. */
export type MatchingExtent = BBox & {
  /**
   * True when the server has no request for it, so that the SDK read every matching row to measure it.
   * GeoParquet, FlatGeobuf and rows in memory never have such a request, and carry no mark.
   */
  readonly isComputedByClient?: true;
};

export type FilterValue = string | number | boolean | null;

export type FilterExpr =
  | {
      readonly op: "gt" | "gte" | "lt" | "lte";
      readonly field: string;
      readonly value: FilterValue;
      /** Compare the field divided by this other field. Only rows where that one is above zero can be selected. */
      readonly per?: string;
    }
  | {
      readonly op: "eq" | "neq" | "like";
      readonly field: string;
      readonly value: FilterValue;
    }
  | { readonly op: "containsText"; readonly field: string; readonly value: string }
  | { readonly op: "in"; readonly field: string; readonly values: readonly FilterValue[] }
  | { readonly op: "between"; readonly field: string; readonly min: number | string; readonly max: number | string }
  | { readonly op: "isNull" | "isNotNull"; readonly field: string }
  | { readonly op: "and" | "or"; readonly exprs: readonly FilterExpr[] }
  | { readonly op: "not"; readonly expr: FilterExpr };

export interface HonuaQuery {
  readonly fields?: readonly string[];
  readonly where?: string;
  readonly filter?: FilterExpr;
  readonly bbox?: BBox;
  readonly intersects?: Geometry;
  readonly within?: Geometry;
  readonly contains?: Geometry;
  /** From and to, both included. A file or rows in memory need exactly one field with dates. */
  readonly time?: readonly [string | Date, string | Date];
  readonly orderBy?: readonly { readonly field: string; readonly dir?: "asc" | "desc" }[];
  readonly limit?: number;
  readonly offset?: number;
  readonly includeGeometry?: boolean;
  /**
   * EPSG code of the coordinates to return, as a number, `EPSG:<code>`, or an OGC URN or address. A GeoParquet or
   * FlatGeobuf file only gives those of its own system.
   */
  readonly crs?: number | string;
}

/** How much of a Layer to load: its first page, the rows in the visible area, or every row. */
export type LoadMode = "page" | "viewport" | "all";

/** How much of a Layer was loaded. */
export interface LoadedRows {
  readonly rowsLoaded: number;
  /** Rows that match the query in the whole Layer, or null when the source cannot count them. */
  readonly rowsTotal: number | null;
  /** Why rows are missing: only the first page or the visible area was loaded, or a row limit was reached. */
  readonly partialReason: "page" | "viewport" | "limit" | null;
}

export interface ExecutionReceipt {
  readonly sourceId: string;
  readonly protocol: SourceProtocol;
  readonly durationMs: number;
  readonly featureCount: number;
  readonly truncated: boolean;
  readonly pushdown: readonly string[];
  readonly timestamp: string;
}

/** A row may have no geometry, even when the query requests geometry. */
export type QueryFeature<P = GeoJsonProperties> = Feature<Geometry | null, P>;

export interface QueryResult<P extends Record<string, unknown> = Record<string, unknown>>
  extends FeatureCollection<Geometry | null, P> {
  /** Coordinate system of the geometries, such as `EPSG:3857`; `null` when the file leaves it undefined. */
  readonly crs: string | null;
  readonly truncated: boolean;
  readonly nextOffset?: number;
  /** Follow the server continuation, including opaque cursors, with the original request options. */
  readonly nextPage?: () => Promise<QueryResult<P>>;
  readonly receipt: ExecutionReceipt;
}

/**
 * Properties that are left out keep their stored values. So does a geometry that is left out or null, because features
 * queried with `includeGeometry: false` have a null geometry.
 */
export interface FeatureUpdate<P extends Record<string, unknown> = Record<string, unknown>>
  extends Omit<Feature<Geometry | null, Partial<P>>, "geometry"> {
  readonly geometry?: Geometry | null;
}

export interface FeatureEdits<P extends Record<string, unknown> = Record<string, unknown>> {
  readonly adds?: readonly Feature<Geometry | null, P>[];
  readonly updates?: readonly FeatureUpdate<P>[];
  readonly deletes?: readonly (string | number)[];
}

export interface EditOptions {
  /** Atomicity default: `true`. When `true`, all edits roll back if any item fails. */
  readonly rollbackOnFailure?: boolean;
  /**
   * Lets the server recognise a repeat. Without one, and always over WFS, which has no such key, a lost reply is reported
   * as an unknown outcome.
   */
  readonly idempotencyKey?: string;
  readonly signal?: AbortSignal;
}

export interface EditItemResult {
  readonly id?: string | number;
  readonly success: boolean;
  readonly error?: string;
}

export interface EditResult {
  readonly rollbackOnFailure: boolean;
  readonly committed: boolean;
  readonly adds: readonly EditItemResult[];
  readonly updates: readonly EditItemResult[];
  readonly deletes: readonly EditItemResult[];
}

export interface HonuaEvent<T = unknown> {
  readonly topic: string;
  readonly time: string;
  readonly sourceId?: string;
  readonly cursor?: string;
  readonly data: T;
}

export interface FeatureDelta<P extends Record<string, unknown> = Record<string, unknown>> {
  /**
   * `snapshot` replaces every feature known so far. `reset` means that changes were missed and the
   * server cannot send them, so read the features again.
   */
  readonly kind: "upsert" | "delete" | "snapshot" | "reset";
  /** What the server did, on a change that came from it. */
  readonly operation?: "insert" | "update" | "delete";
  readonly reason?: string;
  readonly id?: string | number;
  readonly feature?: Feature<Geometry, P>;
  readonly features?: readonly Feature<Geometry, P>[];
}

export interface GeofenceEvent<P extends Record<string, unknown> = Record<string, unknown>> {
  readonly feature: Feature<Geometry, P>;
  readonly featureId: string;
  readonly zone: Feature<Geometry, Record<string, unknown>>;
  readonly zoneId: string;
  readonly transition: "enter" | "exit";
}

export interface HonuaEventMap {
  readonly "feature.selected": { readonly feature: Feature | null; readonly sourceId?: string };
  readonly "feature.hovered": { readonly feature: Feature | null; readonly sourceId?: string };
  readonly "map.ready": { readonly sourceId?: string };
  readonly "layer.loaded": { readonly sourceId: string; readonly loadedRows: LoadedRows };
  /** A load of a mounted source failed. The map keeps the rows of the last one that succeeded. */
  readonly "layer.error": { readonly sourceId: string; readonly error: Error };
  readonly "map.viewport": { readonly bbox: BBox; readonly zoom: number; readonly center: [number, number] };
  readonly "realtime.delta": FeatureDelta<Record<string, unknown>>;
  readonly "realtime.snapshot": FeatureDelta<Record<string, unknown>>;
  readonly "realtime.reset": FeatureDelta<Record<string, unknown>>;
  readonly "realtime.error": { readonly error: Error };
  readonly "realtime.state": StreamStateChange;
  readonly "geofence.entered": GeofenceEvent<Record<string, unknown>>;
  readonly "geofence.exited": GeofenceEvent<Record<string, unknown>>;
  readonly [topic: string]: unknown;
}

export interface SubscribeOptions {
  readonly signal?: AbortSignal;
}

export interface HonuaSubscription {
  (): void;
  [Symbol.dispose](): void;
}

export type StreamState = "connecting" | "live" | "retrying" | "closed";

export interface StreamStateChange {
  readonly state: StreamState;
  /** Why the connection was lost, or the stream closed. */
  readonly error?: Error;
  /** Attempts in a row without an event, and the wait before the next one, while retrying. */
  readonly attempt?: number;
  readonly delayMs?: number;
}

export interface StreamOptions {
  /** Another address with the server's feature stream, such as a proxy. A layer knows its own. */
  readonly url?: string;
  /** A WebSocket cannot send headers, so it is refused where the server is to receive a sign-in. Use `sse` there. */
  readonly transport?: "auto" | "sse" | "websocket";
  /** Resume after this cursor of an earlier stream. */
  readonly cursor?: string;
  /** Start with a snapshot of the layer's features, unless the cursor can still be resumed. */
  readonly snapshot?: boolean;
  /** Connect again when the connection ends (default: true). */
  readonly reconnect?: boolean;
  /** Shortest wait before connecting again (default: 500). It doubles with each attempt, up to 30 seconds. */
  readonly reconnectBaseMs?: number;
  /**
   * Longest silence before the connection counts as lost and a new one resumes where it was (default: 90000). The
   * server sends a heartbeat every 30 seconds unless it is set otherwise. 0 waits forever.
   */
  readonly idleTimeoutMs?: number;
  /** Attempts in a row that bring no event before the stream ends with an error (default: 10). */
  readonly maxReconnectAttempts?: number;
  readonly signal?: AbortSignal;
  readonly headers?: Readonly<Record<string, string>>;
}

export type GeofenceZoneInput =
  | Geometry
  | BBox
  | Feature<Geometry, Record<string, unknown>>
  | FeatureCollection<Geometry, Record<string, unknown>>
  | readonly Feature<Geometry, Record<string, unknown>>[]
  | HonuaSource<any>;

export interface HonuaStream<P extends Record<string, unknown> = Record<string, unknown>>
  extends AsyncIterable<HonuaEvent<FeatureDelta<P>>>,
    AsyncDisposable {
  readonly sourceId: string;
  readonly state: StreamState;
  on(
    topic: "delta" | "snapshot" | "reset" | "error" | "state",
    fn: (event: HonuaEvent<any>) => void,
    options?: SubscribeOptions,
  ): HonuaSubscription;
  onZoneEnter(
    zones: GeofenceZoneInput,
    fn: (event: HonuaEvent<GeofenceEvent<P>>) => void,
    options?: SubscribeOptions,
  ): HonuaSubscription;
  onZoneExit(
    zones: GeofenceZoneInput,
    fn: (event: HonuaEvent<GeofenceEvent<P>>) => void,
    options?: SubscribeOptions,
  ): HonuaSubscription;
  /** Push a local/synthetic delta into the stream (useful for testing and offline replay). */
  push(delta: FeatureDelta<P>, cursor?: string): void;
  close(): Promise<void>;
}

export interface InspectOptions {
  /** Ask the server again for what is already known. */
  readonly refresh?: boolean;
  /** `false` does not ask the server whether it sends changes, and `capabilities.stream` is then `false`. */
  readonly stream?: boolean;
  readonly signal?: AbortSignal;
}

export interface HonuaSource<P extends Record<string, unknown> = Record<string, unknown>> {
  readonly id: string;
  readonly protocol: SourceProtocol;
  readonly url?: string;
  inspect(options?: InspectOptions): Promise<SourceMetadata>;
  query(query?: HonuaQuery, options?: { readonly signal?: AbortSignal }): Promise<QueryResult<P>>;
  /** The exact number of matching rows. The rows are read only where the server does not say. */
  count(
    query?: Pick<HonuaQuery, "where" | "filter" | "bbox" | "intersects" | "within" | "contains" | "time">,
    options?: { readonly signal?: AbortSignal },
  ): Promise<number>;
  /**
   * The exact area of the matching rows, never the one that a server declares. GeoServices REST and gRPC measure it in
   * one request. Every matching row is read over OGC API Features, STAC, WFS and OData, which have no such request.
   * A file gives the area in its header when the query matches everything in it.
   */
  extent(
    query?: Pick<HonuaQuery, "where" | "filter">,
    options?: { readonly signal?: AbortSignal },
  ): Promise<MatchingExtent | null>;
  stream(options?: StreamOptions): HonuaStream<P>;
  applyEdits(edits: FeatureEdits<P>, options?: EditOptions): Promise<EditResult>;
}

export type NamedSequentialPalette =
  | "blues"
  | "yl-or-rd"
  | "teal-gold"
  | "viridis"
  | "plasma"
  | "cyan-glow"
  | "ink-vermilion"
  | "parchment-ochre"
  | "marine-phosphor"
  | "alpine-slate";
export type NamedDivergingPalette = "blue-neutral-rust";
export type NamedQualitativePalette = "okabe-ito";
type AnyPaletteRef = readonly string[] | NamedSequentialPalette | NamedDivergingPalette | NamedQualitativePalette;
export type ClassificationMethod = "quantile" | "equal-interval" | "jenks" | "manual";

export type VisualizationPreset =
  | {
      readonly kind: "choropleth";
      readonly field: string;
      readonly breaks?: readonly number[];
      readonly classification?: ClassificationMethod;
      readonly values?: readonly number[];
      readonly classes?: number;
      readonly palette?: AnyPaletteRef;
      readonly normalizeBy?: string;
      readonly unit?: string;
      readonly nullColor?: string;
      readonly opacity?: number;
    }
  | {
      readonly kind: "categorical";
      readonly field: string;
      readonly categories?: Readonly<Record<string, string>>;
      readonly palette?: AnyPaletteRef;
      /** The largest categories have a color of their own, as far as the palette goes. The others share `otherColor`. */
      readonly maxCategories?: number;
      readonly otherLabel?: string;
      readonly otherColor?: string;
      readonly nullColor?: string;
      readonly fallbackColor?: string;
      readonly unit?: string;
      readonly opacity?: number;
    }
  | {
      readonly kind: "proportional-symbol";
      readonly field: string;
      readonly minRadius?: number;
      readonly maxRadius?: number;
      readonly minValue?: number;
      readonly maxValue?: number;
      readonly normalizeBy?: string;
      readonly unit?: string;
      readonly color?: string;
      readonly palette?: AnyPaletteRef;
      readonly nullColor?: string;
      readonly opacity?: number;
    }
  | {
      readonly kind: "cluster";
      readonly radius?: number;
      readonly maxZoom?: number;
      readonly color?: string;
      readonly palette?: AnyPaletteRef;
      readonly unit?: string;
    }
  | {
      readonly kind: "heatmap";
      readonly weightField?: string;
      readonly field?: string;
      readonly radius?: number;
      readonly intensity?: number;
      readonly palette?: AnyPaletteRef;
      readonly unit?: string;
    }
  | {
      readonly kind: "extrusion";
      readonly heightField: string;
      readonly heightScale?: number;
      readonly baseField?: string;
      readonly colorField?: string;
      readonly categories?: Readonly<Record<string, string>>;
      readonly breaks?: readonly number[];
      readonly classification?: ClassificationMethod;
      readonly values?: readonly number[];
      readonly classes?: number;
      readonly palette?: AnyPaletteRef;
      readonly color?: string;
      readonly nullColor?: string;
      readonly opacity?: number;
      readonly unit?: string;
    };

export interface PopupConfig {
  readonly title?: string;
  readonly fields?: readonly string[];
  readonly fieldInfos?: readonly {
    readonly fieldName: string;
    readonly label?: string;
    readonly visible?: boolean;
  }[];
  readonly descriptionTemplate?: string;
}

export interface MountOptions {
  /** Data source to mount. Omit when mounting a pre-built server `styleUrl`. */
  readonly source?: string | SourceLocator | HonuaSource<any>;
  /** Pre-built MapLibre style URL (for example a server layer preview style). */
  readonly styleUrl?: string;
  /** Optional `[minLng, minLat, maxLng, maxLat]` extent used to frame the mounted map. */
  readonly bounds?: BBox;
  readonly center?: readonly [number, number];
  readonly zoom?: number;
  readonly basemap?: "light" | "daylight" | "dark" | "terrain" | "satellite" | "paper" | "none" | string;
  readonly style?: VisualizationPreset | Readonly<Record<string, unknown>>;
  readonly visualization?: VisualizationPreset;
  readonly limit?: number;
  readonly query?: HonuaQuery;
  readonly popup?: "auto" | string | PopupConfig | ((feature: Feature) => string);
  readonly tooltip?: string | ((feature: Feature) => string);
  /** Request hook passed to the MapLibre constructor for auth headers or proxy URL rewriting. */
  readonly transformRequest?: (
    url: string,
    resourceType?: string,
  ) => {
    readonly url: string;
    readonly headers?: Readonly<Record<string, string>>;
    readonly credentials?: RequestCredentials;
  };
  /** Hook invoked with the resolved MapLibre library before creating the map instance. */
  readonly beforeMapCreate?: (maplibre: unknown) => void;
  /**
   * How much of the Layer to load. By default a Layer of up to 10,000 rows is loaded whole, and a larger one by its
   * visible area.
   */
  readonly load?: LoadMode;
  /** Longest wait for the basemap in milliseconds before the mount fails. Default: 30,000. */
  readonly basemapTimeoutMs?: number;
  readonly maplibre?: unknown;
  readonly signal?: AbortSignal;
}

export interface HonuaMapSourceLike {
  setData?(data: FeatureCollection | Feature | string): unknown;
}

export interface HonuaMapLike {
  addSource?(id: string, source: Record<string, unknown>): unknown;
  removeSource?(id: string): unknown;
  getSource?(id: string): HonuaMapSourceLike | undefined;
  addLayer?(layer: Record<string, unknown>, beforeId?: string): unknown;
  removeLayer?(id: string): unknown;
  getLayer?(id: string): unknown;
  setPaintProperty?(layerId: string, name: string, value: unknown): unknown;
  setLayoutProperty?(layerId: string, name: string, value: unknown): unknown;
  setStyle?(style: string | Record<string, unknown>): unknown;
  setProjection?(projection: { readonly type: "mercator" | "globe" | string }): unknown;
  getStyle?(): { readonly layers?: readonly Record<string, unknown>[] } | undefined;
  getCenter?(): { lng: number; lat: number };
  getZoom?(): number;
  getPitch?(): number;
  getBearing?(): number;
  zoomIn?(options?: Record<string, unknown>): unknown;
  zoomOut?(options?: Record<string, unknown>): unknown;
  easeTo?(options: Record<string, unknown>): unknown;
  flyTo?(options: Record<string, unknown>): unknown;
  jumpTo?(options: Record<string, unknown>): unknown;
  unproject?(point: [number, number]): { lng: number; lat: number };
  getBounds?(): {
    getSouthWest?(): { lng: number; lat: number };
    getNorthEast?(): { lng: number; lat: number };
  };
  fitBounds?(bounds: [[number, number], [number, number]], options?: Record<string, unknown>): unknown;
  getCanvas?(): HTMLCanvasElement;
  loaded?(): boolean;
  isStyleLoaded?(): boolean;
  on?(
    event: string,
    layersOrListener: string | readonly string[] | ((ev: any) => void),
    listener?: (ev: any) => void,
  ): unknown;
  off?(
    event: string,
    layersOrListener: string | readonly string[] | ((ev: any) => void),
    listener?: (ev: any) => void,
  ): unknown;
  once?(event: string, listener: (ev: any) => void): unknown;
  remove?(): unknown;
}

export interface MountedMap extends AsyncDisposable {
  readonly map: HonuaMapLike;
  readonly ready: Promise<void>;
  readonly sourceId: string;
  /**
   * Show another source. Its id must differ from the ones that are already mounted. Rejects with `HonuaAbortError`
   * when the map was disposed, also while the source was being added.
   */
  addLayer(
    source: string | SourceLocator | HonuaSource<any>,
    options?: Omit<MountOptions, "source" | "center" | "zoom" | "basemap" | "maplibre">,
  ): Promise<string>;
  setFeatures(features: FeatureCollection<Geometry | null> | readonly QueryFeature[], sourceId?: string): void;
  /** Narrow the rows that the mount options select. Null shows all of those rows again. */
  setFilter(expr: FilterExpr | null, sourceId?: string): Promise<void>;
  /** How much of a mounted source the map holds, or null for tiles and for features set by the app. */
  loadedRows(sourceId?: string): LoadedRows | null;
  /**
   * Draw a source another way. Throws `HonuaCapabilityNotSupportedError` for clusters of tiles and for images. While the
   * source is loading, the call that adds it rejects instead. An archive can list only the first values of a number: the
   * classes then divide its range evenly, whatever `classification` says.
   */
  setVisualization(preset: VisualizationPreset | null, sourceId?: string): void;
  fitBounds(bbox: BBox, options?: { readonly padding?: number; readonly maxZoom?: number }): void;
  on<K extends keyof HonuaEventMap>(
    topic: K,
    handler: (event: HonuaEvent<HonuaEventMap[K]>) => void,
    options?: SubscribeOptions,
  ): HonuaSubscription;
  dispose(): Promise<void>;
}

export interface HonuaClient extends AsyncDisposable {
  readonly baseUrl?: string;
  open<P extends Record<string, unknown>>(
    locator: {
      readonly id?: string;
      readonly features: FeatureCollection<Geometry | null, P> | readonly QueryFeature<P>[];
      readonly capabilities?: Partial<SourceCapabilities>;
      readonly fields?: readonly SourceField[];
    },
    options?: OpenOptions,
  ): Promise<HonuaSource<P>>;
  open<P extends Record<string, unknown> = Record<string, unknown>>(
    locator: string | SourceLocator,
    options?: OpenOptions,
  ): Promise<HonuaSource<P>>;
  layer<P extends Record<string, unknown> = Record<string, unknown>>(
    service: string,
    layer: string | number,
    options?: OpenOptions,
  ): HonuaSource<P>;
  pmtiles<P extends Record<string, unknown> = Record<string, unknown>>(
    url: string,
    options?: OpenOptions,
  ): Promise<HonuaSource<P>>;
  geoparquet<P extends Record<string, unknown> = Record<string, unknown>>(
    url: string,
    options?: OpenOptions,
  ): Promise<HonuaSource<P>>;
  cog(url: string, options?: OpenOptions): Promise<HonuaSource<Record<string, unknown>>>;
  mount(target: string | HTMLElement, options: MountOptions): Promise<MountedMap>;
  stream<P extends Record<string, unknown> = Record<string, unknown>>(
    source: string | SourceLocator | HonuaSource<P>,
    options?: StreamOptions,
  ): Promise<HonuaStream<P>>;
  on<K extends keyof HonuaEventMap>(
    topic: K,
    handler: (event: HonuaEvent<HonuaEventMap[K]>) => void,
    options?: SubscribeOptions,
  ): HonuaSubscription;
  dispose(): Promise<void>;
}
