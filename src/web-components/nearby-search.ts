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
import { type ClosestFacility, findClosestFacilities } from "../routing/closest-facilities.js";
import { supportsTravelMatrix } from "../routing/matrix.js";
import type { ProviderRouteResult, RoutingProvider } from "../routing/provider.js";
import { nearestVertex, nestedVertices } from "./geometry-vertices.js";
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
  /** The routing provider reported no route to this place. */
  readonly unreachable?: true;
}

export interface HonuaNearbyLayerResult {
  readonly layerId: string;
  readonly title: string;
  readonly results: readonly HonuaNearbyResult[];
  /** The layer query failure; other layers still report their results. */
  readonly error?: unknown;
  /** The measure the results are ranked by; absent when the layer query failed. */
  readonly rankedBy?: HonuaNearbyRanking;
  /** Why the travel matrix or routes failed; the layer is then ranked by straight-line distance. */
  readonly travelTimeError?: unknown;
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
/** Straight-line candidates one matrix request ranks by travel time. */
const MATRIX_CANDIDATE_LIMIT = 25;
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
    const candidates = pages
      .flatMap((page) => page.features)
      .map((feature) => measuredResult(origin, layer, feature))
      .filter((candidate): candidate is HonuaNearbyResult => !!candidate && candidate.distanceMeters <= radius)
      .sort((a, b) => a.distanceMeters - b.distanceMeters);
    const limit = layer.limit ?? DEFAULT_LIMIT;
    const ranked: RankedLayer = options.routing?.capabilities.includes("route")
      ? await routedLayer(candidates, { ...options, origin, limit, routing: options.routing })
      : { results: candidates.slice(0, limit), rankedBy: "distance" };
    options.signal?.throwIfAborted();
    return { layerId: layer.id, title: layer.title, ...ranked };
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
  const nearest = polygonRings(feature.geometry).some((rings) => containsPoint(rings, origin))
    ? { location: origin, distanceMeters: 0 }
    : nearestVertex(origin, feature.geometry);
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

interface RoutedSearch extends FindNearbyFeaturesOptions {
  readonly origin: HonuaNearbyOrigin;
  readonly limit: number;
  readonly routing: RoutingProvider;
}

type RankedLayer = Pick<HonuaNearbyLayerResult, "results" | "rankedBy" | "travelTimeError">;

/** Rank by the routing provider, or by straight-line distance when its travel matrix request fails. */
async function routedLayer(candidates: readonly HonuaNearbyResult[], search: RoutedSearch): Promise<RankedLayer> {
  try {
    return { results: await routedResults(candidates, search), rankedBy: search.rankBy ?? "distance" };
  } catch (reason) {
    search.signal?.throwIfAborted();
    const travelTimeError = reason ?? new Error("The travel matrix request failed.");
    return { results: candidates.slice(0, search.limit), rankedBy: "distance", travelTimeError };
  }
}

/**
 * Route the closest candidates. Ranking by travel time lets a matrix-capable provider rank more straight-line
 * candidates in one request; ranking by distance keeps the straight-line order.
 */
async function routedResults(
  candidates: readonly HonuaNearbyResult[],
  { origin, limit, routing, rankBy, signal }: RoutedSearch,
): Promise<readonly HonuaNearbyResult[]> {
  const byTravelTime = rankBy === "travel-time";
  const pool = candidates.slice(0, byTravelTime && supportsTravelMatrix(routing) ? MATRIX_CANDIDATE_LIMIT : limit);
  const { facilities } = await findClosestFacilities(routing, {
    origin: { longitude: origin[0], latitude: origin[1] },
    destinations: pool.map(({ location }) => ({ longitude: location[0], latitude: location[1] })),
    routeCount: limit,
    ...(signal ? { signal } : {}),
  });
  const routed = facilities
    .slice(0, limit)
    .map((facility) => withTrip(pool[facility.index] as HonuaNearbyResult, facility));
  return byTravelTime ? routed : routed.sort((a, b) => a.distanceMeters - b.distanceMeters);
}

function withTrip(result: HonuaNearbyResult, facility: ClosestFacility): HonuaNearbyResult {
  if (facility.route) return { ...result, route: facility.route };
  if (facility.routeError !== undefined) return { ...result, routeError: facility.routeError };
  return facility.cost ? result : { ...result, unreachable: true };
}

type Ring = readonly HonuaNearbyOrigin[];

/** The polygons of a GeoJSON or GeoServices geometry, each as its rings, for containment. */
function polygonRings(geometry: unknown): readonly (readonly Ring[])[] {
  if (!geometry || typeof geometry !== "object") return [];
  const shape = geometry as Record<string, unknown>;
  if (Array.isArray(shape.rings)) return [ringsOf(shape.rings)];
  if (!Array.isArray(shape.coordinates)) return [];
  if (shape.type === "Polygon") return [ringsOf(shape.coordinates)];
  if (shape.type === "MultiPolygon") return shape.coordinates.map((polygon) => ringsOf(polygon));
  return [];
}

function ringsOf(value: unknown): Ring[] {
  return Array.isArray(value) ? value.map((ring) => (Array.isArray(ring) ? [...nestedVertices(ring)] : [])) : [];
}

/** Even-odd containment over all rings, so holes exclude the origin. */
function containsPoint(rings: readonly Ring[], point: HonuaNearbyOrigin): boolean {
  const crossings = rings.reduce((total, ring) => total + ringCrossings(ring, point), 0);
  return crossings % 2 === 1;
}

function ringCrossings(ring: Ring, [x, y]: HonuaNearbyOrigin): number {
  let crossings = 0;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index++) {
    const [xi, yi] = ring[index] as HonuaNearbyOrigin;
    const [xj, yj] = ring[previous] as HonuaNearbyOrigin;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) crossings += 1;
  }
  return crossings;
}
