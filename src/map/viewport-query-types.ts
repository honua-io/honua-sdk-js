import type { Query } from "../contract/types.js";
import type { AdapterGeoJsonFeatureCollection } from "./geoservices-geometry-geojson.js";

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

/**
 * Reusable viewport-query options passed to `mountSource()` or `honua.mount()`.
 *
 * Each viewport refresh preserves non-spatial query predicates (`where`, `filter`,
 * `temporalFilter`, `fields`, `orderBy`, `limit`) and replaces any mount-level
 * `spatialFilter` with the active map viewport envelope.
 */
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
