/**
 * The Honua server's drive-time areas: `GET /api/v1/routing` describes what the built-in routing service
 * computes for this caller, and `POST /api/v1/routing/travel-time-areas` returns one area per limit.
 *
 * @packageDocumentation
 */

import { HonuaHttpError } from "../../core/errors.js";
import {
  type ProviderTransportOptions,
  providerGetJson,
  providerPostJson,
  trimProviderBaseUrl,
} from "../../geocoding/provider-http.js";
import {
  type IsochroneContour,
  type IsochroneLimitKind,
  type IsochroneLimits,
  type IsochroneRequest,
  type IsochroneTravelMode,
  type ProviderIsochroneResult,
  assertIsochroneRequest,
  isWgs84AreaGeometry,
  isochroneLimits,
} from "../isochrone.js";
import type { RoutingProvenance } from "../provider.js";

/** Where the Honua server is and how to reach it. @experimental */
export interface HonuaRoutingServiceOptions extends ProviderTransportOptions {
  /** Server root, for example `https://gis.example.gov`; the routing routes live under `/api/v1/routing`. */
  readonly baseUrl: string;
}

/** Drive-time area support and bounds the server reports for this caller. @experimental */
export interface HonuaTravelTimeAreasDescription {
  /** The road network is solvable and the routing entitlement is active. */
  readonly available: boolean;
  readonly entitlementKey: string;
  /** The server's travel mode names, for example `driving` and `walking`. */
  readonly travelModes: readonly string[];
  readonly limitKinds: readonly IsochroneLimitKind[];
  /** Limits (areas) per request. */
  readonly maxLimits: number;
  readonly maxMinutes: number;
  readonly maxMeters: number;
}

/** What `GET /api/v1/routing` returns. @experimental */
export interface HonuaRoutingDescription {
  readonly provider: string;
  /** `["isochrone"]` when this caller can request drive-time areas. */
  readonly capabilities: readonly string[];
  readonly travelTimeAreas: HonuaTravelTimeAreasDescription;
}

const ROUTING_PATH = "/api/v1/routing";
const TRAVEL_TIME_AREAS_PATH = `${ROUTING_PATH}/travel-time-areas`;
const ISOCHRONE_CAPABILITY = "isochrone";
const HTTP_OK = 200;
const LIMIT_KINDS: readonly IsochroneLimitKind[] = ["minutes", "meters"];

/** The server's name for each SDK travel mode. */
const SERVER_TRAVEL_MODES: Readonly<Record<IsochroneTravelMode, string>> = {
  auto: "driving",
  pedestrian: "walking",
  bicycle: "cycling",
};

/** Read what the server's routing service computes for this caller. @experimental */
export async function describeHonuaRouting(
  options: HonuaRoutingServiceOptions & { readonly signal?: AbortSignal },
): Promise<HonuaRoutingDescription> {
  const { baseUrl, signal, ...transport } = options;
  const data = await providerGetJson<unknown>(`${trimProviderBaseUrl(baseUrl)}${ROUTING_PATH}`, {
    ...transport,
    ...(signal ? { signal } : {}),
    label: "honua routing description",
  });
  return parseRoutingDescription(data);
}

/** Whether the description lets this caller request drive-time areas. @experimental */
export function honuaOffersTravelTimeAreas(description: HonuaRoutingDescription): boolean {
  return description.capabilities.includes(ISOCHRONE_CAPABILITY) && description.travelTimeAreas.available;
}

/** The server's drive-time areas behind the `isochrone` operation. @internal */
export interface HonuaTravelTimeAreasContext {
  readonly service: HonuaRoutingServiceOptions;
  readonly description: HonuaRoutingDescription;
  readonly provenance: RoutingProvenance;
}

/** Validate against the server's bounds, then solve; areas come back in request order. @internal */
export async function honuaTravelTimeAreas(
  context: HonuaTravelTimeAreasContext,
  request: IsochroneRequest,
): Promise<ProviderIsochroneResult> {
  const limits = isochroneLimits(request);
  const travelMode = assertWithinServerBounds(request, limits, context.description.travelTimeAreas);
  const { baseUrl, ...transport } = context.service;
  const body = {
    origin: { longitude: request.origin.longitude, latitude: request.origin.latitude },
    [limits.kind]: limits.values,
    ...(travelMode ? { travelMode } : {}),
  };
  const data = await providerPostJson<unknown>(`${trimProviderBaseUrl(baseUrl)}${TRAVEL_TIME_AREAS_PATH}`, body, {
    ...transport,
    ...(request.signal ? { signal: request.signal } : {}),
    label: "honua travel-time areas",
  });
  return { ...normalizeAreas(data, limits), provenance: context.provenance };
}

