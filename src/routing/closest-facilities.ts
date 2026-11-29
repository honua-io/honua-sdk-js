import { type MatrixRoutingProvider, type TravelCost, supportsTravelMatrix } from "./matrix.js";
import {
  type ProviderRouteResult,
  type RouteWaypoint,
  type RoutingProvider,
  assertRoutingCapability,
} from "./provider.js";

/** What "closest" means: quickest trip, or shortest trip along the network. @experimental */
export type ClosestFacilityRanking = "travel-time" | "travel-distance";

/** One origin and the candidate destinations to rank from it. @experimental */
export interface ClosestFacilitiesRequest<D extends RouteWaypoint = RouteWaypoint> {
  readonly origin: RouteWaypoint;
  readonly destinations: readonly D[];
  /** @default "travel-time" */
  readonly rankBy?: ClosestFacilityRanking;
  /** How many of the closest reachable destinations get their full route. @default 1 */
  readonly routeCount?: number;
  readonly signal?: AbortSignal;
}

/** A ranked destination. `cost` is absent when the provider found no route to it. @experimental */
export interface ClosestFacility<D extends RouteWaypoint = RouteWaypoint> {
  readonly destination: D;
  /** Position of the destination in the request. */
  readonly index: number;
  readonly cost?: TravelCost;
  /** Present for the top `routeCount` reachable destinations. */
  readonly route?: ProviderRouteResult;
  /** Why the trip could not be solved, when its route request failed. */
  readonly routeError?: unknown;
}

/** Ranked destinations, reachable ones first; equal costs keep request order. @experimental */
export interface ClosestFacilitiesResult<D extends RouteWaypoint = RouteWaypoint> {
  readonly facilities: readonly ClosestFacility<D>[];
  /** `"matrix"` when one matrix request ranked every destination, `"routes"` when each needed its own route. */
  readonly method: "matrix" | "routes";
  /** Provider requests made, including the routes for the top destinations. */
  readonly requestCount: number;
}

const DEFAULT_ROUTE_COUNT = 1;

/**
 * Rank destinations by travel cost from one origin using as few provider requests as the provider allows:
 * one matrix request plus one route per top destination where the provider advertises `"matrix"`,
 * otherwise one route per destination.
 *
 * @experimental
 */
export async function findClosestFacilities<D extends RouteWaypoint>(
  provider: RoutingProvider,
  request: ClosestFacilitiesRequest<D>,
): Promise<ClosestFacilitiesResult<D>> {
  assertRoutingCapability(provider, "route");
  request.signal?.throwIfAborted();
  if (request.destinations.length === 0) return { facilities: [], method: "routes", requestCount: 0 };
  return supportsTravelMatrix(provider) ? rankByMatrix(provider, request) : rankByRoutes(provider, request);
}

async function rankByMatrix<D extends RouteWaypoint>(
  provider: MatrixRoutingProvider,
  request: ClosestFacilitiesRequest<D>,
): Promise<ClosestFacilitiesResult<D>> {
  const { costs } = await provider.matrix({
    origin: request.origin,
    destinations: request.destinations,
    ...(request.signal ? { signal: request.signal } : {}),
  });
  const ranked = rankFacilities(
    request.destinations.map((destination, index) => withCost({ destination, index }, costs[index])),
    request.rankBy,
  );
  const routed = await Promise.all(
    ranked.map((facility, rank) =>
      rank < routeCountOf(request) && facility.cost ? routeTo(provider, facility, request) : facility,
    ),
  );
  return { facilities: routed, method: "matrix", requestCount: 1 + routed.filter(wasRouted).length };
}

async function rankByRoutes<D extends RouteWaypoint>(
  provider: RoutingProvider,
  request: ClosestFacilitiesRequest<D>,
): Promise<ClosestFacilitiesResult<D>> {
  const solved = await Promise.all(
    request.destinations.map((destination, index) => routeTo(provider, { destination, index }, request)),
  );
  const ranked = rankFacilities(solved, request.rankBy).map((facility, rank) =>
    rank < routeCountOf(request) ? facility : withoutRoute(facility),
  );
  return { facilities: ranked, method: "routes", requestCount: solved.length };
}

async function routeTo<D extends RouteWaypoint>(
  provider: RoutingProvider,
  facility: ClosestFacility<D>,
  { origin, signal }: ClosestFacilitiesRequest<D>,
): Promise<ClosestFacility<D>> {
  try {
    const route = await untilAborted(provider.route([origin, facility.destination]), signal);
    const cost = { durationSeconds: route.durationSeconds, distanceMeters: route.distanceMeters };
    return { ...facility, cost: facility.cost ?? cost, route };
  } catch (routeError) {
    signal?.throwIfAborted();
    return { ...facility, routeError };
  }
}

function rankFacilities<D extends RouteWaypoint>(
  facilities: readonly ClosestFacility<D>[],
  rankBy: ClosestFacilityRanking = "travel-time",
): ClosestFacility<D>[] {
  const [primary, secondary] = rankBy === "travel-time" ? [duration, distance] : [distance, duration];
  return [...facilities].sort((a, b) => primary(a) - primary(b) || secondary(a) - secondary(b) || a.index - b.index);
}

function duration(facility: ClosestFacility): number {
  return facility.cost?.durationSeconds ?? Number.POSITIVE_INFINITY;
}

function distance(facility: ClosestFacility): number {
  if (!facility.cost) return Number.POSITIVE_INFINITY;
  return facility.cost.distanceMeters ?? Number.MAX_VALUE;
}

function routeCountOf(request: ClosestFacilitiesRequest<RouteWaypoint>): number {
  return Math.max(0, Math.floor(request.routeCount ?? DEFAULT_ROUTE_COUNT));
}

function withCost<D extends RouteWaypoint>(
  facility: ClosestFacility<D>,
  cost: TravelCost | undefined,
): ClosestFacility<D> {
  return cost ? { ...facility, cost } : facility;
}

function withoutRoute<D extends RouteWaypoint>({ route: _route, ...facility }: ClosestFacility<D>): ClosestFacility<D> {
  return facility;
}

function wasRouted(facility: ClosestFacility): boolean {
  return facility.route !== undefined || facility.routeError !== undefined;
}

/** Settle with `promise`, or reject as soon as `signal` aborts (route requests take no signal of their own). */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return promise;
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}
