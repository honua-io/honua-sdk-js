/** Origins `<honua-nearby>` follows: a search selection, a located position, or a map click. */

import { type HonuaNearbyOrigin, isNearbyOrigin } from "./nearby-search.js";

/** Origin events the control listens for, set with the space-separated `origin-events` attribute. */
export type HonuaNearbyOriginEvent = "search" | "locate" | "click";

export const ORIGIN_EVENT_TYPES = ["honua-geocode-select", "honua-locate-change", "honua-map-click"] as const;

const ORIGIN_EVENTS: readonly HonuaNearbyOriginEvent[] = ["search", "locate", "click"];

/** Parse the `origin-events` attribute. @default search and locate */
export function nearbyOriginEvents(attribute: string | null): ReadonlySet<HonuaNearbyOriginEvent> {
  const configured = (attribute ?? "search locate").split(/\s+/);
  return new Set(ORIGIN_EVENTS.filter((name) => configured.includes(name)));
}

type OriginReader = (detail: Record<string, unknown>) => unknown;

const ORIGIN_READERS: Readonly<Record<(typeof ORIGIN_EVENT_TYPES)[number], [HonuaNearbyOriginEvent, OriginReader]>> = {
  "honua-geocode-select": [
    "search",
    (detail) => {
      const candidate = detail.candidate as { longitude?: unknown; latitude?: unknown } | undefined;
      return [candidate?.longitude, candidate?.latitude];
    },
  ],
  "honua-locate-change": [
    "locate",
    (detail) => (detail.status === "ready" ? (detail.viewport as { center?: unknown } | undefined)?.center : undefined),
  ],
  "honua-map-click": ["click", (detail) => detail.lngLat],
};

/** Read a WGS84 origin from a search, locate or map-click event the control is configured to follow. */
export function originFromEvent(
  event: Event,
  accepted: ReadonlySet<HonuaNearbyOriginEvent>,
): HonuaNearbyOrigin | undefined {
  const detail = (event as CustomEvent<Record<string, unknown>>).detail;
  const reader = ORIGIN_READERS[event.type as keyof typeof ORIGIN_READERS];
  if (!reader || !detail || typeof detail !== "object" || !accepted.has(reader[0])) return undefined;
  const origin = reader[1](detail);
  return isNearbyOrigin(origin) ? origin : undefined;
}