/** The server's travel mode for the request, after checking every bound the server reports. */
function assertWithinServerBounds(
  request: IsochroneRequest,
  { kind, values }: IsochroneLimits,
  bounds: HonuaTravelTimeAreasDescription,
): string | undefined {
  assertIsochroneRequest(request);
  if (!bounds.limitKinds.includes(kind))
    throw new RangeError(`This server does not compute travel-time areas by ${kind}.`);
  if (values.length > bounds.maxLimits)
    throw new RangeError(
      `This server computes at most ${bounds.maxLimits} travel-time areas per request; ${values.length} were asked for.`,
    );
  const largest = kind === "minutes" ? bounds.maxMinutes : bounds.maxMeters;
  const over = values.find((value) => value > largest);
  if (over !== undefined)
    throw new RangeError(
      `This server's largest travel-time area is ${largest} ${kind}; ${over} ${kind} was asked for.`,
    );
  return request.travelMode === undefined ? undefined : serverTravelMode(request.travelMode, bounds.travelModes);
}

/** The server's name for the mode, matched as the server does (ignoring case); a server listing no modes takes any. */
function serverTravelMode(mode: IsochroneTravelMode, offered: readonly string[]): string {
  const wanted = SERVER_TRAVEL_MODES[mode];
  if (offered.length === 0) return wanted;
  const match = offered.find((name) => name.toLowerCase() === wanted);
  if (match === undefined)
    throw new RangeError(`This server's road network has no ${wanted} travel mode; it offers ${offered.join(", ")}.`);
  return match;
}

type AreasResult = Pick<ProviderIsochroneResult, "contours" | "unreachable">;

/** One area per limit in request order; a `null` geometry means too little of the network is reachable. */
function normalizeAreas(data: unknown, { kind, values }: IsochroneLimits): AreasResult {
  if (!isRecord(data) || !Array.isArray(data.areas) || data.areas.length !== values.length) {
    throw invalidResponse(data, "one area per requested limit");
  }
  const contours: IsochroneContour[] = [];
  const unreachable: number[] = [];
  data.areas.forEach((area: unknown, index) => {
    const limit = values[index] as number;
    if (!isRecord(area) || area[kind] !== limit) throw invalidResponse(data, "the requested limits in request order");
    if (area.geometry === null) unreachable.push(limit);
    else if (isWgs84AreaGeometry(area.geometry)) contours.push(contourFor(kind, limit, area.geometry));
    else throw invalidResponse(data, "a WGS84 polygon or a null geometry for each area");
  });
  return { contours, ...(unreachable.length > 0 ? { unreachable } : {}) };
}

function contourFor(kind: IsochroneLimitKind, limit: number, geometry: IsochroneContour["geometry"]): IsochroneContour {
  return kind === "minutes" ? { minutes: limit, geometry } : { meters: limit, geometry };
}

function parseRoutingDescription(data: unknown): HonuaRoutingDescription {
  const areas = isRecord(data) ? data.travelTimeAreas : undefined;
  if (!isRecord(data) || typeof data.provider !== "string" || !isStringArray(data.capabilities) || !isRecord(areas))
    throw invalidResponse(data, "a provider, its capabilities and a travelTimeAreas description");
  const { available, entitlementKey, travelModes, limitKinds, maxLimits, maxMinutes, maxMeters } = areas;
  if (
    typeof available !== "boolean" ||
    typeof entitlementKey !== "string" ||
    !isStringArray(travelModes) ||
    !isStringArray(limitKinds) ||
    ![maxLimits, maxMinutes, maxMeters].every((bound) => typeof bound === "number" && Number.isFinite(bound))
  )
    throw invalidResponse(data, "travel modes, limit kinds and numeric bounds for travel-time areas");
  return {
    provider: data.provider,
    capabilities: data.capabilities,
    travelTimeAreas: {
      available,
      entitlementKey,
      travelModes,
      limitKinds: LIMIT_KINDS.filter((kind) => limitKinds.includes(kind)),
      maxLimits: maxLimits as number,
      maxMinutes: maxMinutes as number,
      maxMeters: maxMeters as number,
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function invalidResponse(data: unknown, expected: string): HonuaHttpError {
  return new HonuaHttpError(HTTP_OK, `Honua routing response must contain ${expected}.`, data);
}
