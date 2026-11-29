/**
 * Closest features to a place, per configured layer, by straight-line distance
 * and, when a routing provider is configured, by travel time.
 *
 * Each layer is queried with a bounded WGS84 envelope around the origin (two
 * envelopes where it crosses the antimeridian); distances are computed in the browser. A point's distance is exact
 * great-circle distance; a line or polygon is measured to its nearest vertex,
 * and a polygon that contains the origin is at distance zero.
 */

import type { FeatureId, Query, Result } from "../contract/types.js";
import { envelope } from "../core/spatial-filter.js";
import { haversineMeters } from "../core/terrain-elevation.js";
import type { ProviderRouteResult, RoutingProvider } from "../routing/provider.js";
import { FULL_TURN_DEGREES, MAX_LATITUDE, MAX_LONGITUDE, isWgs84Position } from "./wgs84.js";

/** WGS84 `[longitude, latitude]`. */
export type HonuaNearbyOrigin = readonly [number, number];

/** A layer the nearby control searches. `source` is any SDK `Source` (or anything with its `query`). */
export interface HonuaNearbyLayer {
  readonly id: string;
  readonly title: string;
  readonly source: { query(request?: Query): Promise<Result> };
  /** Attribute shown as each result's title. @default the first string attribute */
  readonly titleField?: string;
  /** Attribute that identifies a feature. */
  readonly idField?: string;
  /** Results kept for this layer. @default 3 */
  readonly limit?: number;
  /** Search radius around the origin. @default 2000 */
  readonly searchRadiusMeters?: number;
  /** Features fetched before ranking. @default 200 */
  readonly maxCandidates?: number;
}

export interface HonuaNearbyResult {
  readonly layerId: string;
  readonly title: string;
  readonly featureId?: FeatureId;
  readonly attributes: Readonly<Record<string, unknown>>;
  /** The vertex the distance was measured to, or the origin when a polygon contains it. */
  readonly location: HonuaNearbyOrigin;
  readonly distanceMeters: number;
  /** Present when a routing provider solved the trip. */
  readonly route?: ProviderRouteResult;
  /** Why the trip could not be solved, when routing was attempted and failed. */
  readonly routeError?: unknown;
}

export interface HonuaNearbyLayerResult {
  readonly layerId: string;
  readonly title: string;
  readonly results: readonly HonuaNearbyResult[];
  /** The layer query failure; other layers still report their results. */
  readonly error?: unknown;
}

export type HonuaNearbyRanking = "distance" | "travel-time";

export interface FindNearbyFeaturesOptions {
  /** Adds travel time and the route to each result. Without it, results carry straight-line distance only. */
  readonly routing?: RoutingProvider;
  /** @default "distance"; "travel-time" needs `routing`. */
  readonly rankBy?: HonuaNearbyRanking;
  readonly signal?: AbortSignal;
}

const DEFAULT_LIMIT = 3;
const DEFAULT_RADIUS_METERS = 2000;
const DEFAULT_MAX_CANDIDATES = 200;
const METERS_PER_DEGREE_LATITUDE = 111_320;
/** Widens the query envelope so no feature within the great-circle radius falls outside it. */
const ENVELOPE_MARGIN = 1.1;
const RADIANS_PER_DEGREE = Math.PI / (FULL_TURN_DEGREES / 2);
/** Keeps the longitude span finite at the poles. */
const MIN_COSINE = 1e-6;

/** Reject an origin that is not a finite WGS84 coordinate. */
export function isNearbyOrigin(value: unknown): value is HonuaNearbyOrigin {
  return isWgs84Position(value);
}

/** Find the closest features of every layer. A failing layer reports its error without failing the others. */
export async function findNearbyFeatures(
  origin: HonuaNearbyOrigin,
  layers: readonly HonuaNearbyLayer[],
  options: FindNearbyFeaturesOptions = {},
): Promise<readonly HonuaNearbyLayerResult[]> {
  if (!isNearbyOrigin(origin)) throw new RangeError("Nearby origin must be a finite WGS84 [longitude, latitude].");
  return Promise.all(layers.map((layer) => searchLayer(origin, layer, options)));
}

