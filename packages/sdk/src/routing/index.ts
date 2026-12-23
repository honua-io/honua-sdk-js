import type { LineString } from "geojson";
import { HonuaCapabilityNotSupportedError, HonuaHttpError } from "../errors.js";
import { clientTransport } from "../http.js";
import type { HonuaClient } from "../types.js";

export type RouteProfile = "driving" | "walking" | "cycling";

export interface RouteResult {
  readonly distanceMeters: number;
  readonly durationSeconds: number;
  readonly geometry: LineString;
}

export interface HonuaRouter {
  /** Rejects with `HonuaCapabilityNotSupportedError` when the server offers no routing. */
  route(
    waypoints: readonly (readonly number[])[],
    options?: { readonly profile?: RouteProfile; readonly signal?: AbortSignal },
  ): Promise<RouteResult>;
}

const NO_ROUTING_STATUSES: readonly number[] = [404, 405, 501];

function routingUnavailable(cause?: HonuaHttpError): HonuaCapabilityNotSupportedError {
  const error = new HonuaCapabilityNotSupportedError("route", "honua");
  if (cause) error.cause = cause;
  return error;
}

export function createRouter(client: HonuaClient): HonuaRouter {
  const transport = clientTransport(client);

  return {
    async route(waypoints, opts) {
      if (!transport.baseUrl) throw routingUnavailable();
      try {
        return await transport.json<RouteResult>("/api/v1/route", {
          method: "POST",
          retries: transport.retries,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ waypoints, profile: opts?.profile ?? "driving" }),
          signal: opts?.signal,
        });
      } catch (error) {
        if (error instanceof HonuaHttpError && NO_ROUTING_STATUSES.includes(error.status ?? 0)) {
          throw routingUnavailable(error);
        }
        throw error;
      }
    },
  };
}
