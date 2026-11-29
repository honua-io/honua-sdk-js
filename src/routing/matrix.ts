import type { RouteWaypoint, RoutingProvenance, RoutingProvider } from "./provider.js";

/** Travel costs from one WGS84 origin to each destination, in destination order. @experimental */
export interface TravelMatrixRequest {
  readonly origin: RouteWaypoint;
  readonly destinations: readonly RouteWaypoint[];
  readonly signal?: AbortSignal;
}

/** Network travel cost to one destination; `undefined` in a result means the provider found no route. @experimental */
export interface TravelCost {
  readonly durationSeconds: number;
  readonly distanceMeters?: number;
}

/** One entry per requested destination, in request order. @experimental */
export interface ProviderTravelMatrixResult {
  readonly costs: readonly (TravelCost | undefined)[];
  readonly provenance: RoutingProvenance;
}

/** A routing provider that also answers one-to-many travel cost requests. @experimental */
export interface MatrixRoutingProvider extends RoutingProvider {
  matrix(request: TravelMatrixRequest): Promise<ProviderTravelMatrixResult>;
}

/** `true` when `provider` advertises the matrix capability and implements it. @experimental */
export function supportsTravelMatrix(provider: RoutingProvider): provider is MatrixRoutingProvider {
  return provider.capabilities.includes("matrix") && typeof provider.matrix === "function";
}

/** @internal */
export function assertTravelMatrixRequest(request: TravelMatrixRequest): void {
  const positions = [request.origin, ...request.destinations];
  if (request.destinations.length === 0) throw new Error("A travel matrix needs at least one destination.");
  if (positions.some((position) => !Number.isFinite(position.longitude) || !Number.isFinite(position.latitude))) {
    throw new Error("Travel matrix positions must have finite longitude/latitude values.");
  }
}

/** @internal A provider cell as a cost, or `undefined` when its duration is missing (no route). */
export function travelCostOf(duration: unknown, distanceMeters: unknown): TravelCost | undefined {
  const durationSeconds = finiteCost(duration);
  if (durationSeconds === undefined) return undefined;
  const distance = finiteCost(distanceMeters);
  return distance === undefined ? { durationSeconds } : { durationSeconds, distanceMeters: distance };
}

function finiteCost(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}
