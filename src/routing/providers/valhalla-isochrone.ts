import { HonuaHttpError } from "../../core/errors.js";
import { type ProviderTransportOptions, providerGetJson } from "../../geocoding/provider-http.js";
import {
  type IsochroneContour,
  type IsochroneRequest,
  type ProviderIsochroneResult,
  assertIsochroneRequest,
  isWgs84AreaGeometry,
} from "../isochrone.js";
import type { RoutingProvenance } from "../provider.js";

interface IsochroneContext {
  readonly baseUrl: string;
  readonly costing: string;
  readonly provenance: RoutingProvenance;
  readonly transport: ProviderTransportOptions;
}

/** @internal */
export async function valhallaIsochrone(
  context: IsochroneContext,
  request: IsochroneRequest,
): Promise<ProviderIsochroneResult> {
  assertIsochroneRequest(request);
  const minutes = request.minutes;
  if (minutes === undefined) throw new RangeError("Valhalla travel-time areas take minutes, not meters.");
  const payload = {
    locations: [{ lat: request.origin.latitude, lon: request.origin.longitude }],
    costing: request.travelMode ?? context.costing,
    contours: [...minutes].sort((a, b) => a - b).map((time) => ({ time })),
    polygons: true,
  };
  const data = await providerGetJson<unknown>(
    `${context.baseUrl}/isochrone?json=${encodeURIComponent(JSON.stringify(payload))}`,
    {
      ...context.transport,
      signal: request.signal,
      label: "valhalla isochrone",
    },
  );
  return { contours: normalizeContours(data, minutes), provenance: context.provenance };
}

type MinuteContour = Extract<IsochroneContour, { readonly minutes: number }>;

function normalizeContours(data: unknown, minutes: readonly number[]): MinuteContour[] {
  if (
    !isRecord(data) ||
    data.type !== "FeatureCollection" ||
    !Array.isArray(data.features) ||
    data.features.length > 4
  ) {
    throw invalidResponse(data);
  }
  const contours = data.features.map((feature: unknown): MinuteContour => {
    if (
      !isRecord(feature) ||
      feature.type !== "Feature" ||
      !isRecord(feature.properties) ||
      feature.properties.metric !== "time" ||
      !minutes.includes(feature.properties.contour as number) ||
      !isWgs84AreaGeometry(feature.geometry)
    )
      throw invalidResponse(data);
    return { minutes: feature.properties.contour as number, geometry: feature.geometry };
  });
  const returned = new Set(contours.map((contour) => contour.minutes));
  if (returned.size !== minutes.length || contours.length !== returned.size) throw invalidResponse(data);
  return contours.sort((a, b) => a.minutes - b.minutes);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function invalidResponse(data: unknown): HonuaHttpError {
  return new HonuaHttpError(
    200,
    "Valhalla isochrone response must contain each requested time contour as a valid WGS84 polygon.",
    data,
  );
}