async function searchLayer(
  origin: HonuaNearbyOrigin,
  layer: HonuaNearbyLayer,
  options: FindNearbyFeaturesOptions,
): Promise<HonuaNearbyLayerResult> {
  const radius = layer.searchRadiusMeters ?? DEFAULT_RADIUS_METERS;
  try {
    const pages = await Promise.all(
      searchEnvelopes(origin, radius).map((spatialFilter) =>
        layer.source.query({
          spatialFilter,
          returnGeometry: true,
          outSr: 4326,
          pagination: { limit: layer.maxCandidates ?? DEFAULT_MAX_CANDIDATES },
          ...(options.signal ? { signal: options.signal } : {}),
        }),
      ),
    );
    options.signal?.throwIfAborted();
    const closest = pages
      .flatMap((page) => page.features)
      .map((feature) => measuredResult(origin, layer, feature))
      .filter((candidate): candidate is HonuaNearbyResult => !!candidate && candidate.distanceMeters <= radius)
      .sort((a, b) => a.distanceMeters - b.distanceMeters)
      .slice(0, layer.limit ?? DEFAULT_LIMIT);
    const results = options.routing ? await withRoutes(origin, closest, options) : closest;
    options.signal?.throwIfAborted();
    return { layerId: layer.id, title: layer.title, results: rank(results, options.rankBy) };
  } catch (error) {
    return { layerId: layer.id, title: layer.title, results: [], error };
  }
}

/** The WGS84 envelope around the origin, split in two where it crosses the antimeridian. */
function searchEnvelopes([longitude, latitude]: HonuaNearbyOrigin, radiusMeters: number) {
  const queryRadius = radiusMeters * ENVELOPE_MARGIN;
  const latitudeDelta = queryRadius / METERS_PER_DEGREE_LATITUDE;
  const metersPerDegreeLongitude =
    METERS_PER_DEGREE_LATITUDE * Math.max(Math.cos(latitude * RADIANS_PER_DEGREE), MIN_COSINE);
  const longitudeDelta = Math.min(MAX_LONGITUDE, queryRadius / metersPerDegreeLongitude);
  const south = Math.max(-MAX_LATITUDE, latitude - latitudeDelta);
  const north = Math.min(MAX_LATITUDE, latitude + latitudeDelta);
  const west = longitude - longitudeDelta;
  const east = longitude + longitudeDelta;
  if (west < -MAX_LONGITUDE) {
    return [
      envelope(-MAX_LONGITUDE, south, east, north),
      envelope(west + FULL_TURN_DEGREES, south, MAX_LONGITUDE, north),
    ];
  }
  if (east > MAX_LONGITUDE) {
    return [
      envelope(west, south, MAX_LONGITUDE, north),
      envelope(-MAX_LONGITUDE, south, east - FULL_TURN_DEGREES, north),
    ];
  }
  return [envelope(west, south, east, north)];
}

function measuredResult(
  origin: HonuaNearbyOrigin,
  layer: HonuaNearbyLayer,
  feature: Result["features"][number],
): HonuaNearbyResult | undefined {
  const { attributes } = feature;
  const shape = readGeometry(feature.geometry);
  if (!shape) return undefined;
  const nearest = shape.rings.some((rings) => containsPoint(rings, origin))
    ? { location: origin, distanceMeters: 0 }
    : nearestVertex(origin, shape.vertices);
  if (!nearest) return undefined;
  const featureId = layer.idField ? attributes[layer.idField] : undefined;
  return {
    layerId: layer.id,
    title: featureTitle(attributes, layer.titleField) ?? layer.title,
    ...(typeof featureId === "string" || typeof featureId === "number" ? { featureId } : {}),
    attributes,
    ...nearest,
  };
}

function featureTitle(
  attributes: Readonly<Record<string, unknown>>,
  titleField: string | undefined,
): string | undefined {
  const value = titleField
    ? attributes[titleField]
    : Object.values(attributes).find((entry) => typeof entry === "string");
  return value === undefined || value === null || value === "" ? undefined : String(value);
}

