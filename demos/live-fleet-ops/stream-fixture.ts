import type { HonuaStream } from "@honua/sdk";
import type { LayerEntry } from "@honua/ui";
import type { Feature, Point, Polygon } from "geojson";

export interface FleetUnitProps {
  readonly unitId: string;
  readonly callsign: string;
  readonly vesselType: "Patrol" | "Pilot" | "Response" | "Survey";
  readonly status: "Active" | "Alert" | "Standby";
  readonly speedKnots: number;
  readonly heading: number;
  readonly fuelPct: number;
  readonly inRestrictedZone: boolean;
  readonly zoneName: string;
  readonly [key: string]: unknown;
}

export const OAHU_SOUTH_SHORE: Feature<Polygon> = {
  type: "Feature",
  id: "oahu-south",
  geometry: {
    type: "Polygon",
    coordinates: [
      [
        [-158.04, 21.38],
        [-157.76, 21.38],
        [-157.76, 21.26],
        [-157.81, 21.265],
        [-157.84, 21.288],
        [-157.868, 21.305],
        [-157.895, 21.318],
        [-157.93, 21.324],
        [-157.968, 21.345],
        [-158.01, 21.32],
        [-158.04, 21.32],
        [-158.04, 21.38],
      ],
    ],
  },
  properties: { name: "South Oahu Coastline" },
};

export const RESTRICTED_ZONES: readonly Feature<Polygon, Record<string, unknown>>[] = [
  {
    type: "Feature",
    id: "zone-honolulu-sec",
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [-157.882, 21.284],
          [-157.855, 21.284],
          [-157.855, 21.308],
          [-157.882, 21.308],
          [-157.882, 21.284],
        ],
      ],
    },
    properties: { id: "zone-honolulu-sec", name: "Honolulu Harbor Security Zone", level: "Restricted" },
  },
  {
    type: "Feature",
    id: "zone-pearl-buf",
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [-157.982, 21.308],
          [-157.942, 21.308],
          [-157.942, 21.342],
          [-157.982, 21.342],
          [-157.982, 21.308],
        ],
      ],
    },
    properties: { id: "zone-pearl-buf", name: "Pearl Harbor Naval Buffer", level: "Restricted" },
  },
];

export const SHIPPING_CHANNELS: readonly Feature[] = [
  {
    type: "Feature",
    id: "channel-honolulu",
    geometry: {
      type: "LineString",
      coordinates: [
        [-157.874, 21.252],
        [-157.871, 21.28],
        [-157.868, 21.304],
      ],
    },
    properties: { name: "Honolulu Approach Channel" },
  },
  {
    type: "Feature",
    id: "channel-pearl",
    geometry: {
      type: "LineString",
      coordinates: [
        [-157.968, 21.272],
        [-157.964, 21.304],
        [-157.962, 21.338],
      ],
    },
    properties: { name: "Pearl Harbor Channel" },
  },
];

export const FLEET_CONTEXT_LAYERS: readonly LayerEntry[] = [
  {
    id: "oahu-coast",
    label: "South Oahu Coastline",
    visible: true,
    kind: "context",
    color: "#152536",
    features: [OAHU_SOUTH_SHORE],
  },
  {
    id: "shipping-channels",
    label: "Harbor Approach Channels",
    visible: true,
    kind: "overlay",
    color: "#3d6a8a",
    features: SHIPPING_CHANNELS,
  },
  {
    id: "restricted-zones",
    label: "Restricted Geofence Zones",
    visible: true,
    kind: "zone",
    color: "#f2555a",
    features: RESTRICTED_ZONES,
  },
];

interface FleetTrack {
  readonly unitId: string;
  readonly callsign: string;
  readonly vesselType: FleetUnitProps["vesselType"];
  readonly fuelPct: number;
  readonly speedKnots: number;
  readonly waypoints: readonly (readonly [number, number])[];
}

