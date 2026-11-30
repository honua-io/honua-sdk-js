import { HonuaCapabilityNotSupportedError, HonuaHttpError } from "../core/errors.js";
import type { GeoJsonMultiPolygon, GeoJsonPolygon } from "../expr/expression.js";
import type { RouteWaypoint, RoutingProvenance, RoutingProvider } from "./provider.js";

/** How a travel-time area is bounded: by travel time in minutes or by network distance in meters. @experimental */
export type IsochroneLimitKind = "minutes" | "meters";

/** SDK travel modes; each provider maps them to its own names. @experimental */
export type IsochroneTravelMode = "auto" | "bicycle" | "pedestrian";

interface IsochroneRequestBase {
  readonly origin: RouteWaypoint;
  /** Defaults to the provider's configured travel mode. */
  readonly travelMode?: IsochroneTravelMode;
  readonly signal?: AbortSignal;
}

/**
 * Travel-time (or travel-distance) areas from one WGS84 origin: one to four distinct positive limits, in
 * minutes or in meters, never both.
 *
 * @experimental
 */
export type IsochroneRequest = IsochroneRequestBase &
  (
    | { readonly minutes: readonly number[]; readonly meters?: undefined }
    | { readonly meters: readonly number[]; readonly minutes?: undefined }
  );

/** One provider-computed WGS84 polygon, labelled with the limit it covers. @experimental */
export type IsochroneContour = { readonly geometry: GeoJsonPolygon | GeoJsonMultiPolygon } & (
  | { readonly minutes: number; readonly meters?: undefined }
  | { readonly meters: number; readonly minutes?: undefined }
);

/** Provider attribution applies to every returned contour. @experimental */
export interface ProviderIsochroneResult {
  readonly contours: readonly IsochroneContour[];
  /** Limits, in the request's unit, within which too little of the network is reachable to draw an area. */
  readonly unreachable?: readonly number[];
  readonly provenance: RoutingProvenance;
}

/** A routing provider that also exposes travel-time polygons. @experimental */
export interface IsochroneRoutingProvider extends RoutingProvider {
  isochrone(request: IsochroneRequest): Promise<ProviderIsochroneResult>;
}

/** Reject route-only providers before any network request. @experimental */
export async function requestIsochrone(
  provider: RoutingProvider,
  request: IsochroneRequest,
): Promise<ProviderIsochroneResult> {
  if (!provider.capabilities.includes("isochrone") || !provider.isochrone) {
    throw new HonuaCapabilityNotSupportedError("isochrone", provider.id);
  }
  return provider.isochrone(request);
}

/** The provider does not advertise travel-time areas; no request was made. @experimental */
export interface TravelTimeAreasUnsupported {
  readonly status: "unsupported";
  readonly capability: "isochrone";
  readonly providerId: string;
}

/** The server answered 402: its license or entitlement does not include travel-time areas. @experimental */
export interface TravelTimeAreasNotEntitled {
  readonly status: "not-entitled";
  readonly providerId: string;
}

/** The server answered 501: it has no road network it can solve over. @experimental */
export interface TravelTimeAreasNoNetwork {
  readonly status: "no-network";
  readonly providerId: string;
}

/** The server answered 503: its routing service is busy; retry after `retryAfterSeconds` when it says. @experimental */
export interface TravelTimeAreasBusy {
  readonly status: "busy";
  readonly providerId: string;
  readonly retryAfterSeconds?: number;
}

/** Why no travel-time areas were computed, without the request having failed. @experimental */
export type TravelTimeAreasUnavailable =
  | TravelTimeAreasUnsupported
  | TravelTimeAreasNotEntitled
  | TravelTimeAreasNoNetwork
  | TravelTimeAreasBusy;

/** Travel-time areas the provider computed. @experimental */
export interface TravelTimeAreasReady extends ProviderIsochroneResult {
  readonly status: "ready";
}

/** @experimental */
export type TravelTimeAreasOutcome = TravelTimeAreasReady | TravelTimeAreasUnavailable;

const MILLISECONDS_PER_SECOND = 1000;
const HTTP_PAYMENT_REQUIRED = 402;
const HTTP_NOT_IMPLEMENTED = 501;
const HTTP_SERVICE_UNAVAILABLE = 503;
const MAX_LONGITUDE = 180;
const MAX_LATITUDE = 90;

