import type { Feature, FeatureCollection, LineString, Polygon, Position } from "geojson";
import { geodesicAreaSqMeters, haversineDistanceMeters } from "../geometry/index.js";
import { createHttpTransport } from "../http.js";
import type { HonuaOptions } from "../types.js";

export type TravelMode = "walk" | "bike" | "drive";
export type RouteProfile = "driving" | "walking" | "cycling";

export interface RouteResult {
  readonly distanceMeters: number;
  readonly durationSeconds: number;
  readonly geometry: LineString;
}

export interface RouteOptions extends HonuaOptions {
  readonly profile?: RouteProfile;
  readonly mode?: TravelMode;
  readonly signal?: AbortSignal;
}

export interface IsochroneOptions {
  readonly origin: readonly [number, number];
  readonly minutes: readonly number[];
  readonly mode?: TravelMode;
  readonly steps?: number;
}

export interface IsochroneProperties {
  readonly minutes: number;
  readonly mode: TravelMode;
  readonly speedKmh: number;
  readonly radiusMeters: number;
  readonly areaSqKm: number;
}

export interface HonuaRouter {
  route(
    waypoints: readonly (readonly number[])[],
    options?: { readonly profile?: RouteProfile; readonly signal?: AbortSignal },
  ): Promise<RouteResult>;
}

const MODE_SPEED_KMH: Readonly<Record<TravelMode, number>> = {
  walk: 4.8,
  bike: 15,
  drive: 42,
};

function toTravelMode(mode?: TravelMode, profile?: RouteProfile): TravelMode {
  if (mode) return mode;
  if (profile === "walking") return "walk";
  if (profile === "cycling") return "bike";
  return "drive";
}

function toProfile(mode?: TravelMode, profile?: RouteProfile): RouteProfile {
  if (profile) return profile;
  if (mode === "walk") return "walking";
  if (mode === "bike") return "cycling";
  return "driving";
}

/**
 * Generates deterministic nested travel-time catchment polygons (`FeatureCollection<Polygon>`)
 * using realistic effective urban speeds (`walk`, `bike`, `drive`) and smooth directional
 * road-network contour variation seeded from `origin`. Ordered largest-to-smallest `minutes`
 * so outer catchments paint cleanly beneath inner catchments.
 */
export function isochrone(options: IsochroneOptions): FeatureCollection<Polygon, IsochroneProperties> {
  const mode: TravelMode = options.mode ?? "drive";
  const speedKmh = MODE_SPEED_KMH[mode] ?? MODE_SPEED_KMH.drive;
  const steps = Math.max(12, Math.min(256, Math.floor(options.steps ?? 48)));
  const [lng, lat] = options.origin;
  const cosLat = Math.max(0.1, Math.cos((lat * Math.PI) / 180));
  const metersPerDegLat = 111_320;
  const metersPerDegLng = metersPerDegLat * cosLat;

  // Deterministic phases derived from origin so arterial lobes are stable and strictly nested across minutes
  const p1 = (lng * 13.37 + lat * 7.13) % (Math.PI * 2);
  const p2 = (lng * 5.71 - lat * 11.29) % (Math.PI * 2);
  const p3 = (lng * 19.1 + lat * 3.91) % (Math.PI * 2);

  const uniqueMinutes = [...new Set(options.minutes.filter((m) => Number.isFinite(m) && m > 0))].sort((a, b) => b - a);
  const features: Feature<Polygon, IsochroneProperties>[] = uniqueMinutes.map((mins) => {
    const baseRadiusMeters = (speedKmh * 1000 * mins) / 60;
    const ring: Position[] = [];
    for (let i = 0; i < steps; i += 1) {
      const theta = (i / steps) * Math.PI * 2;
      // Bounded in [0.76, 1.24] — strictly positive and independent of `mins` to guarantee strict nesting
      const contour =
        1 + 0.13 * Math.cos(2 * (theta - p1)) + 0.07 * Math.sin(3 * (theta - p2)) + 0.04 * Math.cos(4 * (theta - p3));
      const r = baseRadiusMeters * contour;
      const dLng = (r * Math.cos(theta)) / metersPerDegLng;
      const dLat = (r * Math.sin(theta)) / metersPerDegLat;
      ring.push([Number((lng + dLng).toFixed(6)), Number((lat + dLat).toFixed(6))]);
    }
    ring.push([ring[0][0], ring[0][1]]);
    const geometry: Polygon = { type: "Polygon", coordinates: [ring] };
    const areaSqKm = Number((geodesicAreaSqMeters(geometry) / 1e6).toFixed(4));
    return {
      type: "Feature",
      id: `isochrone-${mode}-${mins}`,
      geometry,
      properties: {
        minutes: mins,
        mode,
        speedKmh,
        radiusMeters: Math.round(baseRadiusMeters),
        areaSqKm,
      },
    };
  });

  return { type: "FeatureCollection", features };
}

/**
 * Computes a route between `waypoints`. When `baseUrl`/`url` is provided, delegates to the
 * remote Honua `/api/v1/route` service; otherwise synthesizes a deterministic offline route
 * with realistic network detour scaling and mode speeds.
 */
export async function route(
  waypoints: readonly (readonly number[])[],
  options: RouteOptions = {},
): Promise<RouteResult> {
  if (options.baseUrl || options.url) {
    return createRouter(options).route(waypoints, {
      profile: toProfile(options.mode, options.profile),
      signal: options.signal,
    });
  }

  const mode = toTravelMode(options.mode, options.profile);
  const speedMps = (MODE_SPEED_KMH[mode] * 1000) / 3600;
  if (waypoints.length < 2) {
    const pt: Position = waypoints[0] ? [...waypoints[0]] : [0, 0];
    return {
      distanceMeters: 0,
      durationSeconds: 0,
      geometry: { type: "LineString", coordinates: [pt, [...pt]] },
    };
  }

  const coords: Position[] = [];
  let straightMeters = 0;
  for (let i = 0; i < waypoints.length - 1; i += 1) {
    const a = waypoints[i];
    const b = waypoints[i + 1];
    straightMeters += haversineDistanceMeters(a, b);
    const segs = 6;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const bend = mode === "walk" ? 0.04 : 0.08;
    for (let s = 0; s < segs; s += 1) {
      const t = s / segs;
      const arch = Math.sin(t * Math.PI) * bend * (i % 2 === 0 ? 1 : -1);
      coords.push([Number((a[0] + dx * t - dy * arch).toFixed(6)), Number((a[1] + dy * t + dx * arch).toFixed(6))]);
    }
  }
  const last = waypoints[waypoints.length - 1];
  coords.push([Number(last[0].toFixed(6)), Number(last[1].toFixed(6))]);

  const detour = mode === "walk" ? 1.15 : mode === "bike" ? 1.2 : 1.24;
  const distanceMeters = Math.round(straightMeters * detour);
  const durationSeconds = Math.round(distanceMeters / speedMps);
  return {
    distanceMeters,
    durationSeconds,
    geometry: { type: "LineString", coordinates: coords },
  };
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
