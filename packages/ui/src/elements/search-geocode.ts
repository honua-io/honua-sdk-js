import type { HonuaClient } from "@honua/sdk";
import { createGeocoder } from "@honua/sdk/geocoding";

export interface HonuaGeocodeResult {
  readonly label: string;
  readonly lng: number;
  readonly lat: number;
  readonly bbox?: readonly [number, number, number, number];
}

export interface HonuaGeocoder {
  geocode(query: string, options?: { readonly signal?: AbortSignal }): Promise<readonly HonuaGeocodeResult[]>;
}

const MAX_RESULTS = 6;

function clientGeocoder(client: HonuaClient): HonuaGeocoder {
  const geocoder = createGeocoder(client);
  return {
    async geocode(query, options) {
      const places = await geocoder.forward(query, { limit: MAX_RESULTS, ...options });
      return places.map(({ label, coordinates: [lng, lat], bbox }) => ({
        label,
        lng,
        lat,
        ...(bbox?.length === 4 ? { bbox } : {}),
      }));
    },
  };
}

export async function runGeocode(
  via: HonuaGeocoder | HonuaClient,
  query: string,
  signal: AbortSignal,
): Promise<readonly HonuaGeocodeResult[]> {
  const geocoder = "geocode" in via ? via : clientGeocoder(via);
  return (await geocoder.geocode(query, { signal })).slice(0, MAX_RESULTS);
}