const TRACKS: readonly FleetTrack[] = [
  {
    unitId: "VSL-104",
    callsign: "Koa Patrol",
    vesselType: "Patrol",
    fuelPct: 84,
    speedKnots: 18.4,
    // Starts just south of Honolulu Harbor Security Zone, enters on tick 2!
    waypoints: [
      [-157.872, 21.278],
      [-157.87, 21.283],
      [-157.868, 21.292],
      [-157.866, 21.298],
      [-157.864, 21.295],
      [-157.866, 21.281],
    ],
  },
  {
    unitId: "VSL-101",
    callsign: "Makai Pilot",
    vesselType: "Pilot",
    fuelPct: 92,
    speedKnots: 12.6,
    waypoints: [
      [-157.848, 21.276],
      [-157.842, 21.279],
      [-157.836, 21.281],
      [-157.832, 21.277],
      [-157.839, 21.273],
      [-157.846, 21.274],
    ],
  },
  {
    unitId: "VSL-102",
    callsign: "Aloha Response",
    vesselType: "Response",
    fuelPct: 77,
    speedKnots: 21.2,
    waypoints: [
      [-157.915, 21.294],
      [-157.908, 21.298],
      [-157.902, 21.296],
      [-157.905, 21.289],
      [-157.912, 21.287],
      [-157.918, 21.291],
    ],
  },
  {
    unitId: "VSL-103",
    callsign: "Lono Survey",
    vesselType: "Survey",
    fuelPct: 68,
    speedKnots: 8.5,
    waypoints: [
      [-157.812, 21.258],
      [-157.806, 21.256],
      [-157.798, 21.259],
      [-157.804, 21.262],
      [-157.81, 21.261],
      [-157.814, 21.259],
    ],
  },
  {
    unitId: "VSL-105",
    callsign: "Nalu Guard",
    vesselType: "Patrol",
    fuelPct: 91,
    speedKnots: 16.8,
    waypoints: [
      [-157.934, 21.304],
      [-157.938, 21.307],
      [-157.948, 21.314], // Enters Pearl Harbor Naval Buffer on tick 2!
      [-157.952, 21.32],
      [-157.94, 21.306],
      [-157.933, 21.302],
    ],
  },
  {
    unitId: "VSL-106",
    callsign: "Keiki Tender",
    vesselType: "Pilot",
    fuelPct: 88,
    speedKnots: 11.4,
    waypoints: [
      [-157.892, 21.272],
      [-157.887, 21.275],
      [-157.884, 21.271],
      [-157.888, 21.268],
      [-157.893, 21.269],
      [-157.895, 21.271],
    ],
  },
  {
    unitId: "VSL-107",
    callsign: "Hoku Hydro",
    vesselType: "Survey",
    fuelPct: 73,
    speedKnots: 7.2,
    waypoints: [
      [-158.005, 21.298],
      [-157.998, 21.294],
      [-157.992, 21.297],
      [-157.996, 21.302],
      [-158.003, 21.301],
      [-158.007, 21.299],
    ],
  },
  {
    unitId: "VSL-108",
    callsign: "Keahi Rescue",
    vesselType: "Response",
    fuelPct: 95,
    speedKnots: 23.0,
    waypoints: [
      [-157.854, 21.266],
      [-157.848, 21.264],
      [-157.842, 21.268],
      [-157.846, 21.272],
      [-157.852, 21.27],
      [-157.856, 21.268],
    ],
  },
];

function computeHeading(a: readonly [number, number], b: readonly [number, number]): number {
  const rad = Math.atan2(b[0] - a[0], b[1] - a[1]);
  return Math.round(((rad * 180) / Math.PI + 360) % 360);
}

export function buildInitialFleet(): Feature<Point, FleetUnitProps>[] {
  return TRACKS.map((t) => ({
    type: "Feature",
    id: t.unitId,
    geometry: { type: "Point", coordinates: [t.waypoints[0][0], t.waypoints[0][1]] },
    properties: {
      unitId: t.unitId,
      callsign: t.callsign,
      vesselType: t.vesselType,
      status: "Active",
      speedKnots: t.speedKnots,
      heading: computeHeading(t.waypoints[0], t.waypoints[1]),
      fuelPct: t.fuelPct,
      inRestrictedZone: false,
      zoneName: "Open Water",
    },
  }));
}

/**
 * Deterministic live SSE-equivalent telemetry feeder pushing smooth deltas into `HonuaStream.push()`.
 */
export function startFleetFeed(
  stream: HonuaStream<FleetUnitProps>,
  intervalMs = 650,
): {
  step(): void;
  toggle(): boolean;
  stop(): void;
} {
  let tick = 0;
  let running = true;

  const step = () => {
    tick += 1;
    for (const track of TRACKS) {
      const idx = tick % track.waypoints.length;
      const prev = track.waypoints[(idx - 1 + track.waypoints.length) % track.waypoints.length];
      const pt = track.waypoints[idx];
      stream.push(
        {
          kind: "upsert",
          id: track.unitId,
          feature: {
            type: "Feature",
            id: track.unitId,
            geometry: { type: "Point", coordinates: [pt[0], pt[1]] },
            properties: {
              unitId: track.unitId,
              callsign: track.callsign,
              vesselType: track.vesselType,
              status: "Active",
              speedKnots: Number((track.speedKnots + Math.sin(tick + track.fuelPct) * 1.1).toFixed(1)),
              heading: computeHeading(prev, pt),
              fuelPct: Math.max(40, track.fuelPct - Math.floor(tick / 12)),
              inRestrictedZone: false,
              zoneName: "Open Water",
            },
          },
        },
        `cursor-${tick}`,
      );
    }
  };

  const timer = setInterval(() => {
    if (running) step();
  }, intervalMs);

  return {
    step,
    toggle() {
      running = !running;
      return running;
    },
    stop() {
      running = false;
      clearInterval(timer);
    },
  };
}
