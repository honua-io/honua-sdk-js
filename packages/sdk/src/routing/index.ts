/**
 * Point-to-point routes and travel-time/distance areas, from a server that has a road network.
 * @packageDocumentation
 */

import type { LineString, MultiPolygon, Polygon } from "geojson";
import { HonuaCapabilityNotSupportedError, HonuaHttpError } from "../errors.js";
import { clientTransport } from "../http.js";
import type { HonuaClient } from "../types.js";

interface TravelOrigin {
  /** Longitude and latitude. */
  readonly origin: readonly [number, number];
  /** One of the travel modes that the server's network defines. */
  readonly travelMode?: string;
  readonly signal?: AbortSignal;
}

/** The limits, all in minutes or all in metres. The server returns one area for each. */
export type TravelAreasRequest = TravelOrigin &
  (
    | { readonly minutes: readonly number[]; readonly meters?: undefined }
    | { readonly meters: readonly number[]; readonly minutes?: undefined }
  );

export interface TravelArea {
  readonly minutes?: number;
  readonly meters?: number;
  /** Null when nothing can be reached within the limit. */
  readonly geometry: Polygon | MultiPolygon | null;
}

export interface TravelAreas {
  readonly travelMode?: string;
  readonly areas: readonly TravelArea[];
}

/** A stop along a route: `[longitude, latitude]` or `{ longitude, latitude }`. */
export type RouteStop = readonly [number, number] | { readonly longitude: number; readonly latitude: number };

export interface RouteRequest {
  /** Two or more stops in order, as `[longitude, latitude]` or `{ longitude, latitude }`. */
  readonly stops: readonly RouteStop[];
  /** One of the travel modes that the server's network defines. */
  readonly travelMode?: string;
  readonly signal?: AbortSignal;
}

export interface RouteDirection {
  readonly text: string;
  readonly lengthMeters: number;
  readonly timeMinutes: number;
  readonly maneuverType: string;
}

export interface RouteResult {
  readonly solved: boolean;
  readonly travelMode?: string;
  /** Null when no route could be solved between the stops. */
  readonly geometry: LineString | null;
  readonly totalLengthMeters: number;
  readonly totalTimeMinutes: number;
  readonly directions: readonly RouteDirection[];
}

export interface HonuaRouter {
  /**
   * The areas that can be reached over the road network from one position.
   * Rejects with `HonuaCapabilityNotSupportedError` when the server offers no routing.
   */
  travelAreas(request: TravelAreasRequest): Promise<TravelAreas>;
  /**
   * A point-to-point route across two or more stops over the road network.
   * Rejects with `HonuaCapabilityNotSupportedError` when the server offers no routing.
   */
  route(request: RouteRequest): Promise<RouteResult>;
}

const NO_ROUTING_STATUSES: readonly number[] = [404, 405, 501];

function toWireStop(stop: RouteStop): { longitude: number; latitude: number } {
  return "longitude" in stop
    ? { longitude: stop.longitude, latitude: stop.latitude }
    : { longitude: stop[0], latitude: stop[1] };
}

function routingUnavailable(
  capability: "travelAreas" | "route",
  cause?: HonuaHttpError,
): HonuaCapabilityNotSupportedError {
  const error = new HonuaCapabilityNotSupportedError(capability, "routing");
  if (!cause) return error;
  error.cause = cause;
  error.message += `: ${cause.message}`;
  return error;
}

export function createRouter(client: HonuaClient): HonuaRouter {
  const transport = clientTransport(client);

  return {
    async travelAreas({ origin: [longitude, latitude], minutes, meters, travelMode, signal }) {
      if (!transport.baseUrl) throw routingUnavailable("travelAreas");
      try {
        return await transport.json<TravelAreas>("/api/v1/routing/travel-time-areas", {
          method: "POST",
          retries: transport.retries,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ origin: { longitude, latitude }, minutes, meters, travelMode }),
          signal,
        });
      } catch (error) {
        if (error instanceof HonuaHttpError && NO_ROUTING_STATUSES.includes(error.status ?? 0))
          throw routingUnavailable("travelAreas", error);
        throw error;
      }
    },
    async route({ stops, travelMode, signal }) {
      if (!transport.baseUrl) throw routingUnavailable("route");
      try {
        return await transport.json<RouteResult>("/api/v1/routing/route", {
          method: "POST",
          retries: transport.retries,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ stops: stops.map(toWireStop), travelMode }),
          signal,
        });
      } catch (error) {
        if (error instanceof HonuaHttpError && NO_ROUTING_STATUSES.includes(error.status ?? 0))
          throw routingUnavailable("route", error);
        throw error;
      }
    },
  };
}
