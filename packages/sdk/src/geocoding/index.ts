/**
 * Find places, and addresses at a position, with the geocode service of the server.
 * @packageDocumentation
 */

import type { BBox } from "geojson";
import { HonuaHttpError } from "../errors.js";
import { type HttpRequestOptions, clientTransport } from "../http.js";
import type { HonuaClient } from "../types.js";

type Position = readonly [longitude: number, latitude: number];

export interface GeocodeResult {
  readonly label: string;
  readonly coordinates: Position;
  readonly bbox?: BBox;
  /** How well the place matches, from 0 to 100. */
  readonly score?: number;
  /** The parts of the address, and whatever else the provider knows about the place. */
  readonly attributes?: Readonly<Record<string, unknown>>;
}

export interface GeocodeSuggestion {
  readonly text: string;
  /** Pass this to `forward` with the text to look up exactly this suggestion. */
  readonly magicKey?: string;
  /** The text names a kind of place, not one place. */
  readonly isCollection: boolean;
}

export interface GeocodeOptions {
  readonly signal?: AbortSignal;
}

export interface PlaceSearchOptions extends GeocodeOptions {
  readonly limit?: number;
  /** Prefer places near this position. */
  readonly near?: Position;
  /** Look only inside this box, in longitude and latitude. */
  readonly bbox?: BBox;
  readonly countryCodes?: readonly string[];
}

export interface HonuaGeocoder {
  forward(
    query: string,
    options?: PlaceSearchOptions & { readonly magicKey?: string },
  ): Promise<readonly GeocodeResult[]>;
  suggest(text: string, options?: PlaceSearchOptions): Promise<readonly GeocodeSuggestion[]>;
  /** Resolves to null when the server knows no address there. */
  reverse(coordinates: Position, options?: GeocodeOptions): Promise<GeocodeResult | null>;
  /** Look up many addresses at once. The results are in the order given, with null for an address not found. */
  batch(addresses: readonly string[], options?: GeocodeOptions): Promise<readonly (GeocodeResult | null)[]>;
}

export interface GeocoderOptions {
  /** Name of the locator on the server. Without it the server's own locator answers. */
  readonly locator?: string;
}

interface Point {
  readonly x: number;
  readonly y: number;
}
interface Candidate {
  readonly address?: string;
  readonly location?: Point | null;
  readonly score?: number;
  readonly attributes?: Readonly<Record<string, unknown>>;
}

const WGS84 = "4326";

function placeExtent(attributes: Readonly<Record<string, unknown>> = {}): BBox | undefined {
  const corners = ["Xmin", "Ymin", "Xmax", "Ymax"].map((name) => Number.parseFloat(String(attributes[name])));
  return corners.every(Number.isFinite) ? (corners as [number, number, number, number]) : undefined;
}

function toResult({ address, location, score, attributes }: Candidate): GeocodeResult | null {
  if (!location || !Number.isFinite(location.x) || !Number.isFinite(location.y)) return null;
  const bbox = placeExtent(attributes);
  const label = address ?? String(attributes?.Match_addr ?? "");
  return { label, coordinates: [location.x, location.y], score, attributes, ...(bbox && { bbox }) };
}

const isResult = (result: GeocodeResult | null): result is GeocodeResult => result !== null;

function searchParams({ near, bbox, countryCodes }: PlaceSearchOptions): Record<string, string | undefined> {
  return { location: near?.join(","), searchExtent: bbox?.join(","), countryCodes: countryCodes?.join(",") };
}

const isNoMatch = (error: unknown): boolean =>
  error instanceof HonuaHttpError && error.status === 404 && /no matching address/i.test(error.message);

interface PlaceReply {
  readonly address?: Readonly<Record<string, unknown>>;
  readonly location?: Point;
}
interface BatchReply {
  readonly locations?: readonly (Candidate & { readonly resultId: number })[];
}

/** Calls the operations of one locator, and leaves out the values that are undefined. */
function connectLocator(client: HonuaClient, locator: string | undefined) {
  const transport = clientTransport(client);
  const service =
    locator === undefined
      ? "/rest/services/GeocodeServer"
      : `/rest/services/${encodeURIComponent(locator)}/GeocodeServer`;
  return <T>(operation: string, values: Record<string, string | undefined>, options: HttpRequestOptions = {}) => {
    const given = Object.entries(values).filter((entry): entry is [string, string] => entry[1] !== undefined);
    const params = new URLSearchParams([...given, ["f", "json"]]);
    const url = service + operation;
    return options.method === "POST"
      ? transport.json<T>(url, { ...options, body: params, retries: transport.retries })
      : transport.json<T>(`${url}?${params}`, options);
  };
}

/** Look places up with the geocode service of the client's server. */
export function createGeocoder(client: HonuaClient, { locator }: GeocoderOptions = {}): HonuaGeocoder {
  const call = connectLocator(client, locator);

  return {
    async forward(singleLine, { limit, signal, magicKey, ...near } = {}) {
      const maxLocations = limit?.toString();
      const params = { singleLine, magicKey, maxLocations, ...searchParams(near), outSR: WGS84, outFields: "*" };
      const { candidates = [] } = await call<{ candidates?: Candidate[] }>("/findAddressCandidates", params, {
        signal,
      });
      return candidates.map(toResult).filter(isResult);
    },

    async suggest(text, { limit, signal, ...near } = {}) {
      const params = { text, maxSuggestions: limit?.toString(), ...searchParams(near) };
      return (await call<{ suggestions?: GeocodeSuggestion[] }>("/suggest", params, { signal })).suggestions ?? [];
    },

    async reverse(coordinates, { signal } = {}) {
      const params = { location: coordinates.join(","), outSR: WGS84 };
      try {
        const { address, location } = await call<PlaceReply>("/reverseGeocode", params, { signal });
        return toResult({ location, attributes: address });
      } catch (error) {
        if (isNoMatch(error)) return null;
        throw error;
      }
    },

    async batch(addresses, { signal } = {}) {
      if (!addresses.length) return [];
      const records = addresses.map((SingleLine, OBJECTID) => ({ attributes: { OBJECTID, SingleLine } }));
      const params = { addresses: JSON.stringify({ records }), outSR: WGS84, outFields: "*" };
      const { locations = [] } = await call<BatchReply>("/geocodeAddresses", params, { method: "POST", signal });
      const byId = new Map(locations.map((location) => [location.resultId, toResult(location)]));
      return addresses.map((_address, id) => byId.get(id) ?? null);
    },
  };
}
