/**
 * Unified internal MapLibre mount strategy engine.
 *
 * Consolidates collision checks, transactional source/layer attachment with
 * rollback, reverse-order artifact teardown, and protocol-to-strategy
 * classification across the MapLibre bridge modules (`source-to-maplibre`,
 * `raster-source-strategy`, `automatic-source-strategy`, `data-to-map-bridge`,
 * and `cog/maplibre`) while keeping all public exports unchanged.
 *
 * @internal
 * @module
 */

import type { Protocol } from "../contract/types.js";

/** Minimal duck-typed MapLibre map surface shared by all mount strategies. */
export interface MapLibreEngineMap {
  getSource(id: string): unknown;
  addSource(id: string, source: unknown): unknown;
  removeSource(id: string): unknown;
  getLayer(id: string): unknown;
  addLayer(layer: unknown, beforeId?: string): unknown;
  removeLayer(id: string): unknown;
}

/** High-level mount strategy category classified from a source protocol. */
export type UnifiedMapLibreMountKind = "vector-tiles" | "raster-tiles" | "geojson" | "cog-raster";

/** Transactional mount specification handed to {@link mountMapLibreArtifactsTransactional}. */
export interface MapLibreArtifactMountSpec {
  readonly sourceId: string;
  readonly source: unknown;
  readonly layers: readonly Readonly<Record<string, unknown>>[];
  readonly beforeId?: string;
}

/** Conflict discovered before mutating a MapLibre style. */
export type MapLibreArtifactConflict =
  | { readonly kind: "source"; readonly id: string }
  | { readonly kind: "layer"; readonly id: string };

/** Structured result returned by {@link mountMapLibreArtifactsTransactional}. */
export type MapLibreTransactionalMountResult =
  | { readonly ok: true; readonly layerIds: readonly string[] }
  | {
      readonly ok: false;
      readonly cause: unknown;
      readonly attemptedLayerIds: readonly string[];
      readonly rollbackFailures: readonly unknown[];
    };

/** Detailed per-artifact failure captured during teardown. */
export interface MapLibreArtifactRemovalFailure {
  readonly kind: "layer" | "source";
  readonly id: string;
  readonly error: unknown;
}

/** Classify a protocol into its primary unified MapLibre mount kind. */
export function classifyProtocolMountKind(protocol: Protocol | string): UnifiedMapLibreMountKind {
  if (protocol === "pmtiles" || protocol === "ogc-tiles") return "vector-tiles";
  if (protocol === "wms" || protocol === "wmts" || protocol === "ogc-maps") return "raster-tiles";
  if (protocol === "stac" || protocol === "wcs" || protocol === "geoservices-image-service") return "cog-raster";
  return "geojson";
}

/** Detect an existing source or layer id collision on `map` before mounting. */
export function findMapLibreArtifactConflict(
  map: MapLibreEngineMap,
  sourceId: string,
  layerIds: readonly string[],
): MapLibreArtifactConflict | undefined {
  if (map.getSource(sourceId) !== undefined) return { kind: "source", id: sourceId };
  for (const layerId of layerIds) {
    if (map.getLayer(layerId) !== undefined) return { kind: "layer", id: layerId };
  }
  return undefined;
}

/** Transactionally attach a source and its layers, rolling back any partial mutations on error. */
export function mountMapLibreArtifactsTransactional(
  map: MapLibreEngineMap,
  spec: MapLibreArtifactMountSpec,
): MapLibreTransactionalMountResult {
  const attemptedLayerIds: string[] = [];
  try {
    map.addSource(spec.sourceId, spec.source);
    for (const layer of spec.layers) {
      attemptedLayerIds.push(String(layer.id));
      map.addLayer(layer, spec.beforeId);
    }
    return { ok: true, layerIds: Object.freeze(attemptedLayerIds) };
  } catch (cause) {
    const rollbackFailures = unmountMapLibreArtifacts(map, spec.sourceId, attemptedLayerIds).map((f) => f.error);
    return { ok: false, cause, attemptedLayerIds, rollbackFailures };
  }
}

function tryRemoveLayer(map: MapLibreEngineMap, layerId: string): MapLibreArtifactRemovalFailure | undefined {
  try {
    if (map.getLayer(layerId) !== undefined) map.removeLayer(layerId);
    return undefined;
  } catch (error) {
    return { kind: "layer", id: layerId, error };
  }
}

function tryRemoveSource(map: MapLibreEngineMap, sourceId: string): MapLibreArtifactRemovalFailure | undefined {
  try {
    if (map.getSource(sourceId) !== undefined) map.removeSource(sourceId);
    return undefined;
  } catch (error) {
    return { kind: "source", id: sourceId, error };
  }
}

/** Remove layers in reverse order followed by the source, collecting every failure without mutating inputs. */
export function unmountMapLibreArtifacts(
  map: MapLibreEngineMap,
  sourceId: string,
  layerIds: readonly string[],
): readonly MapLibreArtifactRemovalFailure[] {
  const failures: MapLibreArtifactRemovalFailure[] = [];
  for (const layerId of [...layerIds].reverse()) {
    const failure = tryRemoveLayer(map, layerId);
    if (failure !== undefined) failures.push(failure);
  }
  const sourceFailure = tryRemoveSource(map, sourceId);
  if (sourceFailure !== undefined) failures.push(sourceFailure);
  return failures;
}

/** Throw a single error or AggregateError when teardown reported renderer failures. */
export function throwMapLibreCleanupFailures(
  failures: readonly MapLibreArtifactRemovalFailure[],
  aggregateMessage: string,
): void {
  if (failures.length === 1) throw failures[0]?.error;
  if (failures.length > 1) {
    throw new AggregateError(
      failures.map((item) => item.error),
      aggregateMessage,
    );
  }
}