function nearestVertex(
  origin: HonuaNearbyOrigin,
  vertices: readonly HonuaNearbyOrigin[],
): { location: HonuaNearbyOrigin; distanceMeters: number } | undefined {
  let best: { location: HonuaNearbyOrigin; distanceMeters: number } | undefined;
  for (const vertex of vertices) {
    const distanceMeters = haversineMeters([origin[0], origin[1]], [vertex[0], vertex[1]]);
    if (!best || distanceMeters < best.distanceMeters) best = { location: vertex, distanceMeters };
  }
  return best;
}

async function withRoutes(
  origin: HonuaNearbyOrigin,
  results: readonly HonuaNearbyResult[],
  { routing, signal }: FindNearbyFeaturesOptions,
): Promise<readonly HonuaNearbyResult[]> {
  if (!routing?.capabilities.includes("route")) return results;
  return Promise.all(
    results.map(async (result) => {
      try {
        const trip = routing.route([
          { longitude: origin[0], latitude: origin[1] },
          { longitude: result.location[0], latitude: result.location[1] },
        ]);
        const route = await untilAborted(trip, signal);
        return { ...result, route };
      } catch (routeError) {
        return { ...result, routeError };
      }
    }),
  );
}

/** Settle with `promise`, or reject as soon as `signal` aborts (the provider takes no signal of its own). */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return promise;
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

function rank(
  results: readonly HonuaNearbyResult[],
  rankBy: HonuaNearbyRanking | undefined,
): readonly HonuaNearbyResult[] {
  if (rankBy !== "travel-time") return results;
  return [...results].sort(
    (a, b) =>
      (a.route?.durationSeconds ?? Number.POSITIVE_INFINITY) - (b.route?.durationSeconds ?? Number.POSITIVE_INFINITY),
  );
}

interface NearbyGeometry {
  readonly vertices: readonly HonuaNearbyOrigin[];
  /** Polygons, each as its rings, for containment. */
  readonly rings: readonly (readonly (readonly HonuaNearbyOrigin[])[])[];
}

/** Read GeoJSON or GeoServices JSON geometry into vertices and polygon rings. */
function readGeometry(geometry: unknown): NearbyGeometry | undefined {
  if (!geometry || typeof geometry !== "object") return undefined;
  const shape = geometry as Record<string, unknown>;
  if (typeof shape.x === "number" && typeof shape.y === "number") return { vertices: [[shape.x, shape.y]], rings: [] };
  if (Array.isArray(shape.rings)) {
    const rings = ringsOf(shape.rings);
    return { vertices: rings.flat(), rings: [rings] };
  }
  return readNestedGeometry(shape.type, shape.coordinates ?? shape.paths ?? shape.points);
}

function readNestedGeometry(type: unknown, nested: unknown): NearbyGeometry | undefined {
  if (!Array.isArray(nested)) return undefined;
  const vertices = flattenPositions(nested);
  if (type === "Polygon") return { vertices, rings: [ringsOf(nested)] };
  if (type === "MultiPolygon") return { vertices, rings: nested.map((polygon) => ringsOf(polygon)) };
  return vertices.length > 0 ? { vertices, rings: [] } : undefined;
}

function ringsOf(value: unknown): HonuaNearbyOrigin[][] {
  return Array.isArray(value) ? value.map((ring) => flattenPositions(ring)) : [];
}

function flattenPositions(value: unknown): HonuaNearbyOrigin[] {
  if (!Array.isArray(value)) return [];
  if (typeof value[0] === "number" && typeof value[1] === "number") return [[value[0], value[1]]];
  return value.flatMap((entry) => flattenPositions(entry));
}

/** Even-odd containment over all rings, so holes exclude the origin. */
function containsPoint(rings: readonly (readonly HonuaNearbyOrigin[])[], point: HonuaNearbyOrigin): boolean {
  const crossings = rings.reduce((total, ring) => total + ringCrossings(ring, point), 0);
  return crossings % 2 === 1;
}

function ringCrossings(ring: readonly HonuaNearbyOrigin[], [x, y]: HonuaNearbyOrigin): number {
  let crossings = 0;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index++) {
    const [xi, yi] = ring[index] as HonuaNearbyOrigin;
    const [xj, yj] = ring[previous] as HonuaNearbyOrigin;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) crossings += 1;
  }
  return crossings;
}
