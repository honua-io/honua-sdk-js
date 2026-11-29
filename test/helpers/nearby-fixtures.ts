import { vi } from "vitest";

import type { Query, Result } from "../../src/contract/types.js";
import type { RoutingProvider } from "../../src/routing/index.js";
import type { HonuaNearbyLayer } from "../../src/web-components/index.js";

export const ORIGIN = [-157.858, 21.306] as const;

export function featureSource(features: Result["features"], requests: Query[] = []): HonuaNearbyLayer["source"] {
  return {
    async query(request?: Query): Promise<Result> {
      if (request) requests.push(request);
      return { features, exceededTransferLimit: false };
    },
  };
}

export const SCHOOLS: Result["features"] = [
  { attributes: { id: 1, name: "Far School" }, geometry: { x: -157.84, y: 21.306 } },
  { attributes: { id: 2, name: "Near School" }, geometry: { type: "Point", coordinates: [-157.857, 21.306] } },
  { attributes: { id: 3, name: "Out Of Range" }, geometry: { x: -157.5, y: 21.306 } },
  { attributes: { id: 4, name: "No Geometry" }, geometry: null },
];

const PARCEL_RING = [
  [-157.86, 21.305],
  [-157.856, 21.305],
  [-157.856, 21.307],
  [-157.86, 21.307],
  [-157.86, 21.305],
];

export const PARCELS: Result["features"] = [{ attributes: { parcel: "A-1" }, geometry: { rings: [PARCEL_RING] } }];

const PROVENANCE = { provider: "fixture", attribution: "Fixture routing" };
const FAR_SCHOOL_LONGITUDE = -157.84;

const FIVE_MINUTE_AREA = {
  minutes: 5,
  geometry: {
    type: "Polygon",
    coordinates: [
      [
        [-157.9, 21.3],
        [-157.8, 21.3],
        [-157.8, 21.4],
        [-157.9, 21.3],
      ],
    ],
  },
};

/** Routes are a straight line; the far school is the quicker trip, so ranking by time reverses the order. */
async function fixtureRoute(waypoints: readonly { longitude: number }[]) {
  const longitude = waypoints[1]?.longitude ?? 0;
  return {
    geometry: [
      [ORIGIN[0], ORIGIN[1]],
      [longitude, ORIGIN[1]],
    ],
    distanceMeters: 1000,
    durationSeconds: longitude === FAR_SCHOOL_LONGITUDE ? 60 : 600,
    legs: [],
    provenance: PROVENANCE,
  };
}

/** Matrix costs follow the same fixture routes; a destination east of `UNREACHABLE_EAST_OF` has no route. */
const UNREACHABLE_EAST_OF = -157.6;

async function fixtureMatrix(request: { destinations: readonly { longitude: number; latitude: number }[] }) {
  const costs = await Promise.all(
    request.destinations.map(async (destination) => {
      if (destination.longitude > UNREACHABLE_EAST_OF) return undefined;
      const trip = await fixtureRoute([ORIGIN_WAYPOINT, destination]);
      return { durationSeconds: trip.durationSeconds, distanceMeters: trip.distanceMeters };
    }),
  );
  return { costs, provenance: PROVENANCE };
}

const ORIGIN_WAYPOINT = { longitude: ORIGIN[0], latitude: ORIGIN[1] };

export type FixtureRouting = RoutingProvider & {
  readonly route: ReturnType<typeof vi.fn>;
  readonly isochrone: ReturnType<typeof vi.fn>;
  readonly matrix: ReturnType<typeof vi.fn>;
};

export function routing(capabilities: RoutingProvider["capabilities"] = ["route", "isochrone"]): FixtureRouting {
  return {
    id: "fixture",
    capabilities,
    attribution: PROVENANCE.attribution,
    route: vi.fn(fixtureRoute),
    isochrone: vi.fn(async () => ({ contours: [FIVE_MINUTE_AREA], provenance: PROVENANCE })),
    matrix: vi.fn(fixtureMatrix),
  } as never;
}

export function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
