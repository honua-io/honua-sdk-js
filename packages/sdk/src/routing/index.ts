import type { LineString, Position } from "geojson";
import { createHttpTransport } from "../http.js";
import type { HonuaOptions } from "../types.js";

export interface RouteResult {
  readonly distanceMeters: number;
  readonly durationSeconds: number;
  readonly geometry: LineString;
}

export interface HonuaRouter {
  route(
    waypoints: readonly Position[],
    options?: { readonly profile?: "driving" | "walking" | "cycling"; readonly signal?: AbortSignal },
  ): Promise<RouteResult>;
}

export function createRouter(options: HonuaOptions): HonuaRouter {
  const transport = createHttpTransport(options);

  return {
    async route(waypoints, opts) {
      return transport.json<RouteResult>("/api/v1/route", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ waypoints, profile: opts?.profile ?? "driving" }),
        signal: opts?.signal,
      });
    },
  };
}
