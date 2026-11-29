import { HonuaHttpError } from "../../core/errors.js";
import { type ProviderTransportOptions, providerGetJson } from "../../geocoding/provider-http.js";
import {
  type ProviderTravelMatrixResult,
  type TravelCost,
  type TravelMatrixRequest,
  assertTravelMatrixRequest,
  travelCostOf,
} from "../matrix.js";
import type { RoutingProvenance } from "../provider.js";

interface ValhallaMatrixContext {
  readonly baseUrl: string;
  readonly costing: string;
  readonly provenance: RoutingProvenance;
  readonly transport: ProviderTransportOptions;
}

interface ValhallaMatrixCell {
  readonly time?: number | null;
  readonly distance?: number | null;
  readonly to_index?: number;
}

interface ValhallaMatrixResponse {
  sources_to_targets?: ValhallaMatrixCell[][];
  error?: string;
}

const METERS_PER_KILOMETER = 1000;

/** @internal One `/sources_to_targets` request from the origin to every destination. */
export async function valhallaTravelMatrix(
  context: ValhallaMatrixContext,
  request: TravelMatrixRequest,
): Promise<ProviderTravelMatrixResult> {
  assertTravelMatrixRequest(request);
  const location = (position: TravelMatrixRequest["origin"]) => ({ lat: position.latitude, lon: position.longitude });
  const payload = {
    sources: [location(request.origin)],
    targets: request.destinations.map(location),
    costing: context.costing,
    units: "kilometers",
  };
  const data = await providerGetJson<ValhallaMatrixResponse>(
    `${context.baseUrl}/sources_to_targets?json=${encodeURIComponent(JSON.stringify(payload))}`,
    { ...context.transport, signal: request.signal, label: "valhalla matrix" },
  );
  const row = data.sources_to_targets?.[0];
  if (data.error !== undefined || row?.length !== request.destinations.length) {
    throw new HonuaHttpError(200, `Valhalla matrix error: ${data.error ?? "no sources_to_targets row"}`, data);
  }
  const costs: (TravelCost | undefined)[] = request.destinations.map(() => undefined);
  row.forEach((cell, position) => {
    const meters = typeof cell.distance === "number" ? cell.distance * METERS_PER_KILOMETER : undefined;
    costs[cell.to_index ?? position] = travelCostOf(cell.time, meters);
  });
  return { costs, provenance: context.provenance };
}
