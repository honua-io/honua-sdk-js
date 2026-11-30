import { vi } from "vitest";

/**
 * Recorded Honua server routing responses, shaped as the server's own endpoint tests expect them
 * (`TravelTimeAreaEndpointTests`): the mock provider backs driving, walking and trucking with the default
 * bounds of four limits, 60 minutes and 50,000 meters.
 */
export const HONUA_BASE_URL = "https://gis.example.test/";

export const ROUTING_DESCRIPTION = {
  provider: "mock",
  capabilities: ["isochrone"],
  travelTimeAreas: {
    available: true,
    entitlementKey: "routing.solve",
    travelModes: ["driving", "walking", "trucking"],
    limitKinds: ["minutes", "meters"],
    maxLimits: 4,
    maxMinutes: 60,
    maxMeters: 50_000,
  },
};

export const ROUTING_DESCRIPTION_NOT_ENTITLED = {
  ...ROUTING_DESCRIPTION,
  capabilities: [],
  travelTimeAreas: { ...ROUTING_DESCRIPTION.travelTimeAreas, available: false },
};

export function areaPolygon(longitude: number, latitude: number, radius: number) {
  return {
    type: "Polygon",
    coordinates: [
      [
        [longitude - radius, latitude - radius],
        [longitude + radius, latitude - radius],
        [longitude + radius, latitude + radius],
        [longitude - radius, latitude + radius],
        [longitude - radius, latitude - radius],
      ],
    ],
  };
}

export const WALKING_MINUTE_AREAS = {
  travelMode: "walking",
  areas: [
    { minutes: 10, geometry: areaPolygon(-122.4, 37.7, 0.02) },
    { minutes: 5, geometry: areaPolygon(-122.4, 37.7, 0.01) },
  ],
};

export const DRIVING_METER_AREAS = {
  travelMode: "driving",
  areas: [{ meters: 800, geometry: areaPolygon(-122.4, 37.7, 0.005) }],
};

export interface RecordedResponse {
  readonly status?: number;
  readonly body: unknown;
  readonly headers?: Record<string, string>;
}

function problem(status: number, title: string, detail: string): RecordedResponse {
  return { status, body: { type: "about:blank", title, status, detail } };
}

export const NOT_ENTITLED = problem(402, "Payment Required", "Drive-time areas need the routing.solve entitlement.");
export const NO_NETWORK = problem(
  501,
  "Not Implemented",
  "Travel-time areas are not available: the routing provider has no solvable road network.",
);
export const BUSY: RecordedResponse = {
  ...problem(503, "Service Unavailable", "The routing service is at its concurrent-solve limit."),
  headers: { "Retry-After": "1" },
};

/** A fetch that answers the description route and the solve route with recorded responses. */
export function honuaRoutingFetch(
  solve: RecordedResponse,
  description: RecordedResponse = { body: ROUTING_DESCRIPTION },
) {
  return vi.fn<typeof fetch>(async (input) => {
    const recorded = new URL(String(input)).pathname.endsWith("/travel-time-areas") ? solve : description;
    return new Response(JSON.stringify(recorded.body), {
      status: recorded.status ?? 200,
      headers: { "Content-Type": "application/json", ...recorded.headers },
    });
  });
}
