/**
 * Debounced viewport pan/zoom requery runtime helper for MapLibre GeoJSON
 * sources.
 *
 * Subscribes to `moveend`, cancels any superseded in-flight request via
 * `AbortController`, queries the contract {@link Source} with an EPSG:4326
 * viewport envelope `spatialFilter`, and updates the MapLibre GeoJSON source
 * non-destructively via `setData()`.
 *
 * Peer-injected and safe to import in Node/SSR/worker code (never imports
 * `maplibre-gl`).
 *
 * @module
 */

import type { Query, Source } from "../contract/types.js";
import type { SpatialFilter } from "../core/spatial-filter.js";
import { canonicalFeaturesToGeoJson } from "./geojson-projection.js";
import type { AdapterGeoJsonFeatureCollection } from "./geoservices-geometry-geojson.js";

const DEFAULT_VIEWPORT_DEBOUNCE_MS = 150;
const DEFAULT_VIEWPORT_LIMIT = 10_000;
const MAX_LON = 180;
const MAX_LAT = 90;

/** Structural bounds object matching MapLibre GL's `LngLatBounds`. */
export interface ViewportBoundsLike {
  getWest(): number;
  getSouth(): number;
  getEast(): number;
  getNorth(): number;
}

/** Structural GeoJSON source handle exposing `setData`. */
export interface ViewportGeoJsonSourceLike {
  setData?(data: AdapterGeoJsonFeatureCollection): void;
}

/** Minimal structural MapLibre map surface required by {@link bindViewportQuery}. */
export interface ViewportQueryMap {
  getBounds(): ViewportBoundsLike | null | undefined;
  getZoom?(): number;
  getSource(id: string): ViewportGeoJsonSourceLike | undefined;
  on(event: string, listener: () => void): void;
  off(event: string, listener: () => void): void;
}

/** Snapshot passed to {@link BindViewportQueryOptions.onUpdate} after each viewport refresh. */
export interface ViewportQueryUpdateEvent<T = Record<string, unknown>> {
  readonly sourceId: string;
  readonly bbox: readonly [number, number, number, number];
  readonly featureCount: number;
  readonly exceededTransferLimit: boolean;
  readonly totalCount?: number;
  readonly features: readonly T[];
}

/** Options for {@link bindViewportQuery}. */
export interface BindViewportQueryOptions<T = Record<string, unknown>> {
  /** MapLibre GeoJSON source identifier updated via `setData()`. */
  readonly sourceId: string;
  /** Debounce delay in milliseconds after `moveend`. Defaults to `150`. */
  readonly debounceMs?: number;
  /** Base query fields (`where`, `fields`, `orderBy`, `pagination`, etc.). */
  readonly query?: Readonly<Omit<Query<T>, "signal" | "spatialFilter">>;
  /** Maximum rows requested per viewport query. Defaults to `10000`. */
  readonly limit?: number;
  /** Skip viewport queries while `map.getZoom() < minZoom`. */
  readonly minZoom?: number;
  /** Skip viewport queries while `map.getZoom() > maxZoom`. */
  readonly maxZoom?: number;
  /** Fractional buffer added to each side of the viewport bounds (e.g. `0.1` for 10%). Defaults to `0`. */
  readonly bboxPaddingRatio?: number;
  /** Whether to run an initial query immediately or wait for the first `moveend`. Defaults to `"on-move"`. */
  readonly initialTrigger?: "immediate" | "on-move";
  /** Invoked after a successful viewport `setData()` update. */
  readonly onUpdate?: (event: ViewportQueryUpdateEvent<T>) => void;
  /** Invoked on non-abort query or map update failures; previous GeoJSON remains intact. */
  readonly onError?: (error: unknown) => void;
  /** Optional external abort signal that disposes this binding when aborted. */
  readonly signal?: AbortSignal;
}

/** Reusable viewport-query options passed to `mountSource()` or `honua.mount()`. */
export type MountViewportQueryOption<T = Record<string, unknown>> =
  | boolean
  | Omit<BindViewportQueryOptions<T>, "sourceId">;

