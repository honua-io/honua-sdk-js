/**
 * Areas within a travel time or distance, from a server that has a road network.
 * @packageDocumentation
 */

import type { MultiPolygon, Polygon } from "geojson";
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

export interface HonuaRouter {
  /**
   * The areas that can be reached over the road network from one position.
   * Rejects with `HonuaCapabilityNotSupportedError` when the server offers no routing.
   */
  travelAreas(request: TravelAreasRequest): Promise<TravelAreas>;
}

const NO_ROUTING_STATUSES: readonly number[] = [404, 405, 501];

function routingUnavailable(cause?: HonuaHttpError): HonuaCapabilityNotSupportedError {
  const error = new HonuaCapabilityNotSupportedError("travelAreas", "routing");
  if (!cause) return error;
  error.cause = cause;
  error.message += `: ${cause.message}`;
  return error;
}

export function createRouter(client: HonuaClient): HonuaRouter {
  const transport = clientTransport(client);

  return {
    async travelAreas({ origin: [longitude, latitude], minutes, meters, travelMode, signal }) {
      if (!transport.baseUrl) throw routingUnavailable();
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
          throw routingUnavailable(error);
        throw error;
      }
    },
  };
}