/**
 * Check what the provider advertises before asking it for travel-time (drive-time) areas, and return a typed
 * outcome instead of throwing when it cannot produce them: not advertised, not entitled (402), no road network
 * (501) or busy (503). Other failures, including an invalid request, still reject.
 *
 * @experimental
 */
export async function requestTravelTimeAreas(
  provider: RoutingProvider,
  request: IsochroneRequest,
): Promise<TravelTimeAreasOutcome> {
  if (!provider.capabilities.includes("isochrone") || !provider.isochrone) {
    return { status: "unsupported", capability: "isochrone", providerId: provider.id };
  }
  try {
    return { status: "ready", ...(await provider.isochrone(request)) };
  } catch (error) {
    const unavailable = unavailableFromHttpError(error, provider.id);
    if (unavailable) return unavailable;
    throw error;
  }
}

function unavailableFromHttpError(error: unknown, providerId: string): TravelTimeAreasUnavailable | undefined {
  if (!(error instanceof HonuaHttpError)) return undefined;
  if (error.statusCode === HTTP_PAYMENT_REQUIRED) return { status: "not-entitled", providerId };
  if (error.statusCode === HTTP_NOT_IMPLEMENTED) return { status: "no-network", providerId };
  if (error.statusCode !== HTTP_SERVICE_UNAVAILABLE) return undefined;
  const retryAfterMs = error.receipt.retryAfterMs;
  return {
    status: "busy",
    providerId,
    ...(retryAfterMs === undefined ? {} : { retryAfterSeconds: Math.ceil(retryAfterMs / MILLISECONDS_PER_SECOND) }),
  };
}

/** The limits of a request and the unit they are in. @experimental */
export interface IsochroneLimits {
  readonly kind: IsochroneLimitKind;
  readonly values: readonly number[];
}

/** @internal */
export function isochroneLimits(request: IsochroneRequest): IsochroneLimits {
  return request.meters !== undefined
    ? { kind: "meters", values: request.meters }
    : { kind: "minutes", values: request.minutes };
}

const MAX_ISOCHRONE_LIMITS = 4;
/** Three distinct positions plus the closing repeat of the first. */
const MIN_CLOSED_RING_POSITIONS = 4;
const TRAVEL_MODES: readonly IsochroneTravelMode[] = ["auto", "bicycle", "pedestrian"];

/** @internal */
export function assertIsochroneRequest(request: IsochroneRequest): void {
  if (!isWgs84Position([request.origin.longitude, request.origin.latitude])) {
    throw new RangeError("Isochrone origin must be a finite WGS84 longitude/latitude.");
  }
  if (request.minutes !== undefined && request.meters !== undefined) {
    throw new RangeError("Isochrone limits must be minutes or meters, not both.");
  }
  const { kind, values } = isochroneLimits(request);
  if (
    values.length < 1 ||
    values.length > MAX_ISOCHRONE_LIMITS ||
    new Set(values).size !== values.length ||
    values.some((value) => !Number.isFinite(value) || value <= 0)
  ) {
    throw new RangeError(`Isochrone ${kind} must contain one to four distinct positive finite thresholds.`);
  }
  if (request.travelMode !== undefined && !TRAVEL_MODES.includes(request.travelMode)) {
    throw new RangeError("Unsupported isochrone travelMode.");
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** A GeoJSON Polygon or MultiPolygon whose rings are closed WGS84 positions. @internal */
export function isWgs84AreaGeometry(value: unknown): value is IsochroneContour["geometry"] {
  if (!isRecord(value) || !Array.isArray(value.coordinates)) return false;
  const polygons =
    value.type === "Polygon" ? [value.coordinates] : value.type === "MultiPolygon" ? value.coordinates : [];
  return (
    polygons.length > 0 &&
    polygons.every((polygon: unknown) => Array.isArray(polygon) && polygon.length > 0 && polygon.every(isClosedRing))
  );
}

function isWgs84Position(position: unknown): boolean {
  return (
    Array.isArray(position) &&
    position.length === 2 &&
    Number.isFinite(position[0]) &&
    Math.abs(position[0]) <= MAX_LONGITUDE &&
    Number.isFinite(position[1]) &&
    Math.abs(position[1]) <= MAX_LATITUDE
  );
}

function isClosedRing(value: unknown): boolean {
  if (!Array.isArray(value) || value.length < MIN_CLOSED_RING_POSITIONS || !value.every(isWgs84Position)) return false;
  const first = value[0];
  const last = value[value.length - 1];
  return first[0] === last[0] && first[1] === last[1];
}