/** Live handle returned by {@link bindViewportQuery}. */
export interface ViewportQueryHandle<T = Record<string, unknown>> extends Disposable {
  readonly state: "active" | "paused" | "disposed";
  pause(): void;
  resume(): void;
  /** Replace the base query merged into subsequent viewport queries. */
  setQuery(query: Readonly<Omit<Query<T>, "signal" | "spatialFilter">> | undefined): void;
  /** Cancel any queued debounce / in-flight request and immediately requery the current viewport. */
  refresh(): Promise<void>;
  /** Idempotent teardown: cancels in-flight work, clears timers, and removes `moveend` listener. */
  dispose(): void;
  [Symbol.dispose](): void;
}

interface ValidatedViewportOptions<T> {
  readonly sourceId: string;
  readonly debounceMs: number;
  readonly limit: number;
  readonly minZoom: number | undefined;
  readonly maxZoom: number | undefined;
  readonly bboxPaddingRatio: number;
  readonly initialTrigger: "immediate" | "on-move";
  readonly onUpdate: BindViewportQueryOptions<T>["onUpdate"];
  readonly onError: BindViewportQueryOptions<T>["onError"];
  readonly signal: AbortSignal | undefined;
}

function validateViewportOptions<T>(options: BindViewportQueryOptions<T>): ValidatedViewportOptions<T> {
  if (typeof options.sourceId !== "string" || options.sourceId.trim().length === 0) {
    throw new RangeError("bindViewportQuery() requires a non-empty sourceId.");
  }
  const debounceMs = options.debounceMs ?? DEFAULT_VIEWPORT_DEBOUNCE_MS;
  if (!Number.isFinite(debounceMs) || debounceMs < 0) {
    throw new RangeError("bindViewportQuery() debounceMs must be a finite non-negative number.");
  }
  const limit = options.limit ?? DEFAULT_VIEWPORT_LIMIT;
  if (!Number.isInteger(limit) || limit < 1) {
    throw new RangeError("bindViewportQuery() limit must be a positive integer.");
  }
  const bboxPaddingRatio = options.bboxPaddingRatio ?? 0;
  if (!Number.isFinite(bboxPaddingRatio) || bboxPaddingRatio < 0) {
    throw new RangeError("bindViewportQuery() bboxPaddingRatio must be a finite non-negative number.");
  }
  return {
    sourceId: options.sourceId,
    debounceMs,
    limit,
    minZoom: options.minZoom,
    maxZoom: options.maxZoom,
    bboxPaddingRatio,
    initialTrigger: options.initialTrigger ?? "on-move",
    onUpdate: options.onUpdate,
    onError: options.onError,
    signal: options.signal,
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Extract a clamped EPSG:4326 `[west, south, east, north]` bbox from the map. */
export function readViewportBbox(
  map: ViewportQueryMap,
  paddingRatio = 0,
): readonly [number, number, number, number] | undefined {
  const bounds = map.getBounds();
  if (!bounds) return undefined;
  const rawWest = bounds.getWest();
  const rawSouth = bounds.getSouth();
  const rawEast = bounds.getEast();
  const rawNorth = bounds.getNorth();
  if (![rawWest, rawSouth, rawEast, rawNorth].every(Number.isFinite)) return undefined;
  const padX = Math.max(0, rawEast - rawWest) * paddingRatio;
  const padY = Math.max(0, rawNorth - rawSouth) * paddingRatio;
  const west = clamp(rawWest - padX, -MAX_LON, MAX_LON);
  const south = clamp(rawSouth - padY, -MAX_LAT, MAX_LAT);
  const east = clamp(rawEast + padX, -MAX_LON, MAX_LON);
  const north = clamp(rawNorth + padY, -MAX_LAT, MAX_LAT);
  if (west > east || south > north) return undefined;
  return [west, south, east, north];
}

function withinZoomBounds(map: ViewportQueryMap, minZoom: number | undefined, maxZoom: number | undefined): boolean {
  if (minZoom === undefined && maxZoom === undefined) return true;
  if (typeof map.getZoom !== "function") return true;
  const zoom = map.getZoom();
  if (!Number.isFinite(zoom)) return true;
  if (minZoom !== undefined && zoom < minZoom) return false;
  if (maxZoom !== undefined && zoom > maxZoom) return false;
  return true;
}

function isAbortLike(error: unknown, signal: AbortSignal): boolean {
  if (signal.aborted) return true;
  return error instanceof Error && (error.name === "AbortError" || error.name === "HonuaAbortError");
}

function buildViewportSpatialFilter(bbox: readonly [number, number, number, number]): SpatialFilter {
  return {
    geometry: {
      xmin: bbox[0],
      ymin: bbox[1],
      xmax: bbox[2],
      ymax: bbox[3],
      spatialReference: { wkid: 4326 },
    },
    geometryType: "esriGeometryEnvelope",
    spatialRel: "esriSpatialRelIntersects",
  };
}

function buildViewportQuery<T>(input: {
  readonly baseQuery: Readonly<Omit<Query<T>, "signal" | "spatialFilter">> | undefined;
  readonly bbox: readonly [number, number, number, number];
  readonly limit: number;
  readonly signal: AbortSignal;
}): Query<T> {
  const { baseQuery, bbox, limit, signal } = input;
  const callerLimit = baseQuery?.pagination?.limit;
  return {
    ...(baseQuery ?? {}),
    includeGeometry: true,
    crs: baseQuery?.crs ?? 4326,
    spatialFilter: buildViewportSpatialFilter(bbox),
    pagination: { ...(baseQuery?.pagination ?? {}), limit: Math.min(callerLimit ?? limit, limit) },
    signal,
  } as Query<T>;
}

/**
 * Bind a contract {@link Source} to a MapLibre map viewport so pan/zoom
 * (`moveend`) triggers debounced, cancellable EPSG:4326 bbox queries and
 * updates the target GeoJSON source via `setData()`.
 */
class ViewportQueryBinding<T> implements ViewportQueryHandle<T> {
  private readonly map: ViewportQueryMap;
  private readonly source: Source<T>;
  private readonly config: ValidatedViewportOptions<T>;
  private currentState: "active" | "paused" | "disposed" = "active";
  private baseQuery: Readonly<Omit<Query<T>, "signal" | "spatialFilter">> | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private inflight: AbortController | undefined;
  private generation = 0;

  public constructor(map: ViewportQueryMap, source: Source<T>, options: BindViewportQueryOptions<T>) {
    this.map = map;
    this.source = source;
    this.config = validateViewportOptions(options);
    this.baseQuery = options.query;
    if (this.config.signal?.aborted) {
      this.currentState = "disposed";
      return;
    }
    this.map.on("moveend", this.onMoveEnd);
    this.config.signal?.addEventListener("abort", this.onAbort, { once: true });
    if (this.config.initialTrigger === "immediate") void this.refresh();
  }

  public get state(): "active" | "paused" | "disposed" {
    return this.currentState;
  }

  public pause(): void {
    if (this.currentState !== "active") return;
    this.currentState = "paused";
    this.clearPendingTimer();
    this.abortInflight();
  }

  public resume(): void {
    if (this.currentState !== "paused") return;
    this.currentState = "active";
  }

  public setQuery(next: Readonly<Omit<Query<T>, "signal" | "spatialFilter">> | undefined): void {
    this.baseQuery = next;
  }

  public async refresh(): Promise<void> {
    if (this.currentState !== "active") return;
    if (!withinZoomBounds(this.map, this.config.minZoom, this.config.maxZoom)) return;
    const bbox = readViewportBbox(this.map, this.config.bboxPaddingRatio);
    if (!bbox) return;
    this.clearPendingTimer();
    this.abortInflight();
    const requestGeneration = ++this.generation;
    const controller = new AbortController();
    this.inflight = controller;
    await this.runViewportFetch(bbox, requestGeneration, controller);
  }

  public dispose(): void {
    if (this.currentState === "disposed") return;
    this.currentState = "disposed";
    this.generation += 1;
    this.clearPendingTimer();
    this.abortInflight();
    this.map.off("moveend", this.onMoveEnd);
    this.config.signal?.removeEventListener("abort", this.onAbort);
  }

  public [Symbol.dispose](): void {
    this.dispose();
  }

  private readonly onAbort = (): void => {
    this.dispose();
  };

  private readonly onMoveEnd = (): void => {
    if (this.currentState !== "active") return;
    this.clearPendingTimer();
    if (this.config.debounceMs === 0) {
      void this.refresh();
      return;
    }
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.refresh();
    }, this.config.debounceMs);
  };

  private clearPendingTimer(): void {
    if (this.timer === undefined) return;
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private abortInflight(): void {
    if (!this.inflight) return;
    this.inflight.abort(new DOMException("Superseded viewport query", "AbortError"));
    this.inflight = undefined;
  }

  private async runViewportFetch(
    bbox: readonly [number, number, number, number],
    requestGeneration: number,
    controller: AbortController,
  ): Promise<void> {
    try {
      const result = await this.source.query(
        buildViewportQuery({ baseQuery: this.baseQuery, bbox, limit: this.config.limit, signal: controller.signal }),
      );
      if (this.currentState !== "active" || requestGeneration !== this.generation || controller.signal.aborted) return;
      this.applyResult(bbox, result);
    } catch (error) {
      if (requestGeneration !== this.generation || isAbortLike(error, controller.signal)) return;
      this.config.onError?.(error);
    } finally {
      if (this.inflight === controller) this.inflight = undefined;
    }
  }

  private applyResult(
    bbox: readonly [number, number, number, number],
    result: Awaited<ReturnType<Source<T>["query"]>>,
  ): void {
    const target = this.map.getSource(this.config.sourceId);
    if (!target || typeof target.setData !== "function") return;
    const converted = canonicalFeaturesToGeoJson(result.features, this.source.descriptor.schema?.primaryKey);
    target.setData(converted.data);
    this.config.onUpdate?.({
      sourceId: this.config.sourceId,
      bbox,
      featureCount: converted.data.features.length,
      exceededTransferLimit: result.exceededTransferLimit,
      ...(result.totalCount !== undefined ? { totalCount: result.totalCount } : {}),
      features: result.features.map((feature) => feature.attributes),
    });
  }
}

export function bindViewportQuery<T = Record<string, unknown>>(
  map: ViewportQueryMap,
  source: Source<T>,
  options: BindViewportQueryOptions<T>,
): ViewportQueryHandle<T> {
  return new ViewportQueryBinding(map, source, options);
}

/** Attach a viewport query binding when a caller opts in via `mountSource` or `honua.mount`. */
export function attachOptionalViewportQuery<T>(
  map: unknown,
  source: Source<T>,
  input: {
    readonly sourceId: string;
    readonly option: MountViewportQueryOption<T> | undefined;
    readonly query?: Readonly<Omit<Query<T>, "signal">>;
    readonly limit?: number;
    readonly signal?: AbortSignal;
  },
): ViewportQueryHandle<T> | undefined {
  if (!input.option) return undefined;
  const candidate = map as Partial<ViewportQueryMap> | null | undefined;
  if (
    !candidate ||
    typeof candidate.getBounds !== "function" ||
    typeof candidate.getSource !== "function" ||
    typeof candidate.on !== "function" ||
    typeof candidate.off !== "function"
  ) {
    return undefined;
  }
  const extra = typeof input.option === "object" ? input.option : {};
  const { spatialFilter: _ignoredSpatial, ...baseQuery } = input.query ?? {};
  void _ignoredSpatial;
  return bindViewportQuery(candidate as ViewportQueryMap, source, {
    ...extra,
    sourceId: input.sourceId,
    ...(extra.query === undefined && input.query !== undefined ? { query: baseQuery } : {}),
    ...(extra.limit === undefined && input.limit !== undefined ? { limit: input.limit } : {}),
    ...(extra.signal === undefined && input.signal !== undefined ? { signal: input.signal } : {}),
  });
}
